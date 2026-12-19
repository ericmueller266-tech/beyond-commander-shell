using System.Text.Json;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeSpeech
{
    static readonly (string name, string label, int size, string hash, string url)[] Assets = [
        ("whisper.zip","识别组件",8928640,"6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb","https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip"),
        ("ffmpeg.zip","音视频处理组件",114768076,"60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba","https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip"),
        ("ggml-base.bin","多语言模型",147951465,"60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe","https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin")
    ];
    async Task<BridgeReply> Install(CancellationToken ct)
    {
        var (tools, view) = await Check(ct);
        if (tools != null || (string)view["state"] == "installing") return new(202, view);
        if (!(bool)view["supported"]) throw new Fault("一键安装目前支持 Windows x64");
        if (((string)view["error"]).Contains("Visual C++")) throw new Fault((string)view["error"]);
        lock (sync)
        {
            ct.ThrowIfCancellationRequested();
            stop.ThrowIfCancellationRequested();
            if (installing == null)
            {
                var lease = new Lease(root);
                installing = LinkStopLocked();
                status = new() { ["state"] = "installing", ["stage"] = "准备下载", ["percent"] = 0 };
                var owner = installing;
                TrackWorkerLocked(Task.Run(() => PerformInstall(owner, lease)));
            }
            foreach (var entry in status) view[entry.Key] = entry.Value?.DeepClone();
            view["error"] = "";
            return new(202, view);
        }
    }
    async Task PerformInstall(CancellationTokenSource owner, Lease lease)
    {
        var stage = Path.Combine(root, "install-" + Guid.NewGuid());
        var ct = owner.Token;
        string error = null;
        try
        {
            if (new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace < 1L << 30) throw new Fault("数据盘可用空间不足，请至少预留 1 GB");
            var packed = Directory.CreateDirectory(Path.Combine(stage, "downloads")).FullName;
            var runtime = Directory.CreateDirectory(Path.Combine(stage, "runtime")).FullName;
            foreach (var asset in Assets)
            {
                lock (sync) { status["stage"] = "下载" + asset.label; status["percent"] = 0; }
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromMinutes(20));
                var token = timeout.Token;
                var file = Path.Combine(packed, asset.name);
                try
                {
                    await FastDownloader.Download(asset.url, file, (done, total) => {
                        lock (sync) status["percent"] = (int)(done * 100 / asset.size);
                    }, token, exact: asset.size, cache: Path.Combine(root, asset.name), verify: async path => {
                        if (await Digest(path, token) != asset.hash) throw new Fault("下载组件校验失败，未启用");
                    });
                }
                catch (InvalidDataException) { throw new Fault("下载组件大小不符"); }
            }
            lock (sync) status["stage"] = "解压并检查组件";
            foreach (var component in new[] { "whisper", "ffmpeg" })
            {
                ct.ThrowIfCancellationRequested();
                if (SpeechArchive.Extract(stage, component) != 0) throw new Fault("组件解压失败，未启用");
            }
            File.Move(Path.Combine(packed, "ggml-base.bin"), Path.Combine(runtime, "ggml-base.bin"));
            string Find(string name) => Path.GetRelativePath(runtime, Directory.EnumerateFiles(runtime, name, SearchOption.AllDirectories).Single());
            await File.WriteAllTextAsync(Path.Combine(runtime, "ready.json"), JsonSerializer.Serialize(new
            {
                whisper = Find("whisper-cli.exe"),
                ffmpeg = Find("ffmpeg.exe"),
                model = "ggml-base.bin"
            }), ct);
            await Replace(runtime, ct);
        }
        catch (Exception e) { error = ct.IsCancellationRequested ? "已取消安装" : e is Fault ? e.Message : "组件安装失败，请检查网络和磁盘空间"; }
        finally
        {
            Clean(stage);
            lease.Dispose();
            lock (sync)
            {
                installing = null;
                status = error == null ? new() { ["state"] = "ready" } : new() { ["state"] = "error", ["error"] = error };
            }
            owner.Dispose();
        }
    }
    internal async Task Replace(string candidate, CancellationToken ct)
    {
        await probe.WaitAsync(ct);
        try
        {
            await Inspect(candidate, false, ct);
            ct.ThrowIfCancellationRequested();
            var dest = Path.Combine(root, "runtime-v1");
            var backup = dest + ".previous";
            if (Directory.Exists(backup)) backup += "-" + Guid.NewGuid();
            bool moved = Directory.Exists(dest), placed = false;
            if (moved) DurableFile.RetryIo(() => Directory.Move(dest, backup), ct);
            try
            {
                DurableFile.RetryIo(() => Directory.Move(candidate, dest), ct);
                placed = true;
                verified = null;
                await Inspect(dest, false, ct);
            }
            catch
            {
                verified = null;
                string rejected = null;
                try
                {
                    if (placed && Directory.Exists(dest))
                    {
                        try { DurableFile.RetryIo(() => Directory.Move(dest, candidate)); }
                        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                        {
                            // The staging path may itself be occupied. Free the old runtime's slot first.
                            rejected = dest + ".rejected-" + Guid.NewGuid();
                            if (Directory.Exists(dest)) DurableFile.RetryIo(() => Directory.Move(dest, rejected));
                        }
                    }
                }
                finally
                {
                    if (moved) DurableFile.RetryIo(() => Directory.Move(backup, dest));
                }
                if (rejected != null) Clean(rejected);
                throw;
            }
            if (moved) Clean(backup);
        }
        finally { probe.Release(); }
    }
}
