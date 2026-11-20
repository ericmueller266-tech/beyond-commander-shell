namespace BeyondShell;

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => Log.Crash("uncaught", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Crash("uncaught", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) => { Log.Crash("unhandled rejection", e.Exception?.GetBaseException()); e.SetObserved(); };
        // 照 main.js 的启动顺序：设备检查 → 单实例 → 读配置 → 开窗口 → 后台的事
        Core.Start(args);
    }
}
