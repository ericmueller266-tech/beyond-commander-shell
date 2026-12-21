using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeSpeech : IDisposable
{
    internal record Tools(string whisper, string ffmpeg, string model);
    internal sealed class Fault(string message) : Exception(message);
    internal delegate Task Runner(string file, string[] args, string cwd, int seconds, Lease lease, CancellationToken token);
    readonly Runner run;
    readonly string root, bundle, account;
    readonly Func<string, string, int, bool, Task<JsonNode>> source;
    readonly CancellationTokenSource shutdown = new();
    readonly CancellationToken stop;
    readonly SemaphoreSlim probe = new(1, 1);
    readonly object sync = new();
    Tools verified;
    string verifiedStamp;
    int disposed;
    readonly HashSet<Task> activeWorkers = new();
    void TrackWorkerLocked(Task worker)
    {
        activeWorkers.Add(worker);
        _ = worker.ContinueWith(t => { lock (sync) activeWorkers.Remove(t); }, TaskScheduler.Default);
    }
    internal Task CloseAsync()
    {
        Dispose();
        lock (sync) return activeWorkers.Count == 0 ? Task.CompletedTask : Task.WhenAll(activeWorkers.ToArray());
    }
    long verifiedAt;
    JsonObject status = new() { ["state"] = "idle" };
    CancellationTokenSource installing;
    readonly System.Threading.Timer maintenance;

    internal BridgeSpeech(string root, string bundle, string account, Func<string, string, int, bool, Task<JsonNode>> source, Runner runner = null)
    {
        this.root = Path.GetFullPath(root);
        this.bundle = bundle;
        this.account = account;
        this.source = source;
        run = runner ?? Run;
        stop = shutdown.Token;
        maintenance = new(_ => Prune(), null, TimeSpan.FromSeconds(10), TimeSpan.FromMinutes(30));
    }

    public void Dispose()
    {
        lock (sync)
        {
            if (Interlocked.Exchange(ref disposed, 1) != 0) return;
            maintenance.Dispose();
            shutdown.Cancel();
            shutdown.Dispose();
        }
    }

    CancellationTokenSource LinkStopLocked(CancellationToken ct = default)
    {
        if (disposed != 0 || stop.IsCancellationRequested) throw new Fault("转写服务已关闭");
        return CancellationTokenSource.CreateLinkedTokenSource(stop, ct);
    }

    internal sealed class Lease : IDisposable
    {
        readonly string file, token = Guid.NewGuid().ToString();
        static readonly System.Collections.Concurrent.ConcurrentDictionary<string,string> released =
            new(StringComparer.OrdinalIgnoreCase);
        static bool Alive(JsonNode value)
        {
            if (value == null) return false;
            if (value is not JsonValue pid || !pid.TryGetValue<int>(out var id)) return false;
            if (id <= 0) return false;
            try { using var p = Process.GetProcessById(id); return !p.HasExited; }
            catch (ArgumentException) { return false; }
            catch { return true; }
        }
        public Lease(string root)
        {
            Directory.CreateDirectory(root);
            file = Path.Combine(root, "worker.lock");
            FileStream gate;
            try { gate = new FileStream(Path.Combine(root, "worker-gate.lock"), FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose); }
            catch (IOException) { throw new Fault("本地任务锁正在更新，请稍后重试；若持续出现，请反馈，不要删除数据"); }
            using (gate)
            {
                if (File.Exists(file))
                {
                    JsonNode old;
                    try { old = JsonNode.Parse(File.ReadAllText(file)); }
                    catch (Exception e) when (e is IOException or JsonException) { throw new Fault("转写任务正在启动，或上次任务意外中断。请稍后重试；持续出现时请反馈"); }
                    bool ours = released.TryGetValue(file, out string prior) && prior == old?["token"]?.ToString()
                        && old?["pid"] is JsonValue pid && pid.TryGetValue<int>(out int owner) && owner == Environment.ProcessId;
                    if (old?["pid"] == null || (!ours && Alive(old["pid"])) || Alive(old["childPid"]))
                        throw new Fault("另一个账号正在下载组件或转写，请等待完成后再试");
                    try { DurableFile.RetryIo(() => File.Delete(file)); released.TryRemove(file, out _); }
                    catch (IOException) { throw new Fault("转写状态正在变化，请重试"); }
                }
                Child(null);
            }
        }
        public void Child(int? id)
        {
            var temp = file + "." + token;
            try
            {
                File.WriteAllText(temp, JsonSerializer.Serialize(new { pid = Environment.ProcessId, childPid = id, token }));
                File.Move(temp, file, true);
            }
            finally { Remove(temp); }
        }
        public void Dispose()
        {
            try
            {
                DurableFile.RetryIo(() =>
                {
                    using var gate = new FileStream(Path.Combine(Path.GetDirectoryName(file), "worker-gate.lock"),
                        FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose);
                    if (JsonNode.Parse(File.ReadAllText(file))?["token"]?.ToString() != token) return;
                    File.Delete(file);
                });
            }
            catch (FileNotFoundException) { }
            catch (Exception ex)
            {
                released[file] = token;
                System.Diagnostics.Trace.TraceWarning("worker.lock release failed: {0}", ex.GetType().Name);
                try { Console.Error.WriteLine("worker.lock release failed: " + ex.GetType().Name); }
                catch (IOException) { }
            }
        }
    }
    static void Remove(string file) { try { File.Delete(file); } catch { } }
    static void Clean(string dir) { try { Directory.Delete(dir, true); } catch { } }
    static async Task Run(string file, string[] args, string cwd, int seconds, Lease lease, CancellationToken token)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(seconds));
        var info = new ProcessStartInfo(file)
        {
            WorkingDirectory = cwd,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true
        };
        foreach (var a in args) info.ArgumentList.Add(a);
        foreach (var key in new[] { "TMP", "TEMP", "TMPDIR" }) info.Environment[key] = cwd;
        timeout.Token.ThrowIfCancellationRequested();
        using var process = Process.Start(info);
        BackgroundJob.Manage(process);
        try
        {
            process.StandardInput.Close();
            lease?.Child(process.Id);
            var stdout = process.StandardOutput.BaseStream.CopyToAsync(Stream.Null, timeout.Token);
            var stderr = process.StandardError.BaseStream.CopyToAsync(Stream.Null, timeout.Token);
            await process.WaitForExitAsync(timeout.Token);
            await Task.WhenAll(stdout, stderr);
            if (process.ExitCode != 0)
            {
                string reason = unchecked((uint)process.ExitCode) switch
                {
                    0xc0000135 or 0xc000007b => "缺少运行库或位数不兼容，请检查 Microsoft Visual C++ x64 运行库",
                    0xc000001d => "处理器不支持组件所需指令",
                    _ => "组件运行失败"
                };
                throw new Fault($"{Path.GetFileName(file)} {reason}（0x{process.ExitCode:X8}）");
            }
        }
        catch (OperationCanceledException) when (!token.IsCancellationRequested) { throw new Fault("处理超时。请改用较短的音视频"); }
        finally
        {
            try { if (!process.HasExited) { process.Kill(true); await process.WaitForExitAsync(); } } catch { }
            lease?.Child(null);
        }
    }

    static string Resolve(string dir, string relative)
    {
        if (string.IsNullOrWhiteSpace(relative) || Path.IsPathRooted(relative) || relative.Contains(':')) throw new Fault("转写组件路径无效");
        string file = dir;
        foreach (var name in relative.Split('/', '\\'))
        {
            if (name is "" or "." or ".." || name.TrimEnd(' ', '.') != name) throw new Fault("转写组件路径越界");
            file = Path.Combine(file, name);
            if (File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint)) throw new Fault("转写组件路径无效");
        }
        if (new FileInfo(file).Length == 0) throw new Fault("本地转写组件缺失或为空");
        return file;
    }
    static async Task<string> Digest(string file, CancellationToken ct)
    {
        await using var input = File.OpenRead(file);
        return Convert.ToHexString(await SHA256.HashDataAsync(input, ct)).ToLowerInvariant();
    }
    async Task<Tools> Inspect(string dir, bool bundled, CancellationToken ct)
    {
        if (File.GetAttributes(dir).HasFlag(FileAttributes.ReparsePoint)) throw new Fault("转写组件路径无效");
        var manifest = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(dir, bundled ? "bundle.json" : "ready.json"), ct));
        var paths = bundled ? manifest["tools"] : manifest;
        string Tool(string key, string expected)
        {
            string rel = (string)paths[key];
            var file = Resolve(dir, rel);
            if (!Path.GetFileName(file).Equals(expected, StringComparison.OrdinalIgnoreCase) ||
                bundled && manifest["files"][rel] == null) throw new Fault("转写组件路径无效");
            return file;
        }
        var tools = new Tools(Tool("whisper", "whisper-cli.exe"), Tool("ffmpeg", "ffmpeg.exe"), Tool("model", "ggml-base.bin"));
        // Other accounts can replace the shared runtime without changing the paths.
        var files = bundled ? manifest["files"].AsObject().Select(pair => Resolve(dir, pair.Key)).ToArray()
                            : new[] { tools.whisper, tools.ffmpeg, tools.model };
        string Stamp() => manifest.ToJsonString() + string.Concat(files.Select(path =>
        {
            var f = new FileInfo(path);
            return $"|{f.Length}:{f.LastWriteTimeUtc.Ticks}:{f.CreationTimeUtc.Ticks}";
        }));
        var stamp = Stamp();
        if (verified == tools && verifiedStamp == stamp && Environment.TickCount64 - verifiedAt < 60000) return tools;
        verified = null;
        if (bundled)
        {
            if ((int)manifest["version"] != 1) throw new Fault("转写组件版本无效");
            foreach (var pair in manifest["files"].AsObject())
                if (await Digest(Resolve(dir, pair.Key), ct) != (string)pair.Value) throw new Fault("离线转写组件校验失败");
        }
        await run(tools.whisper, ["--help"], Path.GetDirectoryName(tools.whisper), 5, null, ct);
        await run(tools.ffmpeg, ["-version"], Path.GetDirectoryName(tools.ffmpeg), 5, null, ct);
        if (stamp != Stamp()) throw new Fault("转写组件已更新，请重新检查");
        verifiedStamp = stamp;
        verified = tools;
        verifiedAt = Environment.TickCount64;
        return tools;
    }
    internal async Task<string> ResolveMediaEncoder(CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(bundle))
        {
            string bundled = Path.GetFullPath(Path.Combine(bundle, "..", "media", "ffmpeg.exe"));
            if (File.Exists(bundled)) return bundled;
        }
        var (tools, _) = await Check(ct);
        return tools?.ffmpeg;
    }

    static string Message(Exception ex) => ex is Fault ? ex.Message : "本地转写组件缺失或运行失败，请检查安装目录";
    async Task<(Tools tools, JsonObject view)> Check(CancellationToken ct)
    {
        await probe.WaitAsync(ct);
        try
        {
            JsonObject view;
            lock (sync) view = status.DeepClone().AsObject();
            string current = Path.Combine(root, "runtime-v1"), error = "", selected = current;
            Tools tools = null;
            bool bundled = false;
            foreach (string dir in new[] { bundle, current, current + ".previous" })
            {
                if (!Directory.Exists(dir)) continue;
                try
                {
                    tools = await Inspect(dir, dir == bundle, ct);
                    selected = dir;
                    bundled = dir == bundle;
                    break;
                }
                catch (Exception ex) when (ex is not OperationCanceledException) { if (error == "") error = Message(ex); }
            }
            view["ready"] = tools != null;
            view["error"] = tools == null && error != "" ? error : (string)view["error"] ?? "";
            view["warning"] = tools != null && selected != bundle && error != "" ? "已改用之前安装的可用转写组件。" : "";
            view["storagePath"] = root; view["componentPath"] = selected; view["bundled"] = bundled;
            view["downloadBytes"] = Assets.Sum(a => a.size);
            view["supported"] = OperatingSystem.IsWindows() && System.Runtime.InteropServices.RuntimeInformation.ProcessArchitecture == System.Runtime.InteropServices.Architecture.X64;
            return (tools, view);
        }
        finally { probe.Release(); }
    }
}
