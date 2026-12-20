namespace BeyondShell;

internal static class Program
{
    [STAThread]
    static int Main(string[] args)
    {
        if(args is ["--after-update-exit",var parentId,var version] && int.TryParse(parentId,out int parent) && int.TryParse(version,out int build))
            return Core.AfterUpdateExit(parent,build);
        if (args is ["--extract-speech", var component])
            return SpeechArchive.Extract(Environment.CurrentDirectory, component);
        // 守护小进程（同一个 exe 带 --guard 启动）：只跑全局钩子、守着浏览器窗口，不开界面，见 Guard.cs
        if (args.Length > 0 && args[0] == "--guard") return Guard.Run(args);
        // Signal 账号面板（原 SignalPanel.ps1，见 src/SignalPanel/PanelHost.cs）：同一个 exe 带 --signal-panel，不开主界面
        if (args.Length > 0 && args[0] == "--signal-panel")
        {
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (_, e) => Log.Crash("signal panel", e.Exception);
            return SignalPanel.PanelHost.Run(args);
        }
        // Signal 网页桥（原 node.exe src/server.js，见 src/SignalBridge/BridgeHost.cs）：每个账号一个独立进程
        if (args.Length > 0 && args[0] == "--signal-bridge")
        {
            SignalBridge.BridgeLibraries.AttachChoices=Core.AttachSignalChoices;
            SignalBridge.BridgeTranslation.KeyTransport=AiKeys.ProxyFor;
            return SignalBridge.BridgeHost.Run(args);
        }

        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => Log.Crash("uncaught", e.Exception);
        // 后台线程上漏掉的异常会让整个程序退出：先把日志写进磁盘、把嵌着的浏览器窗口放回桌面，再退
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
        {
            if (e.IsTerminating) Core.OnFatal();
            Log.Crash("uncaught", e.ExceptionObject as Exception);
        };
        TaskScheduler.UnobservedTaskException += (_, e) => { Log.Crash("unhandled rejection", e.Exception?.GetBaseException()); e.SetObserved(); };
        // 照 main.js 的启动顺序：设备检查 → 单实例 → 读配置 → 开窗口 → 后台的事
        Core.Start(args);
        return 0;
    }
}
