using System.Diagnostics;
using System.Net.Sockets;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell;

// main.js 第 1~330 行：日志、配置、小工具。
// 整个 main.js 搬成这一个 static partial class Core（分在 Core.*.cs 几个文件里），函数名、变量名都照原样，方便对照。
internal static partial class Core
{
    public static bool IS_WIN = true;
    static string ROOT => Paths.ROOT;
    static string PATCH_DIR => Paths.PATCH_DIR;
    static string CONFIG_PATH => Paths.CONFIG_PATH;
    static string DEFAULT_PROFILES => Paths.DEFAULT_PROFILES;
    static string PID_FILE => Paths.PID_FILE;
    const string HOME_URL = Paths.HOME_URL;
    const string DATA_URL = Paths.DATA_URL;

    static void log(params object[] a) => Log.Write(a);
    static bool healthDirty;

    static Task sleep(double ms) => Js.Sleep(ms);
    static bool exists(string p) => Paths.Exists(p);
    static long Now => Js.Now;
    static JsTimer setTimeout(Action fn, double ms = 0) => Js.SetTimeout(fn, ms);
    static void clearTimeout(JsTimer t) => Js.ClearTimeout(t);
    static JsTimer setInterval(Action fn, double ms) => Js.SetInterval(fn, ms);

    // R68 C#：兜底。几个函数当场互相调用、越套越深（JS 里 await 一定先让出去，C# 里不一定）会把栈撑爆：
    // 栈溢出在 .NET 里接不住，指挥舱当场没了（事件日志里是 0xC00000FD）。layout / select / activate 这几个总入口
    // 进来时先看一眼：栈快用完了就这一次不往下做，16 毫秒后再做，并在日志里记下是从哪条路套进来的（10 秒最多记一次）
    static long deepLogAt;
    static bool tooDeep(string where, Action retry)
    {
        if (System.Runtime.CompilerServices.RuntimeHelpers.TryEnsureSufficientExecutionStack()) return false;
        if (Now - deepLogAt > 10000)
        {
            deepLogAt = Now;
            string chain = "";
            try { chain = string.Join(" < ", new StackTrace(1, false).GetFrames().Take(16).Select(f => f.GetMethod()?.Name ?? "?")); } catch { }
            log("stack deep", where, chain);
        }
        if (retry != null) setTimeout(retry, 16);
        return true;
    }

    // R62：两个 PowerShell 小助手运行时要临时编译一段 C#，编译用的是系统临时文件夹。
    // 用户名是中文时临时文件夹路径也是中文，在非中文系统语言的电脑上可能编译失败。这种电脑上给它们换一个纯英文的临时文件夹。
    static Dictionary<string, string> helperEnv()
    {
        string t = Environment.GetEnvironmentVariable("TEMP") ?? Environment.GetEnvironmentVariable("TMP") ?? "";
        if (!Paths.NON_ASCII.IsMatch(t)) return null;
        string dir = Path.Combine(Environment.GetEnvironmentVariable("ProgramData") ?? @"C:\ProgramData", "BeyondCommander", "tmp");
        try { Directory.CreateDirectory(dir); } catch { return null; }
        return new Dictionary<string, string> { ["TEMP"] = dir, ["TMP"] = dir };
    }

    // execFile：出错返回 ''（照 run()）
    // R67 C#：写剪贴板。别的程序正占着剪贴板时 WinForms 会直接抛错（Electron 的 clipboard.writeText 不会）：多试几次，失败就算了，不让整个操作跟着失败
    static bool clipboardSet(string text)
    {
        try
        {
            if (string.IsNullOrEmpty(text)) Clipboard.Clear();
            else Clipboard.SetDataObject(text, true, 10, 50);
            return true;
        }
        catch (Exception e) { log("clipboard", e.Message); return false; }
    }

    // 运行指挥舱自带的 PowerShell 脚本：执行策略用 RemoteSigned（本机自己的脚本照常能跑），
    // 不用杀毒软件最警惕的「Bypass + 隐藏窗口 + 编码命令」写法。只有脚本被标成「从网上下载的」（RemoteSigned 会拦）时才用 Bypass。
    internal static readonly string PS_EXE = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
    internal static string psPolicy(string script)
    {
        try { using var zone = new FileStream(script + ":Zone.Identifier", FileMode.Open, FileAccess.Read); return "Bypass"; }
        catch { return "RemoteSigned"; }
    }
    internal static List<string> psFileArgs(string script, IEnumerable<string> before, IEnumerable<string> after = null)
    {
        var args = new List<string>(before) { "-ExecutionPolicy", psPolicy(script), "-File", script };
        if (after != null) args.AddRange(after);
        return args;
    }
    public static async Task<string> run(string file, IEnumerable<string> args, int timeout = 30000, Dictionary<string, string> env = null, string cwd = null)
    {
        try
        {
            var psi = new ProcessStartInfo { FileName = file, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            foreach (var a in args) psi.ArgumentList.Add(a);
            if (env != null) foreach (var (k, v) in env) psi.Environment[k] = v;
            if (cwd != null) psi.WorkingDirectory = cwd;
            using var p = Process.Start(psi);
            if (p == null) return "";
            var outTask = p.StandardOutput.ReadToEndAsync();
            var errTask = p.StandardError.ReadToEndAsync();
            using var cts = new CancellationTokenSource(timeout);
            try { await p.WaitForExitAsync(cts.Token); }
            catch (OperationCanceledException)
            {
                try { p.Kill(true); } catch { }
                _ = Task.WhenAll(outTask, errTask).ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                return "";
            }
            string output = await outTask; await errTask;
            return p.ExitCode == 0 ? output : "";
        }
        catch { return ""; }
    }

    static readonly SharedReads<int,bool> panelProbes = new();
    static Task<bool> portOpen(int port) => port == 7790
        ? panelProbes.Read(port,()=>ProbePort(port)) : ProbePort(port);

    static async Task<bool> ProbePort(int port)
    {
        try
        {
            using var c = new TcpClient();
            using var deadline = new CancellationTokenSource(500);
            await c.ConnectAsync(System.Net.IPAddress.Loopback, port, deadline.Token);
            return c.Connected;
        }
        catch { return false; }
    }

    // ------------------------------------------------------------ 配置
    public static Config config;
    static bool navDirty;
    static IdleConfigSaver navSaver;

    static void initConfig()
    {
        config = Config.Load(CONFIG_PATH);
        FastDownloader.Enabled = config.downloadAccel;
        // “当前停在哪个窗口”“哪些窗口开着”这类导航记录：攒一下在后台写。其它设置仍然立刻同步保存
        navSaver = new IdleConfigSaver(CONFIG_PATH, () => config.Serialize(), e => log("config idle save", e.Message), () => { navDirty = false; });
        // 上次异常退出留下的后台保存临时文件
        try
        {
            foreach (var f in Directory.EnumerateFiles(ROOT))
                if (System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(f), @"^config\.json\.idle-\d+-\d+\.(tmp|bak)$")) { try { File.Delete(f); } catch { } }
        }
        catch { }
    }

    static void saveNav() { navDirty = true; navSaver.Schedule(); }

    static void saveConfig()
    {
        navSaver.Cancel(); navDirty = false;
        try
        {
            DurableFile.WriteText(CONFIG_PATH, config.Serialize(), keepBak: true);
        }
        catch (Exception e)
        {
            navDirty = true;
            log("config", e.Message);
            throw new Exception("设置保存失败，请检查程序目录是否可写及磁盘剩余空间。");
        }
    }

    static string profilesRoot() => !string.IsNullOrEmpty(config.profilesRoot) ? config.profilesRoot : DEFAULT_PROFILES;
    static bool validName(string n) => ChromeProfiles.ValidName(n);
    static bool isWsKey(string k) => k != null && (k.StartsWith("chrome:", StringComparison.Ordinal) || k.StartsWith("ads:", StringComparison.Ordinal) || k.StartsWith("bit:", StringComparison.Ordinal) || k.StartsWith(SdPrefix,StringComparison.Ordinal));

    static void rememberOpen(string key)
    {
        if (!isWsKey(key) || config.lastOpen.Contains(key)) return;
        config.lastOpen.Add(key); saveNav();
    }

    static void forgetOpen(string key)
    {
        if (!config.lastOpen.Contains(key)) return;
        config.lastOpen = config.lastOpen.Where(k => k != key).ToList(); saveNav();
    }

    public static void OpenExternal(string url)
    {
        try { Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true })?.Dispose(); } catch (Exception e) { log("open external", e.Message); }
    }

    // shell.openPath：成功返回 ''，失败返回错误文字
    static string openPath(string p)
    {
        try { Process.Start(new ProcessStartInfo { FileName = p, UseShellExecute = true })?.Dispose(); return ""; }
        catch (Exception e) { return e.Message; }
    }
}

