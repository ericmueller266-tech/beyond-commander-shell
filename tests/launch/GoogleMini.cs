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
                var minimize = mini.Controls.OfType<Button>().Single(b=>b.AccessibleName=="最小化谷歌翻译");
                nint Hit(int x, int y)
                {
                    var pt = mini.PointToScreen(new Point(x,y));
                    return W.SendMessageW(mini.Handle,0x0084,0,(ushort)pt.X | ((int)(ushort)pt.Y << 16));
                }
                Require(Hit(mini.Width/2,15)==W.HTCAPTION && Hit(close.Left+4,close.Top+4)!=W.HTCAPTION &&
                    Hit(minimize.Left+4,minimize.Top+4)!=W.HTCAPTION && Hit(30,100)!=W.HTCAPTION, "drag target");
                var position = mini.Location = new Point(host.Right+12,65);
                Require(!host.Bounds.IntersectsWith(mini.Bounds), "place outside the workspace");
                mini.Location = new Point(-mini.Width - 25, -mini.Height - 10);
                Require(Hit(mini.Width/2, 15) == W.HTCAPTION && Hit(close.Left+4, close.Top+4) != W.HTCAPTION,
                    "negative-screen title and close target");
                // 工作台放置停靠页时必须同步排在翻译页下，浏览器自行置前再验证维护路径。
                void CheckOrder(Form page)
                {
                    Require(Above(mini,page) && Above(mini,host), "browser covered the tool during activation");
                    Require(!mini.TopMost && !Pinned(mini), "tool entered global topmost band");
                    Require(!Pinned(host) && !Pinned(page), "browser inherited topmost");
                }
                position = mini.Location = new Point(host.Left + 10,host.Top + 10);
                foreach (var page in new[] { chat, second })
                {
                    page.StartPosition = FormStartPosition.Manual;
                    page.Bounds = host.Bounds;
                    page.Controls.Add(new TextBox());
                }
                second.Show();
                var selected = new Tab { id = 900, windowPid = (uint)Environment.ProcessId };
                tabs.Add(selected);
                activeId = selected.id;
                for(int i=0; i<12; ++i)
                {
                    var current = i%2==0 ? second : chat;
                    selected.hwnd=current.Handle;
                    selected.mode=i%2==0 ? "dock" : "child";
                    selected.lifted=i%2!=0;
                    Require(current.Bounds.IntersectsWith(mini.Bounds), "missing overlap");
                    host.Activate();
                    current.Activate();
                    Require(W.SetWindowPos(current.Handle, WorkspaceAnchor(), 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOOWNERZORDER), "raise browser");
                    CheckOrder(current);
                    Require(current.Controls[0].Focus(), "focus browser input");
                    var focus = W.GetForegroundWindow();
                    Require(W.SetWindowPos(current.Handle,0,0,0,0,0,W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOOWNERZORDER), "autonomous browser raise");
                    AlignGoogleWindow();
                    CheckOrder(current);
                    Application.DoEvents();
                    Require(focus == W.GetForegroundWindow(), "tool took foreground");
                    Require(W.GetFocus() == current.Controls[0].Handle, "tool took input");
                    CheckOrder(current);
                    Require(mini.Visible && googleWindow == mini && !host.OwnedForms.OfType<GoogleTranslateWindow>().Any(), "tool lifetime");
                    Require(mini.Location == position, "tool moved to " + mini.Location);
                    Require(W.GetWindow(mini.Handle, W.GW_OWNER) == 0 && W.IsWindowVisible(mini.Handle), "tool owner or visibility");
                }
                outside.Show();
                outside.Activate();
                for(int i=0;i<12;++i) AlignGoogleWindow();
                Require(Above(outside,mini) && !Pinned(mini), "translation covered a different foreground window");
                outside.Hide();
                host.Activate();
                AlignGoogleWindow();
                CheckOrder(chat);
                minimize.PerformClick();
                AlignGoogleWindow();
                Require(W.IsIconic(mini.Handle) && !W.IsIconic(host.Handle), "independent minimize");
                Require(ToggleGoogleTranslate(host) && googleWindow==mini && !W.IsIconic(mini.Handle), "restore existing window");
                mini.Location = position = new Point(host.Right+12,65);
                host.Hide();
                Require(mini.Visible && W.IsWindowVisible(mini.Handle), "translation usable while workspace hidden");
                host.Show();
                host.Activate();
                AlignGoogleWindow();
                Require(mini.Visible && mini.Location==position, "tray restore");
                CheckOrder(chat);
                mini.Suspend(true);
                Require(!mini.Visible, "lock");
                mini.Suspend(false);
                Require(mini.Visible && googleWindow == mini, "unlock preserves window");
                CheckOrder(chat);
                Require(!ToggleGoogleTranslate(host) && googleWindow == null && mini.IsDisposed, "toggle close");
                Require(ToggleGoogleTranslate(host), "reopen");
                Require(!Pinned(googleWindow) && googleWindow.Owner==null, "reopen globally pinned");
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
                Require(ToggleGoogleTranslate(host), "open before browser cleanup");
                var whileClosing = googleWindow;
                bool wasQuitting = quitting;
                try
                {
                    beginWindowShutdown();
                    Require(quitting && !host.IsDisposed && whileClosing.IsDisposed && googleWindow==null,
                        "translation still open while waiting for browser cleanup");
                    Require(!ToggleGoogleTranslate(host) && googleWindow==null, "late request after shutdown");
                }
                finally { quitting = wasQuitting; }
                Require(ToggleGoogleTranslate(host), "open for shutdown");
                var onExit = googleWindow;
                host.Close();
                Require(onExit.IsDisposed && googleWindow==null, "workspace exit left a window behind");
                Console.WriteLine("PASS Google mini independent taskbar window, maximized external window, 12 browser activations, focus, tray, lock and shutdown");
                return;
            }
            Require(!mini.TopMost && mini.Owner==null && mini.ShowInTaskbar && mini.FormBorderStyle==FormBorderStyle.None,
                "ordinary independent window before showing");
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
                    host.WindowState = FormWindowState.Minimized;
                    Require(mini.Visible && view.Visible && !W.IsIconic(mini.Handle) &&
                        await first.CoreWebView2.ExecuteScriptAsync("document.querySelector('textarea').value='independent'")=="\"independent\"",
                        "input while workspace minimized");
                    host.WindowState = FormWindowState.Normal;
                    Require(loads==1 && await first.CoreWebView2.ExecuteScriptAsync("document.querySelector('textarea').value")=="\"independent\"",
                        "restore replaced translation text");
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
                    var env = view.CoreWebView2.Environment;
                    mini.Close();
                    Require(view.IsDisposed, "browser disposal");
                    await CheckWorkspaceReplies(env);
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
            tabs.RemoveAll(t=>t.id==900);
            activeId=null;
            hostHwnd = 0;
        }
    }
}
