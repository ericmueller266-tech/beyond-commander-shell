namespace BeyondShell;

// 路径：照 main.js 的 ROOT / __dirname。
// ROOT = 程序所在文件夹（config.json、chrome_profiles、Signal-web、LocalHY、backups 都在这里）。
// APP_DIR = 界面和补丁所在的文件夹：优先用 Electron 版留下的 resources\app（放进同一个文件夹就能直接沿用），没有就用 app\。
internal static class Paths
{
    public static readonly string ROOT;
    public static readonly string APP_DIR;
    public static string PATCH_DIR => Path.Combine(APP_DIR, "patch");
    public static string UI_DIR => Path.Combine(APP_DIR, "ui");
    public static string CONFIG_PATH => Path.Combine(ROOT, "config.json");
    public static string DEFAULT_PROFILES => Path.Combine(ROOT, "chrome_profiles");
    public static string LOG_PATH => Path.Combine(ROOT, "commander.log");
    public static readonly string PID_FILE;
    public const string HOME_URL = "chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc/home.html";
    public const string DATA_URL = "chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc/beyond-shell-v2/data.html";   // 翻译器的“资料与备份”页
    public static readonly string EXE;

    static Paths()
    {
        EXE = Environment.ProcessPath ?? Path.Combine(AppContext.BaseDirectory, "BeyondShell.exe");
        ROOT = Path.GetDirectoryName(EXE) ?? AppContext.BaseDirectory.TrimEnd('\\');
        string a = Path.Combine(ROOT, "resources", "app"), b = Path.Combine(ROOT, "app");
        APP_DIR = Directory.Exists(Path.Combine(a, "ui")) ? a : Directory.Exists(Path.Combine(b, "ui")) ? b : a;
        string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        if (string.IsNullOrEmpty(local)) local = Path.GetTempPath();
        PID_FILE = Path.Combine(local, "BeyondTranslator", "workbench.pid");
    }

    // 用户数据（WebView2 自己的缓存）：放在本机 AppData 下，程序目录不可写也能用
    public static string WebViewData
    {
        get
        {
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(local)) local = Path.GetTempPath();
            return Path.Combine(local, "BeyondCommander", "WebView2");
        }
    }

    public static bool Exists(string p) { try { return File.Exists(p) || Directory.Exists(p); } catch { return false; } }

    public static readonly System.Text.RegularExpressions.Regex NON_ASCII = new(@"[^\x20-\x7e]");
}
