using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace BeyondShell;

internal sealed partial class MainForm
{
    // 鼠标进到浏览器时，给界面发一个“鼠标挪到显示区中间”，把悬停提示清掉（照 sendInputEvent mouseMove）
    public void SendMouseMove(double cssX, double cssY)
    {
        try
        {
            nint web = Web?.Handle ?? 0; if (web == 0) return;
            nint target = 0;
            W.EnumChildWindows(web, (h, _) => { if (W.Cls(h) == "Chrome_RenderWidgetHostHWND") { target = h; return false; } return true; }, 0);
            if (target == 0) return;
            double k = ScaleFactor * ZoomFactor;
            var p = new W.POINT { x = (int)Math.Round(cssX * k), y = (int)Math.Round(cssY * k) };
            W.ClientToScreen(Handle, ref p); W.ScreenToClient(target, ref p);
            W.PostMessageW(target, 0x0200 /* WM_MOUSEMOVE */, 0, (nint)(((p.y & 0xffff) << 16) | (p.x & 0xffff)));
        }
        catch { }
    }
    // 把键盘焦点给界面网页（照 Electron 的 webContents.focus()：已经在网页里就什么都不做）。
    // R68 C#：WinForms 的 Focus() 会先把焦点挪到控件自己的窗口、再由 WebView2 交还给网页，网页里正在用的输入框会收到一次 blur + focus。
    // 点地址栏时：界面报“开始编辑” → 这里 Focus() → 地址栏 blur 再 focus → 界面又报“开始编辑” → …… 一秒来回几十次
    // （日志里 10 秒 nav / inputOwner 各几百次，界面跟着一直重画顶栏）。焦点已经在网页里就不再动它
    public void FocusWeb()
    {
        try
        {
            if (Web == null || Web.IsDisposed || !Web.IsHandleCreated) return;
            nint web = Web.Handle, f = W.ForegroundFocus();
            if (f != 0 && (f == web || W.IsChild(web, f))) return;
            Web.Focus();
        }
        catch { }
    }

    // webContents.send(ch, v)
    public void Send(string ch, object v)
    {
        if (IsDestroyed || Web?.CoreWebView2 == null) return;
        try
        {
            long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
            var msg = new JsonObject { ["ev"] = ch, ["v"] = J.Node(v) };
            string json = msg.ToJsonString(J.Opts);
            Web.CoreWebView2.PostWebMessageAsJson(json);
            Perf.Sent(ch, json.Length, Perf.Ms(t0));
        }
        catch (Exception e) { Log.Write("ui send", ch, e.Message); }
    }

    void Reply(long id, string documentId, object v)
    {
        if (IsDestroyed || Web?.CoreWebView2 == null) return;
        try { Web.CoreWebView2.PostWebMessageAsJson(new JsonObject { ["r"] = id, ["documentId"] = documentId, ["v"] = J.Node(v) }.ToJsonString(J.Opts)); }
        catch (Exception e) { Log.Write("ui reply", e.Message); }
    }

    async void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var capturedSource = messageSource;
        if(sender != messageSource || !TrustedUi.IsPage(e.Source,"index.html"))return;
        JsonNode m;
        try { m = JsonNode.Parse(e.WebMessageAsJson); } catch { return; }
        string c = J.Str(J.Get(m, "c"));
        if (c == "__uiReady" && !UiReady)
        {
            firstRender.TrySetResult(true);
            return;
        }
        var args = new A(J.Get(m, "a") as JsonArray);
        if (c == "__backdrop") { await CacheBackdrop(args.Str(0),args.N0(1)); return; }
        if (c == "__resizeTop") { ResizeTop(args); return; }
        if (c == "__drag") { StartDrag(args.S(0)); return; }
        if (c == "__key") { Core.OnHostKey(args[0]); return; }
        if (c == "__perf") { Perf.Page(args.N0(0)); return; }
        Perf.Called(c ?? "?");
        long id = (long)J.N0(m, "id");
        string documentId = J.S(m, "documentId");
        // 卡顿记录：界面发出请求到这里收到用了多久、处理用了多久
        double sent = J.Num(J.Get(m, "t"));
        double waited = double.IsFinite(sent) ? Math.Max(0, Js.Now - sent) : 0;
        long t0 = System.Diagnostics.Stopwatch.GetTimestamp();
        object result = null;
        try { result = await Core.HandleIpc(c, args); }
        catch (Exception ex) { Log.Write("ipc", c, ex.Message); }
        if (ReferenceEquals(capturedSource, messageSource)) Reply(id, documentId, result);
        Perf.Ipc(c ?? "?", waited, Perf.Ms(t0));
    }
}
