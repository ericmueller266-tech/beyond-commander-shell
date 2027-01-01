using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // ------------------------------------------------------------ R38：腾讯混元本地翻译模型（可选）
    static string HY_DIR => Path.Combine(ROOT, "LocalHY");
    static string HY_RUNTIME => Path.Combine(HY_DIR, "runtime");
    const int HY_PORT = 8991;
    // 模型精度：新装下 8 位（Q8_0，约 1.9 GB，比以前的 4 位准）。以前装了 4 位的继续用 4 位，点「腾讯混元」可以升级到 8 位
    const string HY_Q8 = "Hy-MT2-1.8B-Q8_0.gguf", HY_Q4 = "Hy-MT2-1.8B-Q4_K_M.gguf";
    const long HY_Q8_MIN = 1500L * 1024 * 1024, HY_Q4_MIN = 900L * 1024 * 1024;
    static bool hyFileOk(string file, long min) { try { return new FileInfo(Path.Combine(HY_DIR, file)).Length >= min; } catch { return false; } }
    static string HY_MODEL_FILE => hyFileOk(HY_Q8, HY_Q8_MIN) || !hyFileOk(HY_Q4, HY_Q4_MIN) ? HY_Q8 : HY_Q4;
    static string HY_MODEL => Path.Combine(HY_DIR, HY_MODEL_FILE);
    static long HY_MODEL_MIN => HY_MODEL_FILE == HY_Q8 ? HY_Q8_MIN : HY_Q4_MIN;
    static string[] hyModelUrls(string file) => new[] { "https://huggingface.co", "https://hf-mirror.com" }.Select(h => $"{h}/tencent/Hy-MT2-1.8B-GGUF/resolve/6c541cd9ceb0f6ae60efb2c29fb597a498203db1/{file}?download=true").ToArray();
    static int hyPrecision() => hyFileOk(HY_Q8, HY_Q8_MIN) ? 8 : hyFileOk(HY_Q4, HY_Q4_MIN) ? 4 : 0;
    sealed class HyState { public bool installed, running, busy, starting, needRuntime, removing; public string step = "", error = ""; public long done, total, pushAt; public Process child; public CancellationTokenSource abort; public int lowered; }
    static readonly HyState hy = new();
    // 停止时端口探测、健康检查可能尚未返回。旧请求不能在卸载或重新启动后回写状态。
    static long hyStartGeneration;

    static string hyExe()
    {
        const string want = "llama-server.exe";
        string look(string dir, int depth)
        {
            DirectoryInfo di; FileSystemInfo[] list;
            try { di = new DirectoryInfo(dir); list = di.GetFileSystemInfos(); } catch { return ""; }
            var hit = list.FirstOrDefault(d => d is FileInfo && d.Name.ToLowerInvariant() == want); if (hit != null) return hit.FullName;
            if (depth > 0) foreach (var d in list) if (d is DirectoryInfo) { var r = look(d.FullName, depth - 1); if (r != "") return r; }
            return "";
        }
        return look(HY_RUNTIME, 3);
    }

    const string RuntimeHash = "3fc7f5b04d625a9cb4bdb3afbf6eb863ba3e44e00d3191cee26047636530334b";
    const string ModelHash = "5c3fe0b1408a5ceb0143184ef247b11b579c525f4b02b060e6c851bb76fef1a4";
    const string RuntimeUrl = "https://github.com/ggml-org/llama.cpp/releases/download/b9196/llama-b9196-bin-win-cpu-x64.zip";

    static bool hyModelOk() { try { return new FileInfo(HY_MODEL).Length >= HY_MODEL_MIN; } catch { return false; } }

    static object hyState() => new
    {
        needRuntime = hy.needRuntime, installed = hy.installed, running = hy.running, busy = hy.busy, starting = hy.starting, step = hy.step,
        pct = hy.total > 0 ? Math.Min(100, (int)Math.Floor(hy.done * 100.0 / hy.total)) : 0, mb = (long)Math.Round(hy.done / 1048576.0), error = hy.error, dir = HY_DIR,
        bits = hyPrecision(),
    };

    static void hyCheckGguf(string file)
    {
        var head = new byte[4];
        using (var f = File.OpenRead(file)) f.ReadExactly(head, 0, 4);
        if (Encoding.Latin1.GetString(head) != "GGUF") { File.Delete(file); throw new Exception("下载到的不是模型文件"); }
    }

    // 以前装的 4 位 → 8 位：先在旁边下好、校验（这期间照常用 4 位翻译），再停掉、换上 8 位、删掉 4 位、重新启动
    static async Task<object> hyUpgrade()
    {
        if (hy.busy || hy.removing || hyPrecision() != 4) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            string q8 = Path.Combine(HY_DIR, HY_Q8);
            await hyDownload(hyModelUrls(HY_Q8), q8, "下载 8 位模型（约 1.9 GB）", HY_Q8_MIN, ModelHash);
            hyCheckGguf(q8);
            log("hy upgraded", HY_Q8, new FileInfo(q8).Length);
            hyStop(); await sleep(800);
            for (int i = 0; i < 6; i++) { try { File.Delete(Path.Combine(HY_DIR, HY_Q4)); break; } catch { await sleep(300); } }
            hy.step = ""; toast("腾讯混元已换成 8 位模型，正在重新启动。", "ok");
            Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : Js.Slice(Friendly.Why(e), 0, 200); hy.step = "";
            log("hy upgrade", e.Message);
            if (e.Message != "已取消") toast("8 位模型没下载成功：" + hy.error + "。现在继续用原来的 4 位模型，可以稍后再试。", "warn");
        }
        finally { hy.abort?.Dispose(); hy.abort = null; hy.busy = false; hyPush(true); }
        return hyState();
    }

    static void hyPush(bool force = false) { long now = Now; if (!force && now - hy.pushAt < 700) return; hy.pushAt = now; try { push(); } catch { } }

    static async Task hyDownload(IEnumerable<string> urls, string dest, string label, long minBytes, string expected = null)
    {
        Exception last = new Exception("下载失败");
        foreach (var url in urls)
        {
            try
            {
                hy.step = label; hy.done = 0; hy.total = 0; hyPush(true);
                IProgress<(long, long)> updates = new Progress<(long done, long total)>(p => {
                    hy.done = p.done; hy.total = p.total; hyPush();
                });
                await FastDownloader.Download(url, dest + ".pending",
                    (done, total) => updates.Report((done, total)), hy.abort.Token, minBytes);
                string pending = dest + ".pending";
                try
                {
                    if (expected != null)
                    {
                        using var input = File.OpenRead(pending);
                        var digest = await System.Security.Cryptography.SHA256.HashDataAsync(input, hy.abort.Token);
                        if (!Convert.ToHexString(digest).Equals(expected, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("下载文件 SHA-256 校验失败");
                    }
                    File.Move(pending, dest, true);
                }
                finally { File.Delete(pending); }
                return;
            }
            catch (Exception e)
            {
                if (hy.abort.IsCancellationRequested) throw new Exception("已取消");
                last = e; string host = ""; try { host = new Uri(url).Host; } catch { }
                log("hy download failed", label, host, e.Message);
            }
        }
        throw last;
    }

    static async Task<object> hyInstall()
    {
        if (hy.busy || hy.removing) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            Directory.CreateDirectory(HY_RUNTIME);
            if (hyExe() == "")
            {
                hy.step = "查找运行程序"; hyPush(true);
                string zip = Path.Combine(HY_DIR, "runtime.zip");
                await hyDownload(new[] { RuntimeUrl }, zip, "下载运行程序", 1024 * 1024, RuntimeHash);
                hy.step = "解压运行程序"; hyPush(true);
                await Task.Run(() => ZipFile.ExtractToDirectory(zip, HY_RUNTIME, true));
                try { File.Delete(zip); } catch { }
                if (hyExe() == "") throw new Exception("运行程序解压后没找到 llama-server.exe");
                log("hy runtime ready", Path.GetFileName(Path.GetDirectoryName(hyExe())));
            }
            if (!hyModelOk())
            {
                string q8 = Path.Combine(HY_DIR, HY_Q8);
                await hyDownload(hyModelUrls(HY_Q8), q8, "下载模型（约 1.9 GB）", HY_Q8_MIN, ModelHash);
                hyCheckGguf(q8);
                log("hy model ready", HY_Q8, new FileInfo(q8).Length);
            }
            hy.installed = true; hy.step = ""; toast("腾讯混元翻译模型已下载好，正在启动。", "ok");
            Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : Js.Slice(Friendly.Why(e), 0, 200); hy.step = "";
            log("hy install", e.Message);
            if (e.Message != "已取消") toast("腾讯混元没下载成功：" + hy.error + "。可以再点一次；多半是这台电脑的网络到不了下载站。", "warn");
        }
        finally { hy.abort?.Dispose(); hy.abort = null; hy.busy = false; hyPush(true); }
        return hyState();
    }

    static object hyCancel() { try { hy.abort?.Cancel(); } catch { } return hyState(); }

    // R61：llama-server 要用微软 VC++ 运行库，很多电脑没装：启动前先看系统里有没有这几个文件
    static readonly string[] HY_RUNTIME_DLLS = { "vcruntime140.dll", "msvcp140.dll" };
    static List<string> hyRuntimeMissing()
    {
        string sys = Path.Combine(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows", "System32"), exe = hyExe(), local = exe != "" ? Path.GetDirectoryName(exe) : "";
        return HY_RUNTIME_DLLS.Where(f => !File.Exists(Path.Combine(sys, f)) && !(local != "" && File.Exists(Path.Combine(local, f)))).ToList();
    }

    static async Task<object> hyInstallRuntime()
    {
        if (hy.busy || hy.removing) return hyState();
        hy.busy = true; hy.error = ""; hy.abort = new CancellationTokenSource(); hyPush(true);
        try
        {
            Directory.CreateDirectory(HY_DIR);
            string file = Path.Combine(HY_DIR, "vc_redist.x64.exe");
            await hyDownload(new[] { MsRuntime.VcRedistUrl }, file, "下载微软运行库", 5 * 1048576);
            int code;
            // 要用管理员权限运行：先拿住文件（只许读）并核对微软签名，核对完到运行结束文件不能被换掉
            using (var hold = File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (!MsRuntime.IsMicrosoftSigned(file, out var why)) throw new Exception("微软安装器签名核对没通过（" + why + "）");
                hy.step = "安装微软运行库（请在弹出的窗口里点“是”）"; hyPush(true);
                try
                {
                    using var p = Process.Start(new ProcessStartInfo { FileName = file, Arguments = "/install /passive /norestart", UseShellExecute = true, Verb = "runas" });
                    if (p == null) throw new IOException("安装程序未启动");
                    await p.WaitForExitAsync();
                    code = p.ExitCode;
                }
                catch (System.ComponentModel.Win32Exception) { code = 1; }
                catch { code = -1; }
            }
            log("hy runtime install", code);
            try { File.Delete(file); } catch { }
            if (hyRuntimeMissing().Count > 0) throw new Exception(code == 1 || code == -1 ? "没装上（管理员确认被取消了？）" : "安装程序结束了（" + code + "），但运行库还是没有");
            hy.needRuntime = false; hy.step = ""; toast("微软运行库装好了，正在启动腾讯混元。", "ok");
            hy.abort?.Dispose(); hy.abort = null; hy.busy = false; Js.Fire(hyStart());
        }
        catch (Exception e)
        {
            hy.error = e.Message == "已取消" ? "" : "运行库没装上：" + Js.Slice(Friendly.Why(e), 0, 160); hy.step = "";
            if (hy.error != "") toast(hy.error + "。也可以自己在微软官网搜“VC++ 运行库 x64”下载安装。", "warn");
        }
        finally { hy.abort?.Dispose(); hy.abort = null; hy.busy = false; hyPush(true); }
        return hyState();
    }

    // server.log 只能有一个写入口：模型运行时由 hyLogStream 写（模型输出也走它），
    // 否则另开一个只读共享的句柄会因为文件已被写入而失败，“hy health timeout”这类诊断就丢了
    static readonly object hyLogGate = new();
    static FileStream hyLogStream;

    static void hyLaunchLog(string message)
    {
        var bytes = Encoding.UTF8.GetBytes(DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") + " " + message + Environment.NewLine);
        try
        {
            lock (hyLogGate)
            {
                if (hyLogStream != null) { hyLogStream.Write(bytes); hyLogStream.Flush(); return; }
                using var file = new FileStream(Path.Combine(HY_DIR, "server.log"), FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
                file.Write(bytes);
            }
        }
        catch (Exception e) { log("hy log unavailable", e.GetType().Name); }
    }

    static async Task hyStart()
    {
        hy.installed = hyExe() != "" && hyModelOk();
        if (!hy.installed || hy.child != null || hy.starting || hy.removing || quitting) return;
        long generation = ++hyStartGeneration;
        bool current() => generation == hyStartGeneration && !quitting && !hy.removing;
        {
            var miss = hyRuntimeMissing();
            if (miss.Count > 0) { hyLaunchLog("hy runtime missing " + string.Join(",", miss)); hy.needRuntime = true; hy.error = "这台电脑缺少微软 VC++ 运行库（" + string.Join("、", miss) + "），腾讯混元启动不了。点“腾讯混元”可以一键安装"; log("hy runtime missing", miss.Count); hyPush(true); return; }
            hy.needRuntime = false;
        }
        hy.starting = true;
        try
        {
            bool occupied = await portOpen(HY_PORT);
            if (!current()) return;
            if (occupied)
            {
                var health = await fetch($"http://127.0.0.1:{HY_PORT}/health", timeoutMs: 1500);
                if (!current()) return;
                hy.running = health.ok && J.S(J.Parse(health.body), "status") == "ok";
                hy.error = hy.running ? "" : "8991 端口已占用，模型健康检查未通过";
                hyLaunchLog(hy.running ? "hy ready" : "hy port busy");
                hy.starting = false; hyPush(true); return;
            }
        }
        catch (Exception e)
        {
            if (!current()) return;
            hy.starting = false; hy.error = "模型健康检查失败：" + Friendly.Why(e); hyLaunchLog("hy health failed"); hyPush(true); return;
        }
        string exe = hyExe(); hy.starting = true; hy.error = "";
        int threads = Math.Max(2, Math.Min(4, Environment.ProcessorCount / 2));
        // R62：路径里有中文时 llama-server 读命令行会乱码：改成从程序所在目录出发的相对路径
        string exeDir = Path.GetDirectoryName(exe);
        string hyCwd = exeDir, modelArg = Path.GetRelativePath(exeDir, HY_MODEL);
        if (string.IsNullOrEmpty(modelArg) || Paths.NON_ASCII.IsMatch(modelArg) || Path.IsPathRooted(modelArg)) { hyCwd = HY_DIR; modelArg = HY_MODEL_FILE; }
        var args = new[] { "-m", modelArg, "-c", "8192", "-np", "2", "--host", "127.0.0.1", "--port", HY_PORT.ToString(), "--jinja", "--temp", "0.7", "--top-p", "0.6", "--top-k", "20", "--repeat-penalty", "1.05", "-t", threads.ToString() };
        Process child;
        try { var path = Path.Combine(HY_DIR, "server.log"); if (File.Exists(path) && new FileInfo(path).Length > 2 * 1024 * 1024) File.Move(path, path + ".1", true); } catch (IOException) { }
        hyLaunchLog("hy starting");
        try
        {
            var psi = new ProcessStartInfo { FileName = exe, WorkingDirectory = hyCwd, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = false };
            foreach (var a in args) psi.ArgumentList.Add(a);
            child = Process.Start(psi);
            if (child == null) throw new Exception("进程没有启动");
        }
        catch (Exception e) { hy.starting = false; hy.error = "启动不了：" + e.Message; hyLaunchLog("hy start failed " + e.HResult); log("hy start", e.Message); hyPush(true); return; }
        FileStream logFile = null;
        try { logFile = new FileStream(Path.Combine(HY_DIR, "server.log"), FileMode.Append, FileAccess.Write, FileShare.ReadWrite); }
        catch (Exception e) { log("hy log unavailable", e.GetType().Name); }
        lock (hyLogGate) hyLogStream = logFile;   // 旧句柄（如有）由它自己那次 observeExit 关掉
        var gate = hyLogGate;
        async Task pump(StreamReader reader)
        {
            var buffer = new char[4096];
            try
            {
                int count;
                while ((count = await reader.ReadAsync(buffer, 0, buffer.Length).ConfigureAwait(false)) > 0)
                {
                    if (logFile == null) continue;
                    var bytes = Encoding.UTF8.GetBytes(buffer, 0, count);
                    lock (gate) { logFile.Write(bytes); logFile.Flush(); }
                }
            }
            catch (IOException) { }
        }
        var drained = Task.WhenAll(pump(child.StandardOutput), pump(child.StandardError));
        hy.child = child; log("hy starting", threads, "threads", Paths.NON_ASCII.IsMatch(HY_MODEL) ? "non-ascii-path" : "ascii-path");
        // R66：启动恢复窗口那一阵先让混元低一档，恢复完再调回普通
        if (restoringSession) { try { if (ProcNative.SetPriority((uint)child.Id, 0x4000 /* BELOW_NORMAL */)) { hy.lowered = child.Id; log("hy priority", "below-normal while restoring"); } } catch { } }
        async Task observeExit()
        {
            using var process = child;
            await child.WaitForExitAsync();
            try { await drained; }
            finally { lock (hyLogGate) { if (hyLogStream == logFile) hyLogStream = null; logFile?.Dispose(); } }
            uint exit = unchecked((uint)child.ExitCode);
            hyLaunchLog("hy exit " + exit);
            if (hy.child != child) return;
            hy.child = null;
            bool was = hy.running; hy.running = false; hy.starting = false;
            int code = 0; try { code = child.ExitCode; } catch { }
            if (!quitting && !hy.removing)
            {
                uint u = unchecked((uint)code);
                if (u == 0xC0000135 || u == 0xC0000142 || u == 0xC000007B) { hy.needRuntime = true; hy.error = "这台电脑缺少微软 VC++ 运行库，腾讯混元启动不了。点“腾讯混元”可以一键安装"; }
                else if (u == 0xC000001D) hy.error = "这台电脑的 CPU 太老，跑不了腾讯混元（可以继续用在线翻译）";
                else hy.error = was ? "模型服务退出了（" + u + "），重启指挥舱会再启动" : "模型服务没启动起来（" + u + "），原因在 LocalHY\\server.log 里";
                log("hy exit", u);
            }
            hyPush(true);
        }
        Js.Fire(observeExit());
        for (int i = 0; i < 90 && hy.child == child && !quitting; i++)   // 加载模型要几秒到几十秒
        {
            await sleep(1500);
            if (!current() || hy.child != child) return;
            try { var r = await fetch($"http://127.0.0.1:{HY_PORT}/health", timeoutMs: 1200); if (hy.child == child && r.ok && J.S(J.Parse(r.body), "status") == "ok") { hy.running = true; hy.starting = false; log("hy ready"); hyPush(true); return; } } catch { }
        }
        if (hy.child == child && !quitting) { hy.error = "模型在等待时间内未就绪，请查看 LocalHY\\server.log"; hyLaunchLog("hy health timeout"); }
        if (hy.child == child) { hy.starting = false; hyPush(true); }
    }

    static void hyStop() { ++hyStartGeneration; var c = hy.child; hy.child = null; hy.running = hy.starting = false; if (c != null) { try { c.Kill(); } catch { } } }
    static void hyRestorePriority()
    {
        int pid = hy.lowered; if (pid == 0) return; hy.lowered = 0;
        if (hy.child != null && hy.child.Id == pid) { try { ProcNative.SetPriority((uint)pid, 0x20 /* NORMAL */); log("hy priority", "normal"); } catch { } }
    }

    static async Task<object> hyRemove()
    {
        if (hy.busy || hy.removing) return hyState();
        hy.removing = true; hyStop(); await sleep(800);
        try
        {
            if (string.Equals(Path.GetDirectoryName(HY_DIR), ROOT, StringComparison.OrdinalIgnoreCase) && Path.GetFileName(HY_DIR) == "LocalHY")
            {
                for (int i = 0; ; i++)
                {
                    try { if (Directory.Exists(HY_DIR)) Directory.Delete(HY_DIR, true); break; }
                    catch when (i < 5) { await sleep(300); }
                }
            }
        }
        catch (Exception e) { log("hy remove", e.Message); toast("没删干净（文件还被占用）：退出指挥舱后手动删掉 LocalHY 文件夹。", "warn"); }
        hy.removing = false; hy.installed = hyExe() != "" && hyModelOk(); hy.error = ""; hyPush(true);
        if (!hy.installed) toast("腾讯混元翻译模型已删除。", "ok");
        return hyState();
    }
}
