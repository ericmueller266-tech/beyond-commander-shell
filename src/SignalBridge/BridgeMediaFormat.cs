using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeMediaFormatException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

internal static class BridgeMediaFormat
{
    const long MaxOutputBytes = 25L * 1024 * 1024;
    const string GifFilter = "fps=12,scale=360:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4";
    const string VideoScale = "scale=trunc(min(iw\\,1280)/2)*2:-2";
    static int converting;
    internal static bool Converting => Volatile.Read(ref converting) != 0;

    internal sealed record ClipRange(double Start, double End);

    internal static JsonObject ClipFromQuery(Uri uri)
    {
        if (uri == null || string.IsNullOrEmpty(uri.Query)) return null;
        bool hasStart = false;
        string start = null, end = null;
        foreach (string part in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            int eq = part.IndexOf('=');
            string k = Uri.UnescapeDataString((eq >= 0 ? part[..eq] : part).Replace('+', ' '));
            string v = eq >= 0 ? Uri.UnescapeDataString(part[(eq + 1)..].Replace('+', ' ')) : "";
            if (k == "start") { hasStart = true; start = v; }
            else if (k == "end") end = v;
        }
        if (!hasStart) return null;
        return new JsonObject { ["start"] = start, ["end"] = end };
    }

    internal static bool HasMultipleFrames(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 13) return false;
        if (!bytes[..6].SequenceEqual("GIF87a"u8) && !bytes[..6].SequenceEqual("GIF89a"u8)) return false;
        static int TableSize(byte flags) => (flags & 0x80) != 0 ? 3 * (2 << (flags & 7)) : 0;
        int offset = 13 + TableSize(bytes[10]);
        int frames = 0;
        while (offset < bytes.Length)
        {
            byte marker = bytes[offset++];
            if (marker == 0x2c)
            {
                if (offset + 9 >= bytes.Length) return false;
                offset += 10 + TableSize(bytes[offset + 8]);
            }
            else if (marker == 0x21)
            {
                offset++;
            }
            else return false;

            byte size;
            do
            {
                if (offset >= bytes.Length) return false;
                size = bytes[offset++];
                offset += size;
            } while (size != 0);

            if (marker == 0x2c && ++frames == 2) return true;
        }
        return false;
    }

    static void CheckAnimation(ReadOnlySpan<byte> bytes)
    {
        if (!HasMultipleFrames(bytes))
            throw new BridgeMediaFormatException("not-animated", "素材只有一帧或动图文件无效，请换一个素材。");
    }

    static double ParseNumber(JsonNode node)
    {
        if (node == null) return double.NaN;
        if (node is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d)) return d;
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<long>(out var l)) return l;
            if (v.TryGetValue<decimal>(out var dec)) return (double)dec;
            if (v.TryGetValue<string>(out var s) && double.TryParse(s.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed)) return parsed;
        }
        return double.NaN;
    }

    internal static ClipRange NormalizeClip(JsonNode clipNode, string format)
    {
        if (clipNode == null) return null;
        if (clipNode is not JsonObject obj) throw new BridgeMediaFormatException("bad-clip", "裁剪范围无效");
        if (obj["start"] == null && obj["end"] == null) return null;
        double start = ParseNumber(obj["start"]);
        double end = ParseNumber(obj["end"]);
        if (!double.IsFinite(start) || !double.IsFinite(end) || start < 0 || end <= start + 0.2 || end > 3600)
            throw new BridgeMediaFormatException("bad-clip", "裁剪范围无效");
        double limit = format == "gif" ? 15 : 60;
        if (end - start > limit + 0.01)
            throw new BridgeMediaFormatException("clip-too-long", format == "gif" ? "GIF 最长 15 秒，请缩短片段" : "视频片段最长 60 秒");
        return new(Math.Floor(start * 100.0 + 0.5) / 100.0, Math.Floor(end * 100.0 + 0.5) / 100.0);
    }

    internal static async Task<JsonObject> FormatMediaAsync(JsonObject file, string format,
        Func<CancellationToken, Task<string>> resolveEncoder, JsonNode clipInput, CancellationToken ct,
        Func<string, IEnumerable<string>, string, CancellationToken, Task> run = null)
    {
        ct.ThrowIfCancellationRequested();
        bool gif = format == "gif";
        if (!gif && format != "video") throw new BridgeMediaFormatException("media-conversion", "请选择 GIF 或视频");
        var clip = NormalizeClip(clipInput, format);
        string type = gif ? "image/gif" : "video/mp4";
        string fileName = gif ? "clip.gif" : "clip.mp4";
        string base64 = file?["base64"]?.ToString() ?? "";
        if (base64.Length > (MaxOutputBytes + 2) / 3 * 4) throw new BridgeMediaFormatException("size", "媒体过大");
        if (string.Equals(file?["contentType"]?.ToString(), type, StringComparison.OrdinalIgnoreCase) && clip == null)
        {
            if (gif) CheckAnimation(Convert.FromBase64String(base64));
            var copy = file.DeepClone().AsObject();
            copy["fileName"] = fileName;
            return copy;
        }

        if (Interlocked.CompareExchange(ref converting, 1, 0) != 0)
            throw new BridgeMediaFormatException("busy", "正在准备另一份媒体，请稍后重试。");

        string dir = null;
        try
        {
            string ffmpeg = await resolveEncoder(ct);
            if (string.IsNullOrEmpty(ffmpeg) || !File.Exists(ffmpeg))
                throw new BridgeMediaFormatException("no-encoder", "此电脑未安装媒体转换组件，请更新指挥舱。");

            dir = Path.Combine(Path.GetTempPath(), "beyond-format-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            await File.WriteAllBytesAsync(Path.Combine(dir, "source"), Convert.FromBase64String(base64), ct);

            var input = new List<string>
            {
                "-nostdin", "-loglevel", "error", "-threads", "2", "-filter_threads", "1",
                "-protocol_whitelist", "file,pipe", "-format_whitelist", "gif,mov,matroska,webm,webp_pipe",
                "-i", "source"
            };
            if (clip != null)
            {
                double duration = Math.Round((clip.End - clip.Start) * 100.0) / 100.0;
                input.Add("-ss");
                input.Add(clip.Start.ToString(CultureInfo.InvariantCulture));
                input.Add("-t");
                input.Add(duration.ToString(CultureInfo.InvariantCulture));
            }
            input.Add("-an");

            var gifArgs = new[] { "-filter_complex", "[0:v:0]" + GifFilter, "-loop", "0" };
            string[] common = ["-map", "0:v:0", "-vf", VideoScale, "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
            await EncodeAsync(async (retry, token) =>
            {
                var args = new List<string>(input);
                if (gif) args.AddRange(gifArgs);
                // WebM without a nominal frame rate can be reported as 1000 fps. Keep lower rates intact.
                else if (retry) args.AddRange(["-c:v", "h264_mf", "-b:v", "1800k", "-fpsmax", "60", ..common]);
                else args.AddRange(["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", ..common]);
                args.AddRange(["-threads", "2", "-y", fileName]);
                await (run ?? RunProcessAsync)(ffmpeg, args, dir, token);
            }, ct, hasFallback: !gif);

            string outputPath = Path.Combine(dir, fileName);
            var info = new FileInfo(outputPath);
            if (!info.Exists || info.Length == 0 || info.Length > MaxOutputBytes)
                throw new BridgeMediaFormatException("size", gif ? "GIF 太大了（超过 25 MB），请缩短片段" : "视频太大了（超过 25 MB），请缩短片段");

            byte[] bytes = await File.ReadAllBytesAsync(outputPath, ct);
            if (gif) CheckAnimation(bytes);
            return new JsonObject
            {
                ["fileName"] = fileName,
                ["contentType"] = type,
                ["base64"] = Convert.ToBase64String(bytes)
            };
        }
        catch (BridgeMediaFormatException) { throw; }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception) { throw new BridgeMediaFormatException("media-conversion", "媒体转换失败"); }
        finally
        {
            try { if (dir != null && Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
            Volatile.Write(ref converting, 0);
        }
    }

    // Only video has an alternate encoder. Both attempts share one deadline.
    internal static async Task EncodeAsync(Func<bool,CancellationToken,Task> encode, CancellationToken ct, int timeoutMs = 120000, bool hasFallback = true)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(timeoutMs);
        try
        {
            timeout.Token.ThrowIfCancellationRequested();
            try { await encode(false, timeout.Token); }
            catch (BridgeMediaFormatException e) when (hasFallback && e.Code == "media-conversion")
            {
                timeout.Token.ThrowIfCancellationRequested();
                await encode(true, timeout.Token);
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested && timeout.IsCancellationRequested)
        {
            throw new BridgeMediaFormatException("media-conversion", "媒体转换失败：处理超时");
        }
    }

    internal static async Task RunProcessAsync(string file, IEnumerable<string> args, string cwd, CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        var psi = new ProcessStartInfo(file)
        {
            WorkingDirectory = cwd,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardErrorEncoding = Encoding.UTF8
        };
        foreach (string a in args) psi.ArgumentList.Add(a);
        using var proc = Process.Start(psi) ?? throw new BridgeMediaFormatException("media-conversion", "媒体转换失败：无法启动转换进程");
        try
        {
            BackgroundJob.Manage(proc);
            proc.StandardInput.Close();
            var stdoutTask = proc.StandardOutput.BaseStream.CopyToAsync(Stream.Null, ct);
            var stderrTask = proc.StandardError.ReadToEndAsync(ct);
            await proc.WaitForExitAsync(ct);
            await stdoutTask;
            string stderr = await stderrTask;
            if (proc.ExitCode != 0)
            {
                System.Diagnostics.Trace.TraceError("ffmpeg: {0}", DiagnosticPrivacy.Summary(stderr));
                throw new BridgeMediaFormatException("media-conversion", "媒体转换失败，请检查文件格式。");
            }
        }
        finally
        {
            try { if (!proc.HasExited) { proc.Kill(true); await proc.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3)); } } catch { }
        }
    }
}
