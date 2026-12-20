using System.Globalization;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeSpeech
{
    int converting;
    internal sealed class MediaError(string code, string message) : Exception(message)
    {
        internal readonly string Code = code;
    }

    internal static (double start, double end)? Clip(JsonNode clip, bool gif)
    {
        if (clip is not JsonObject obj || obj["start"] == null && obj["end"] == null) return null;
        static double Value(JsonNode n) => double.TryParse(n?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var x) ? x : double.NaN;
        double start = Value(obj["start"]), end = Value(obj["end"]);
        if (!double.IsFinite(start) || !double.IsFinite(end) || start < 0 || end <= start + .2 || end > 3600)
            throw new MediaError("bad-clip", "裁剪范围无效");
        if (end - start > (gif ? 15 : 60) + .01)
            throw new MediaError("clip-too-long", gif ? "GIF 最长 15 秒，请缩短片段" : "视频片段最长 60 秒");
        return (Math.Floor(start * 100 + .5) / 100, Math.Floor(end * 100 + .5) / 100);
    }

    static bool Animated(byte[] bytes)
    {
        static int Table(int flags) => (flags & 128) == 0 ? 0 : 3 * (2 << (flags & 7));
        if (bytes.Length < 13 || !(bytes.AsSpan().StartsWith("GIF87a"u8) || bytes.AsSpan().StartsWith("GIF89a"u8))) return false;
        int frames = 0;
        for (int i = 13 + Table(bytes[10]); i < bytes.Length;)
        {
            int marker = bytes[i++];
            if (marker == 0x2c)
            {
                if (i + 9 >= bytes.Length) return false;
                i += 10 + Table(bytes[i + 8]);
            }
            else if (marker == 0x21) i++;
            else return false;
            int size;
            do
            {
                if (i >= bytes.Length) return false;
                size = bytes[i++];
                i += size;
            } while (size > 0);
            if (marker == 0x2c && ++frames == 2) return true;
        }
        return false;
    }
    static void VerifyAnimation(byte[] bytes)
    {
        if (!Animated(bytes)) throw new MediaError("not-animated", "素材只有一帧或动图文件无效，请换一个素材。");
    }

    internal async Task<JsonObject> FormatMedia(JsonObject source, string format, JsonNode input, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        bool gif = format == "gif";
        if (!gif && format != "video") throw new MediaError("media-conversion", "请选择 GIF 或视频");
        var clip = Clip(input, gif);
        string type = gif ? "image/gif" : "video/mp4", name = gif ? "clip.gif" : "clip.mp4";
        string base64 = (string)source["base64"] ?? "";
        if (base64.Length > (Limit + 2) / 3 * 4) throw new MediaError("size", "媒体过大");
        if ((string)source["contentType"] == type && clip == null)
        {
            if (gif) VerifyAnimation(Convert.FromBase64String(base64));
            var copy = source.DeepClone().AsObject();
            copy["fileName"] = name;
            return copy;
        }
        if (Interlocked.Exchange(ref converting, 1) != 0) throw new MediaError("busy", "正在准备另一份媒体，请稍后重试。");
        string dir = null;
        try
        {
            CancellationTokenSource linked;
            lock (sync) linked = LinkStopLocked(ct);
            using var cancel = linked;
            var token = cancel.Token;
            string ffmpeg = string.IsNullOrEmpty(bundle) ? null : Path.GetFullPath(Path.Combine(bundle, "..", "media", "ffmpeg.exe"));
            if (!File.Exists(ffmpeg)) ffmpeg = (await Check(token)).tools?.ffmpeg;
            if (ffmpeg == null) throw new MediaError("no-encoder", "此电脑未安装媒体转换组件，请更新指挥舱。");
            dir = Directory.CreateTempSubdirectory("beyond-format-").FullName;
            await File.WriteAllBytesAsync(Path.Combine(dir, "source"), Convert.FromBase64String(base64), token);
            List<string> args = ["-nostdin","-loglevel","error","-threads","2","-filter_threads","1","-protocol_whitelist","file,pipe",
                "-format_whitelist","gif,mov,matroska,webm,webp_pipe","-i","source"];
            if (clip is { } span) args.AddRange(["-ss", JsCompat.NumberToString(span.start), "-t", JsCompat.NumberToString(Math.Round(span.end - span.start, 2))]);
            args.Add("-an");
            Task Encode(string[] options) => run(ffmpeg, [.. args, .. options, "-threads", "2", "-y", name], dir, 120, null, token);
            if (gif) await Encode(["-filter_complex", "[0:v:0]fps=12,scale=360:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", "-loop", "0"]);
            else
            {
                string[] common = ["-map", "0:v:0", "-vf", @"scale=trunc(min(iw\,1280)/2)*2:-2", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
                try { await Encode(["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", .. common]); }
                catch (Fault) { token.ThrowIfCancellationRequested(); await Encode(["-c:v", "h264_mf", "-b:v", "1800k", .. common]); }
            }
            var file = Path.Combine(dir, name);
            if (new FileInfo(file).Length is 0 or > Limit) throw new MediaError("size", (gif ? "GIF" : "视频") + "太大了（超过 25 MB），请缩短片段");
            var bytes = await File.ReadAllBytesAsync(file, token);
            if (gif) VerifyAnimation(bytes);
            return new() { ["fileName"] = name, ["contentType"] = type, ["base64"] = Convert.ToBase64String(bytes) };
        }
        catch (Exception e) when (e is not OperationCanceledException and not MediaError) { throw new MediaError("media-conversion", "媒体转换失败"); }
        finally
        {
            if (dir != null) Clean(dir);
            Volatile.Write(ref converting, 0);
        }
    }
}
