using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

internal sealed partial class MainForm
{
    // ---- 界面
    // displayArgs：显示方式对应的启动参数（Core.displayArgs()：兼容模式不用显卡 / 默认不走直接合成）
    public async Task InitWebAsync(string displayArgs)
    {
        // 右键菜单小窗口藏着时也不降速（照 Electron 的 backgroundThrottling:false），下次打开马上就能出来
        string args = "--disable-features=msWebOOUI,msPdfOOUI --disable-pinch --disable-background-timer-throttling --disable-renderer-backgrounding";
        if (!string.IsNullOrEmpty(displayArgs)) args += " " + displayArgs;
        var opts = new CoreWebView2EnvironmentOptions(args);
        Directory.CreateDirectory(Paths.WebViewData);
        Env ??= await CoreWebView2Environment.CreateAsync(null, Paths.WebViewData, opts).WaitAsync(TimeSpan.FromSeconds(30));
        await Web.EnsureCoreWebView2Async(Env).WaitAsync(TimeSpan.FromSeconds(30));
        var core = Web.CoreWebView2;
        try{core.Profile.DefaultDownloadFolderPath=Core.DownloadFolder();}catch{Log.Write("UI downloads unavailable");}
        var s = core.Settings;
        bool dev = File.Exists(Path.Combine(Paths.ROOT, "devtools.on"));
        s.AreDefaultContextMenusEnabled = dev;
        s.AreDevToolsEnabled = dev;
        s.AreBrowserAcceleratorKeysEnabled = dev;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.IsPinchZoomEnabled = false;
        s.IsSwipeNavigationEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsBuiltInErrorPageEnabled = true;
        s.AreHostObjectsAllowed = false;
        core.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Deny);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(Bridge.Shim).WaitAsync(TimeSpan.FromSeconds(15));
        messageSource = core;
        firstRender = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var rendered = firstRender;
        var navigation = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        core.WebMessageReceived += OnWebMessage;
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            string url = e.Uri ?? "";
            if (url.StartsWith("http:", StringComparison.OrdinalIgnoreCase) || url.StartsWith("https:", StringComparison.OrdinalIgnoreCase)) Core.OpenExternal(url);
        };
        core.NavigationStarting += (_, e) =>
        {
            if (!TrustedUi.IsPage(e.Uri,"index.html")) { e.Cancel = true; Log.Write("ui navigation blocked"); }
        };
        core.NavigationCompleted += (_, e) =>
        {
            if (core != messageSource) return;
            if (!e.IsSuccess || e.HttpStatusCode >= 400)
            {
                navigation.TrySetException(new IOException($"指挥舱首页加载失败，HTTP {e.HttpStatusCode}，{e.WebErrorStatus}"));
                return;
            }
            navigation.TrySetResult(true);
        };
        core.ProcessFailed += (_, e) => {
            if (core != messageSource) return;
            EndTopResize();
            if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)
                rendered.TrySetException(new IOException("首页进程已退出"));
            Core.OnUiProcessFailed(e.ProcessFailedKind.ToString(), e.ExitCode);
        };
        core.Navigate("https://beyond.ui/index.html");
        await navigation.Task.WaitAsync(TimeSpan.FromSeconds(20));
        await rendered.Task.WaitAsync(TimeSpan.FromSeconds(20));
        UiReady = true;
        Core.OnUiLoaded();
    }

    // 界面的浏览器进程整个没了：控件不能再用，换一个新的
    public async Task RecreateWebAsync(string displayArgs)
    {
        messageSource = null;
        Env = null;
        try { Controls.Remove(Web); Web.Dispose(); } catch { }
        UiReady = false;
        Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(Web);
        Web.SendToBack();
        await InitWebAsync(displayArgs);
    }

    public void Reload() { try { Web?.CoreWebView2?.Reload(); } catch (Exception e) { Log.Write("ui reload", e.Message); } }

    public async Task<string> ExecJs(string script)
    {
        try { return Web?.CoreWebView2 == null ? null : await Web.CoreWebView2.ExecuteScriptAsync(script); }
        catch { return null; }
    }
}
