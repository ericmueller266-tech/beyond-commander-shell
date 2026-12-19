using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeSpeech
{
    const int Limit = 25 * 1024 * 1024;
    const long Week = 7L * 86400000;
    static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    static string Hash(string s) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(s))).ToLowerInvariant();
    string Cache => Path.Combine(root, "results", account);
    sealed record Target(string cid, string mid, int index, string key);
    sealed class Job(Target target, string fingerprint, bool ephemeral, long expiry)
    {
        public readonly Target t = target;
        public readonly string stamp = fingerprint;
        public readonly bool temporary = ephemeral;
        public readonly long expires = expiry;
        public long saved = Now;
        public string state = "idle", text = "", error = "";
        public CancellationTokenSource cancel;
        public JsonNode View() => JsonSerializer.SerializeToNode(new { state, text, error, ephemeral = temporary, conversationId = t.cid, messageId = t.mid, t.index });
    }
    readonly Dictionary<string, Job> jobs = new();
    readonly SemaphoreSlim requests = new(1, 1);
    string FileFor(Target t) => Path.Combine(Cache, t.key + ".json");
    void Forget(Target t)
    {
        if (jobs.Remove(t.key, out var old)) old.cancel?.Cancel();
        if (File.Exists(FileFor(t))) File.Delete(FileFor(t));
    }
    void Prune()
    {
        lock (sync)
        {
            if (stop.IsCancellationRequested) return;
            foreach (var j in jobs.Values.Where(j => j.expires > 0 && j.expires <= Now || j.state != "working" && j.saved < Now - Week).ToArray())
            {
                jobs.Remove(j.t.key);
                j.cancel?.Cancel();
            }
            try
            {
                var files = new DirectoryInfo(Cache).EnumerateFiles("*.json").Where(f => Regex.IsMatch(f.Name, @"^[a-f0-9]{64}\.json$")).OrderByDescending(f => f.LastWriteTimeUtc);
                int count = 0;
                foreach (var f in files) if (++count > 300 || f.LastWriteTimeUtc < DateTime.UtcNow.AddDays(-7)) Remove(f.FullName);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
    async Task<(Job job, JsonNode data)> Validate(Target t, bool bytes, CancellationToken ct)
    {
        var data = await source(t.cid, t.mid, t.index, bytes).WaitAsync(ct);
        if ((bool?)data?["ok"] != true) throw new Fault((string)data?["error"] ?? "原消息不可用，请重新打开聊天");
        if ((string)data["conversationId"] != t.cid || (string)data["messageId"] != t.mid || (int?)data["index"] != t.index ||
            data["fingerprint"] is not JsonValue v || !v.TryGetValue<string>(out var fp)) throw new Fault("音视频所属消息校验失败");
        if (long.TryParse(data["size"]?.ToString(), out long size) && size > Limit) throw new Fault("暂时支持 25 MB 以内的音视频");
        var expires = (long?)data["expiresAt"] ?? 0;
        if (expires != 0 && expires <= Now) throw new Fault("原消息已过期");
        return (new(t, Hash(fp), (bool?)data["ephemeral"] ?? false, expires), data);
    }
    Job Lookup(Job current)
    {
        var t = current.t;
        if (jobs.TryGetValue(t.key, out var old))
        {
            if (old.stamp == current.stamp && old.temporary == current.temporary && old.saved > Now - Week && (old.expires == 0 || old.expires > Now)) return old;
            Forget(t);
        }
        string file = FileFor(t);
        if (!File.Exists(file)) return current;
        try
        {
            if (!current.temporary && new FileInfo(file).Length <= 1201000)
            {
                var record = JsonNode.Parse(File.ReadAllText(file));
                if ((string)record["key"] == t.key && (string)record["fingerprint"] == current.stamp &&
                    (string)record["outputLanguage"] == "en" && (long)record["savedAt"] > Now - Week &&
                    (string)record["text"] is { Length: > 0 and <= 200000 } text)
                {
                    current.text = text; current.state = "done"; return current;
                }
            }
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException or FormatException or NullReferenceException) { }
        Remove(file);
        return current;
    }
    internal async Task<BridgeReply> Handle(string path, string method, CancellationToken ct, bool lanAuth = false)
    {
        try
        {
            if (path == "/api/transcription/status" && method == "GET")
            {
                var view = (await Check(ct)).view;
                if (!lanAuth) return new(200, view);
                bool ready = JsCompat.Truthy(view["ready"]);
                return new(200, new JsonObject { ["ready"] = ready, ["remote"] = true, ["error"] = ready ? "" : "请让主人在本机检查转写环境" });
            }
            if (path == "/api/transcription/install")
            {
                if (lanAuth) return new(403, new JsonObject { ["error"] = "此设置只能在主人电脑上操作" });
                if (method == "POST") return await Install(ct);
                if (method == "DELETE") { lock (sync) installing?.Cancel(); return new(200, new JsonObject { ["ok"] = true }); }
            }
            if (method is not ("GET" or "POST" or "DELETE")) return null;
            var match = Regex.Match(path, @"^/api/conversations/([^/]+)/messages/([^/]+)/transcription/([0-9]+)$");
            if (!match.Success) return null;
            string cid = Uri.UnescapeDataString(match.Groups[1].Value), mid = Uri.UnescapeDataString(match.Groups[2].Value);
            if (!int.TryParse(match.Groups[3].Value, out int index) || index > 100 ||
                new[] { account, cid, mid }.Any(id => !Regex.IsMatch(id, @"\A[a-zA-Z0-9_-]{1,128}\z"))) throw new Fault("转写目标无效");
            var t = new Target(cid, mid, index, Hash(JsonSerializer.Serialize(new object[] { account, cid, mid, index })));
            await requests.WaitAsync(ct);
            try
            {
                if (method == "DELETE") { lock (sync) Forget(t); return new(200, new JsonObject { ["state"] = "idle" }); }
                Job j;
                try { j = (await Validate(t, false, ct)).job; }
                catch (Fault) { lock (sync) Forget(t); throw; }
                lock (sync)
                {
                    var known = Lookup(j);
                    if (method == "GET" || known.state is "working" or "done") return new(method == "GET" ? 200 : 202, known.View());
                }
                var lease = new Lease(root);
                try
                {
                    // Hold the same lease as the installer between selecting and using the runtime.
                    var tools = (await Check(ct)).tools ?? throw new Fault("请先点击“转写设置”，下载并启用本地识别组件");
                    j = (await Validate(t, false, ct)).job;
                    lock (sync)
                    {
                        stop.ThrowIfCancellationRequested();
                        ct.ThrowIfCancellationRequested();
                        while (jobs.Count >= 300) ForgetMemory();
                        j.cancel = LinkStopLocked();
                        j.state = "working"; jobs[t.key] = j;
                        var initial = j.View();
                        TrackWorkerLocked(Task.Run(() => Perform(j, tools, lease)));
                        return new(202, initial);
                    }
                }
                catch { lease.Dispose(); throw; }
            }
            finally { requests.Release(); }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex) { return new(409, new JsonObject { ["error"] = Message(ex) }); }
    }
    void ForgetMemory()
    {
        var oldest = jobs.Values.Where(j => j.state != "working").MinBy(j => j.saved);
        if (oldest == null) throw new Fault("转写队列已满，请稍后重试");
        jobs.Remove(oldest.t.key);
    }

    internal static void CheckWave(byte[] bytes)
    {
        if (bytes.Length < 12 || !bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8) || !bytes.AsSpan(8, 4).SequenceEqual("WAVE"u8)) throw new Fault("无法读取转换后的音轨");
        int length = 0;
        bool valid = false;
        for (int offset = 12; offset <= bytes.Length - 8;)
        {
            var name = bytes.AsSpan(offset, 4);
            int size = BitConverter.ToInt32(bytes, offset + 4), start = offset + 8;
            if (size < 0 || size > bytes.Length - start) throw new Fault("音轨不完整");
            if (name.SequenceEqual("fmt "u8))
            {
                if (size < 16 || BitConverter.ToUInt16(bytes, start) != 1 || BitConverter.ToUInt16(bytes, start + 2) != 1 ||
                    BitConverter.ToUInt32(bytes, start + 4) != 16000 || BitConverter.ToUInt32(bytes, start + 8) != 32000 ||
                    BitConverter.ToUInt16(bytes, start + 14) != 16) throw new Fault("音轨格式不正确");
                valid = true;
            }
            if (name.SequenceEqual("data"u8)) length += size;
            offset = start + size + (size % 2);
        }
        if (!valid || length == 0) throw new Fault("没有可识别的音轨");
        if (length > 600 * 32000) throw new Fault("暂时支持 10 分钟以内的音视频，未截断转写");
    }
    async Task Perform(Job job, Tools tools, Lease lease)
    {
        var ct = job.cancel.Token;
        string work = Path.Combine(root, "temporary", Guid.NewGuid().ToString());
        var t = job.t;
        async Task<JsonNode> Current(bool bytes)
        {
            var (meta, data) = await Validate(t, bytes, ct);
            if (meta.stamp != job.stamp || meta.temporary != job.temporary) throw new Fault("原附件已变化，请重新打开消息");
            return data;
        }
        try
        {
            Directory.CreateDirectory(work);
            var raw = Convert.FromBase64String((string)(await Current(true))["base64"] ?? "");
            if (raw.Length is 0 or > Limit) throw new Fault("附件为空或超过 25 MB");
            await File.WriteAllBytesAsync(Path.Combine(work, "source.media"), raw, ct);
            raw = null;
            await run(tools.ffmpeg, ["-nostdin","-hide_banner","-loglevel","error","-y","-protocol_whitelist","file,pipe",
                "-format_whitelist","mov,matroska,webm,ogg,mp3,wav,aac,flac,amr","-threads","2","-i","source.media","-map","0:a:0","-vn","-t","601","-ar","16000","-ac","1","-c:a","pcm_s16le","audio.wav"], work, 120, lease, ct);
            CheckWave(await File.ReadAllBytesAsync(Path.Combine(work, "audio.wav"), ct));
            string model = Path.GetRelativePath(work, tools.model);
            if (Path.IsPathRooted(model) || model.Any(c => c < ' ' || c > '~'))
            {
                model = "model.bin";
                await using var input = File.OpenRead(tools.model);
                await using var output = File.Create(Path.Combine(work, model));
                await input.CopyToAsync(output, ct);
            }
            await run(tools.whisper, ["-m", model, "-f", "audio.wav", "-l", "auto", "-tr", "-t", Math.Clamp(Environment.ProcessorCount - 1, 1, 4).ToString(), "-ng", "-otxt", "-of", "transcript"], work, 1200, lease, ct);
            string text = (await File.ReadAllTextAsync(Path.Combine(work, "transcript.txt"), ct)).Trim();
            if (text.Length == 0 || Regex.IsMatch(text, @"[\u3400-\u9fff]")) throw new Fault("未识别到清晰的英文结果，请检查原音频后重试");
            if (text.Length > 200000) throw new Fault("识别结果异常，未保存");
            await Current(false);
            lock (sync)
            {
                ct.ThrowIfCancellationRequested();
                if (jobs.GetValueOrDefault(t.key) != job) return;
                job.saved = Now;
                if (!job.temporary)
                {
                    Directory.CreateDirectory(Cache);
                    string file = FileFor(t), tmp = file + "." + Guid.NewGuid() + ".tmp";
                    try
                    {
                        File.WriteAllText(tmp, JsonSerializer.Serialize(new { t.key, fingerprint = job.stamp, text, savedAt = job.saved, outputLanguage = "en" }));
                        File.Move(tmp, file, true);
                    }
                    finally { Remove(tmp); }
                }
                job.text = text; job.state = "done";
            }
            Prune();
        }
        catch (Exception e) { lock (sync) { job.state = ct.IsCancellationRequested ? "idle" : "error"; job.error = ct.IsCancellationRequested ? "" : Message(e); job.text = ""; } }
        finally
        {
            Clean(work);
            lease.Dispose();
            lock (sync) { job.cancel.Dispose(); job.cancel = null; }
        }
    }
}
