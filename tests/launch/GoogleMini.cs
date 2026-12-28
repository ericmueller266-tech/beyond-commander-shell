using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
    static void CheckGoogleMini(bool windows, bool offscreen = false)
    {
        static void Require(bool result, string reason)
        {
            if (!result) throw new Exception("Google mini: " + reason);
        }
        Require(GoogleTranslateWindow.Allowed(GoogleTranslateWindow.StartUrl, false), "official origin");
        foreach (string url in new[]{"http://translate.google.com/", "https://translate.google.com.example.org/", "https://translate.google.com:8080/", "https://accounts.google.com/", "file:///tmp/a"})
            Require(!GoogleTranslateWindow.Allowed(url, true), "unexpected navigation");
        using var host = new Form { StartPosition = FormStartPosition.Manual, Bounds = new Rectangle(10,10,565,520) };
        using var chat = new Form { Owner = host };
        using var second = new Form { Owner = host };
        try
        {
            // 创建真实的工作台句柄供初始定位，翻译页由独立顶层窗口承载。
            if (offscreen)
            {
                host.ShowInTaskbar = false;
                host.Location = new Point(-16000,-16000);
            }
            if (offscreen) W.ShowWindow(host.Handle,W.SW.SHOWNA);
            else host.Show();
            hostHwnd = host.Handle;
            if (windows)
            {
                chat.Show();
                Require(ToggleGoogleTranslate(host), "open");
            }
            using var mini = windows ? googleWindow : new GoogleTranslateWindow(host);
            if (offscreen) mini.Location = host.Location;
            // Intercept before the first navigation, including favicon loads. No Google requests in CI.
            WebView2 view = null;
            int loads = 0;
            string failure = null;
            string phase = "waiting for WebView2";
            int response = 200;
            int completions = 0;
            mini.ControlAdded += (_, e) => {
                if (e.Control is not WebView2 web) return;
                view = web;
                phase = "initializing";
                web.CoreWebView2InitializationCompleted += (_, init) => {
                    if (!init.IsSuccess) { failure = "WebView2 initialization " + init.InitializationException; return; }
                    var core = web.CoreWebView2;
                    phase = "initialized";
                    core.NavigationStarting += (_, _) => phase = "navigating";
                    core.NavigationCompleted += (_, result) => {
                        phase = $"navigation {result.HttpStatusCode}/{result.WebErrorStatus}";
                        Console.WriteLine(phase);
                        completions++;
                        if (response == 200 && !result.IsSuccess) failure = "navigation " + result.WebErrorStatus;
                    };
                    core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                    core.WebResourceRequested += (_, req) => {
                        var body = "<header id=gb>Toolbar</header><section role=main><textarea>sample</textarea><output>result</output></section>";
                        int code = 200;
                        if (req.ResourceContext == CoreWebView2WebResourceContext.Document)
                        {
                            if (GoogleTranslateWindow.Allowed(req.Request.Uri, false))
                            {
                                loads++;
                                code = response;
                            }
                            else if (response != 302 || req.Request.Uri != "https://accounts.google.com/")
                                failure = "unexpected document request " + req.Request.Uri;
                            Console.WriteLine($"Fixture document {req.Request.Uri} response={code}");
                        }
                        string headers = code == 302 ? "Location: https://accounts.google.com/" : "Content-Type: text/html";
                        req.Response = core.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(body)),
                            code, code == 302 ? "Found" : code == 503 ? "Service Unavailable" : "OK", headers);
                    };
                };
            };
            if (windows)
            {
                static bool Pinned(Form form) => (W.ExStyle(form.Handle) & W.WS_EX_TOPMOST) != 0;
                static bool Above(Form higher, Form lower)
                {
                    nint above = lower.Handle;
                    for (int n = 0; n < 512 && above != 0 && above != higher.Handle; n++)
                        above = W.GetWindow(above, W.GW_HWNDPREV);
                    return above == higher.Handle;
                }
                using var outside = new Form { WindowState = FormWindowState.Maximized };
                outside.Show();
                outside.Activate();
                bool covered = Above(mini, outside);
                host.WindowState = FormWindowState.Minimized;
                bool available = mini.Visible && W.IsWindowVisible(mini.Handle) && !W.IsIconic(mini.Handle);
                Console.WriteLine($"::notice title=Window::Google externalCovered={covered} minimizedUsable={available} topmost={Pinned(mini)} owned={mini.Owner!=null} taskbar={mini.ShowInTaskbar}");
                Require(outside.WindowState==FormWindowState.Maximized && !covered, "external maximized window must cover translation");
                Require(available && !Pinned(mini) && mini.Owner==null && mini.ShowInTaskbar &&
                    W.GetWindow(mini.Handle,W.GW_OWNER)==0, "independent taskbar window");
                host.WindowState = FormWindowState.Normal;
                outside.Hide();
                var close = mini.Controls.OfType<Button>().Single(b=>b.AccessibleName=="关闭谷歌翻译");
                nint Hit(int x, int y)
                {
                    var pt = mini.PointToScreen(new Point(x,y));
                    return W.SendMessageW(mini.Handle,0x0084,0,(ushort)pt.X | ((int)(ushort)pt.Y << 16));
                }
                Require(Hit(mini.Width/2,15)==W.HTCAPTION && Hit(close.Left+4,close.Top+4)!=W.HTCAPTION && Hit(30,100)!=W.HTCAPTION, "drag target");
                var position = mini.Location = new Point(host.Right+12,65);
                Require(!host.Bounds.IntersectsWith(mini.Bounds), "place outside the workspace");
                mini.Location = new Point(-mini.Width - 25, -mini.Height - 10);
                Require(Hit(mini.Width/2, 15) == W.HTCAPTION && Hit(close.Left+4, close.Top+4) != W.HTCAPTION,
                    "negative-screen title and close target");
                // 停靠页和从子窗口提升的浏览器都是工作台的从属弹窗。模拟点击时同步置前，
                // 必须在下一次消息泵或工作台轮询之前就保持层级。
                void CheckOrder(Form page)
                {
                    nint above = page.Handle;
                    for (int n = 0; n < 512 && above != 0 && above != mini.Handle; n++)
                        above = W.GetWindow(above, W.GW_HWNDPREV);
                    Require(above == mini.Handle, "browser covered the tool during activation");
                    Require(mini.TopMost && Pinned(mini), "tool lost native topmost style");
                    Require(!Pinned(host) && !Pinned(page) && WorkspaceAnchor() != mini.Handle, "browser inherited topmost");
                }
                position = mini.Location = new Point(host.Left + 10,host.Top + 10);
                foreach (var page in new[] { chat, second })
                {
                    page.StartPosition = FormStartPosition.Manual;
                    page.Bounds = host.Bounds;
                    page.Controls.Add(new TextBox());
                }
                second.Show();
                for(int i=0; i<12; ++i)
                {
                    var current = i%2==0 ? second : chat;
                    Require(current.Bounds.IntersectsWith(mini.Bounds), "missing overlap");
                    host.Activate();
                    current.Activate();
                    Require(W.SetWindowPos(current.Handle, 0, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOOWNERZORDER), "raise browser");
                    CheckOrder(current);
                    Require(current.Controls[0].Focus(), "focus browser input");
                    var focus = W.GetForegroundWindow();
                    Application.DoEvents();
                    Require(focus == W.GetForegroundWindow(), "tool took foreground");
                    Require(W.GetFocus() == current.Controls[0].Handle, "tool took input");
                    CheckOrder(current);
                    Require(mini.Visible && googleWindow == mini && host.OwnedForms.OfType<GoogleTranslateWindow>().Count()==1, "tool lifetime");
                    Require(mini.Location == position, "tool moved to " + mini.Location);
                    Require(W.GetWindow(mini.Handle, W.GW_OWNER) == host.Handle && W.IsWindowVisible(mini.Handle), "tool owner or visibility");
                }
                mini.Location = position = new Point(host.Right+12,65);
                host.Hide();
                Require(!mini.Visible, "tray");
                host.Show();
                Require(mini.Visible && mini.Location==position, "tray restore");
                CheckOrder(chat);
                mini.Suspend(true);
                Require(!mini.Visible, "lock");
                mini.Suspend(false);
                Require(mini.Visible && googleWindow == mini, "unlock preserves window");
                CheckOrder(second);
                Require(!ToggleGoogleTranslate(host) && googleWindow == null && mini.IsDisposed, "toggle close");
                Require(ToggleGoogleTranslate(host), "reopen");
                Require(Pinned(googleWindow), "reopen lost pin");
                googleWindow.Controls.OfType<Button>().Single(b=>b.AccessibleName=="关闭谷歌翻译").PerformClick();
                Require(googleWindow == null, "title bar close");
                using var process = System.Diagnostics.Process.GetCurrentProcess();
                for (int i = 1; i <= 50; i++)
                {
                    Require(ToggleGoogleTranslate(host), "rapid open");
                    var opened = googleWindow;
                    Require(!ToggleGoogleTranslate(host) && opened.IsDisposed && googleWindow == null &&
                        !host.OwnedForms.OfType<GoogleTranslateWindow>().Any(), "rapid close");
                    if (i is 1 or 25 or 50)
                    {
                        process.Refresh();
                        Console.WriteLine($"Toggle {i} handles={process.HandleCount} workingSet={process.WorkingSet64}");
                    }
                }
                Console.WriteLine("PASS Google mini title hit test, external placement, 12 synchronous browser activations, topmost, input, tray, lock and both close paths");
                return;
            }
            Require(mini.TopMost, "modeless tool must be pinned before showing");
            // 使用与主程序一致的消息循环，让初始化、网址拦截和页面脚本回调在 STA 线程依次完成。
            Js.Init();
            Exception error = null;
            Js.Post(async () => {
                try
                {
                    mini.Show();
                    var ready = Environment.TickCount64 + 15000;
                    while (failure == null && !mini.Controls.OfType<Button>().Any(b => b.AccessibleName==null && b.Enabled) &&
                           !(view != null && loads > 0 && mini.Controls[0] == view))
                    {
                        if (Environment.TickCount64 >= ready)
                            throw new TimeoutException($"Google mini {phase}, loads={loads}, visible={host.Visible}/{mini.Visible}/{view?.Visible}");
                        await Task.Delay(10);
                    }
                    Require(failure == null && loads == 1 && mini.Controls[0] == view && mini.Visible && view.Visible, failure ?? "initial render " + loads);
                    var settings = view.CoreWebView2.Settings;
                    Require(!settings.AreHostObjectsAllowed && !settings.IsWebMessageEnabled, "no host bridge");
                    var check = view.CoreWebView2.ExecuteScriptAsync("!document.querySelector('header').offsetHeight && !!document.querySelector('textarea').offsetHeight && !!document.querySelector('output').offsetHeight");
                    Require(await check.WaitAsync(TimeSpan.FromSeconds(15)) == "true", "compact page");
                    var retry = mini.Controls.OfType<Button>().Single(b => b.AccessibleName == null);
                    async Task WaitForNavigation(int previous)
                    {
                        var deadline = Environment.TickCount64 + 15000;
                        while (failure == null && completions == previous)
                        {
                            if (Environment.TickCount64 >= deadline) throw new TimeoutException($"Google mini {phase}, loads={loads}");
                            await Task.Delay(10);
                        }
                        Require(failure == null, failure);
                    }
                    var first = view;
                    var before = completions;
                    response = 302;
                    first.CoreWebView2.Navigate(GoogleTranslateWindow.StartUrl + "&blocked=1");
                    await WaitForNavigation(before);
                    Require(!retry.Enabled && mini.Controls[0] == first && !first.IsDisposed &&
                        GoogleTranslateWindow.Allowed(first.CoreWebView2.Source, false), "keep rendered page after canceled navigation");
                    response = 503;
                    before = completions;
                    first.CoreWebView2.Navigate(GoogleTranslateWindow.StartUrl + "&offline=1");
                    await WaitForNavigation(before);
                    Require(retry.Enabled && mini.Controls[0] == retry, "HTTP failure must allow retry: " + phase);

                    // A blocked initial redirect has no previous document to leave on screen.
                    response = 302;
                    before = completions;
                    retry.PerformClick();
                    await WaitForNavigation(before);
                    Require(first.IsDisposed && retry.Enabled && mini.Controls[0] == retry, "blocked redirect must allow retry: " + phase);
                    var blocked = view;
                    response = 200;
                    before = completions;
                    retry.PerformClick();
                    await WaitForNavigation(before);
                    var recovery = Environment.TickCount64 + 15000;
                    while (mini.Controls[0] != view)
                    {
                        if (Environment.TickCount64 >= recovery) throw new TimeoutException("Google mini retry " + phase);
                        await Task.Delay(10);
                    }
                    Require(blocked.IsDisposed && loads == 5 && !retry.Enabled && view.Visible, "replacement browser");
                    mini.Close();
                    Require(view.IsDisposed, "browser disposal");
                }
                catch (Exception ex) { error = ex; }
                finally { Application.ExitThread(); }
            });
            Application.Run();
            if (error != null) throw new Exception("Google mini render", error);
            Console.WriteLine("PASS Google mini WebView2 isolation, compact layout, service failure, blocked redirect, retry and disposal");
        }
        finally
        {
            googleWindow?.Close();
            hostHwnd = 0;
        }
    }
}
