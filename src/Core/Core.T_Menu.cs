using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

// main.js 第 5348~5402 行：右键菜单，单独的小窗口。
// 以前菜单画在界面里，被嵌进来的浏览器挡住，只好在菜单开着时把浏览器藏起来（看起来就是“载入中”）。
// 现在菜单是一个归属指挥舱的小窗口，永远浮在浏览器上面，浏览器不用动。界面 ui/menu.html、menu.js 原样沿用。
internal static partial class Core
{
    static MenuWindow menuWin; static TaskCompletionSource<object> menuDone; static (int x, int y)? menuAt; static JsTimer menuWatch; static Action menuSend;
    static long menuRequest;

    // 菜单窗口反复复用。上一轮的异步测量或选择可能在失焦、锁屏或再次右击后才送达。
    static bool currentMenuReply(JsonNode message) => menuDone != null && menuAt != null &&
        J.N0(message, "request") == menuRequest;

    static void finishMenu(object v)
    {
        // 先把“这次菜单的结果”拿走再藏窗口：藏起正在用的窗口时，WinForms 当场就发“失去焦点”（Deactivate），
        // 那边又调一次 finishMenu(null)。以前结果还没拿走，就被那一次抢先填成“没选”——点哪一项都像没点（Electron 的 blur 是之后才到的）
        var r = menuDone; menuDone = null; menuAt = null;
        downloadMenu = null;
        clearTimeout(downloadRefresh);
        downloadRefresh = null;
        clearTimeout(menuWatch);
        if (menuSend != null && menuWin != null && !menuWin.IsDisposed) menuWin.OffLoaded(menuSend);
        menuSend = null;
        if (menuWin != null && !menuWin.IsDisposed && menuWin.Visible) {
            // 菜单主动收起时归还焦点。用户已经切到其他应用时不抢前台。
            handoffForegroundToHost(menuWin.Handle);
            menuWin.Hide();
        }
        r?.TrySetResult(v);
    }

    // R16：小窗口没在规定时间里报上大小（卡住 / 崩了）：这次用界面里的菜单，小窗口扔掉，下次重建
    static void menuFallback(string why)
    {
        log("menu window fallback", why);
        var w = menuWin; menuWin = null;
        finishMenu(new JsonObject { ["fallback"] = true });
        try { if (w != null && !w.IsDisposed) w.Dispose(); } catch { }
    }

    static void BindMenuDismiss(MenuWindow w)
    {
        // Deactivate 在前台切换尚未结束时触发，此时隐藏菜单会让系统另选下层窗口。
        w.Deactivate+=(_,_)=>{
            var current=menuDone;
            if(current==null||w.IsDisposed||!w.IsHandleCreated)return;
            w.BeginInvoke((Action)(()=>{
                if(menuWin==w && menuDone==current && W.GetForegroundWindow()!=w.Handle)finishMenu(null);
            }));
        };
    }

    static MenuWindow ensureMenuWin()
    {
        if (menuWin != null && !menuWin.IsDisposed) return menuWin;
        var w = new MenuWindow(mainWin);
        menuWin = w;
        BindMenuDismiss(w);
        w.FormClosed += (_, _) => { if (menuWin == w) { menuWin = null; finishMenu(null); } };
        w.Gone += why => { if (menuWin == w) menuFallback("gone " + why); };
        w.Message += m => handleMenuReply(w, m);
        Js.Fire(Init());
        async Task Init()
        {
            try { await w.InitAsync(mainWin.Env); }
            catch (Exception e) { if (menuWin == w) menuFallback("init " + e.Message); }
        }
        return w;
    }

    static void handleMenuReply(MenuWindow window, JsonNode message)
    {
        if (window != menuWin || !currentMenuReply(message)) return;
        if (downloadMenu != null && !CanShowDownloads(downloadMenu)) { finishMenu(null); return; }
        string k = J.S(message, "k");
        if (k == "size") {
            menuSize(message);
            if (downloadMenu != null && window.Visible) downloadMenu.newDownload = false;
        }
        else if (k == "pick") finishMenu(J.Str(J.Get(message, "id")));
    }

    // menu:size —— 小窗口量好了菜单的大小：摆到点的位置（放不下就往左翻 / 往上挪），只露出菜单本身
    static void menuSize(JsonNode sz)
    {
        if (menuWin == null || menuWin.IsDisposed || menuAt == null || sz == null) return;
        double dpr = J.N0(sz, "dpr"); if (dpr <= 0) dpr = 1;
        double cw = Math.Max(60, Math.Min(600, Math.Round(J.N0(sz, "w")))), ch = Math.Max(30, Math.Min(1200, Math.Round(J.N0(sz, "h"))));
        if (downloadMenu != null) ch = Math.Min(460, ch);
        int w = R(cw * dpr), hgt = R(ch * dpr);
        var at = menuAt.Value;
        var wa = Screen.FromPoint(new Point(at.x, at.y)).WorkingArea; double PAD = 10 * dpr;      // 菜单在小窗口里左上留了 10 的阴影边
        hgt = Math.Min(hgt, wa.Height); w = Math.Min(w, wa.Width);
        double x = at.x - PAD + 2 * dpr, y = at.y - PAD + 2 * dpr;
        if (downloadMenu != null || x + w > wa.Right) x = Math.Max(wa.X, at.x - w + PAD);
        if (y + hgt > wa.Bottom) y = Math.Max(wa.Y, wa.Bottom - hgt);       // 下面放不下：往上挪
        x = Math.Clamp(x, wa.Left, wa.Right - w); y = Math.Clamp(y, wa.Top, wa.Bottom - hgt);
        W.SetWindowPos(menuWin.Handle, 0 /* HWND_TOP */, R(x), R(y), w, hgt, W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER);
        // 不能透明：四周留给阴影的地方裁掉，只留圆角的菜单
        if (J.Get(sz, "r") is JsonArray r && r.Count == 4)
        {
            int rl = R(J.Num(r[0]) * dpr), rt = R(J.Num(r[1]) * dpr), rw = R(J.Num(r[2]) * dpr), rh = R(J.Num(r[3]) * dpr), rad = R(J.N0(sz, "rad") * dpr);
            rh = hgt - rt - R(18 * dpr);
            if (rw > 0 && rh > 0)
            {
                nint rgn = MenuWindow.CreateRoundRectRgn(rl, rt, rl + rw + 1, rt + rh + 1, rad * 2, rad * 2);
                if (W.SetWindowRgn(menuWin.Handle, rgn, true) == 0) W.DeleteObject(rgn);
            }
        }
        clearTimeout(menuWatch);
        if (!menuWin.Visible) { menuWin.Show(); menuWin.Activate(); menuWin.FocusPage(); }
    }

    static void registerIpcMenu()
    {
        h("popupMenu", a =>
        {
            if (mainWin == null || mainWin.IsDestroyed) { finishMenu(null); return Task.FromResult<object>(null); }
            var p = new W.POINT(); W.ClientToScreen(mainWin.Handle, ref p);
            double k = mainWin.ScaleFactor * mainWin.ZoomFactor;      // 界面里的坐标（CSS 像素）→ 屏幕像素
            return showMenuAt(a[0], R(p.x + a.N0(1) * k), R(p.y + a.N0(2) * k), a.Str(3));
        });
    }

    // 在屏幕上的某一点弹出指挥舱的菜单（界面里的右键菜单、桌宠的右键菜单共用这一套样式），返回点中的那一项的 id（没选是 null）
    static Task<object> showMenuAt(JsonNode itemList, int screenX, int screenY, string theme, Cdp downloads = null)
    {
        {
            finishMenu(null);
            if (mainWin == null || mainWin.IsDestroyed) return Task.FromResult<object>(null);
            var w = ensureMenuWin();
            menuAt = (screenX, screenY);
            var done = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);   // 回复界面排到之后做，不在藏窗口的半路上
            menuDone = done;
            downloadMenu = downloads;
            long request = ++menuRequest;
            var items = itemList?.DeepClone();
            w.BackColor = theme == "dark" ? Color.FromArgb(2, 5, 13) : Color.FromArgb(232, 238, 247);
            void watch(int ms) { clearTimeout(menuWatch); menuWatch = setTimeout(() => { if (menuDone == done && menuWin == w) menuFallback($"no answer in {ms}ms"); }, ms); }
            Action send = null;
            send = () =>
            {
                if (menuSend == send) menuSend = null;
                if (w.IsDisposed || menuDone != done) return;
                if (downloads != null) {
                    if (!CanShowDownloads(downloads)) { finishMenu(null); return; }
                    PostDownloads(downloads, false);
                } else w.Post(new JsonObject { ["k"] = "menu", ["request"] = request, ["v"] = new JsonObject { ["items"] = items, ["theme"] = theme } });
                watch(1500);
            };
            if (w.Loading) { menuSend = send; w.OnceLoaded(send); watch(6000); } else send();
            return done.Task;
        }
    }
}

// 菜单小窗口：归属指挥舱、不进任务栏；里面是原来的 ui/menu.html（menuApi 由这里注入）
internal sealed class MenuWindow : Form
{
    [DllImport("gdi32.dll")] public static extern nint CreateRoundRectRgn(int l, int t, int r, int b, int w, int h);

    public readonly WebView2 Web;
    public bool Loading = true;
    public event Action<JsonNode> Message;
    public event Action<string> Gone;
    readonly List<Action> onLoaded = new();

    const string SHIM = """
        (() => {
          if (window !== window.top || location.origin !== 'https://beyond.ui' || location.pathname !== '/menu.html') return;
          const ls = [];
          let request = null;
          const post = m => { try { chrome.webview.postMessage({ ...m, request }); } catch {} };
          window.menuApi = {
            on: fn => { ls.push(fn); },
            size: (w, h) => {
              let r = null, rad = 0;
              const m = document.querySelector('#root > .cm');
              if (m) { const b = m.getBoundingClientRect(); r = [b.left, b.top, b.width, b.height]; rad = parseFloat(getComputedStyle(m).borderTopLeftRadius) || 0; }
              post({ k: 'size', w, h, r, rad, dpr: window.devicePixelRatio || 1 });
            },
            pick: id => post({ k: 'pick', id: id == null ? null : String(id) }),
          };
          chrome.webview.addEventListener('message', e => {
            const v = e.data;
            if (!v || v.k !== 'menu') return;
            request = v.request;
            for (const f of ls) { try { f(v.v); } catch {} }
          });
        })();
        """;

    public MenuWindow(MainForm owner)
    {
        FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
        MinimizeBox = false; MaximizeBox = false; ControlBox = false; Text = "";
        BackColor = owner.BackColor; Size = new Size(280, 320); Location = new Point(-32000, -32000);
        Owner = owner;
        Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(Web);
    }

    protected override CreateParams CreateParams { get { var cp = base.CreateParams; cp.ExStyle |= (int)W.WS_EX_TOOLWINDOW; return cp; } }

    public void OnceLoaded(Action a) => onLoaded.Add(a);
    public void OffLoaded(Action a) => onLoaded.Remove(a);

    public async Task InitAsync(CoreWebView2Environment env)
    {
        _ = Handle; _ = Web.Handle;                     // 藏着也先把窗口建好，WebView2 才能初始化
        await Web.EnsureCoreWebView2Async(env);
        var core = Web.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.IsZoomControlEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.SetVirtualHostNameToFolderMapping("beyond.ui", Paths.UI_DIR, CoreWebView2HostResourceAccessKind.Deny);
        await core.AddScriptToExecuteOnDocumentCreatedAsync(SHIM);
        core.WebMessageReceived += (_, e) => {
            if(!TrustedUi.IsPage(e.Source,"menu.html"))return;
            JsonNode m; try { m = JsonNode.Parse(e.WebMessageAsJson); } catch { return; }
            Message?.Invoke(m);
        };
        core.NavigationStarting += (_, e) => { if (!TrustedUi.IsPage(e.Uri,"menu.html")) e.Cancel = true; else Loading = true; };
        core.NavigationCompleted += (_, e) =>
        {
            Loading = false;
            foreach (var a in onLoaded.ToList()) { onLoaded.Remove(a); try { a(); } catch (Exception ex) { Log.Crash("uncaught", ex); } }
        };
        core.NewWindowRequested += (_, e) => e.Handled = true;
        // 只认真的没了（照 render-process-gone）；一时没反应不算，卡住的菜单由 1.5 秒的看门狗换成界面里的菜单
        core.ProcessFailed += (_, e) => { if (e.ProcessFailedKind is CoreWebView2ProcessFailedKind.RenderProcessExited or CoreWebView2ProcessFailedKind.BrowserProcessExited) Gone?.Invoke(e.ProcessFailedKind.ToString()); };
        core.Navigate("https://beyond.ui/menu.html");
    }

    public void Post(JsonObject msg)
    {
        try { Web?.CoreWebView2?.PostWebMessageAsJson(msg.ToJsonString(J.Opts)); } catch (Exception e) { Log.Write("menu send", e.Message); }
    }

    public void FocusPage() { try { Web.Focus(); } catch { } }

    // 按 Esc 等由页面处理；窗口本身不响应关闭按钮
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        base.OnFormClosing(e);
    }
}
