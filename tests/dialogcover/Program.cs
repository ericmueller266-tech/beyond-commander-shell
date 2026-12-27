// 指挥舱窗口 = Form；界面层 = 铺满的 Panel（代替 WebView2）；“浏览器” = 另一个进程的窗口，像指挥舱那样嵌成子窗口。
// 1) 弹窗打开：界面层排到最上面，浏览器藏起来
// 2) 浏览器自己显示出来、把自己排到最上面（Chrome 启动时 Show() 就是这样）：监视器当场把界面层排回去、把浏览器藏回去
// 3) 浏览器正忙（2 秒不处理消息）时自己冒出来：界面层照样马上排回最上面（不用等它），藏起来的请求不重复狂发
// 4) 停靠方式的窗口（归属指挥舱的独立窗口）自己冒出来：一样藏回去
// 结果写到 dialogcover-result.txt（WinExe 没有控制台），失败时退出码 1
using System.Diagnostics;
using System.Runtime.InteropServices;
namespace BeyondShell;

internal static class Log { public static void Write(params object[] a) { } }

internal static class Program
{
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern nint SetLong(nint h, int i, nint v);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern nint GetLong(nint h, int i);
    const long WS_CHILD = 0x40000000, WS_POPUP = 0x80000000, WS_CAPTION = 0xC00000, WS_THICKFRAME = 0x40000;
    static readonly List<string> lines = new();
    static int fails;
    static void Check(bool ok, string what) { lines.Add((ok ? "PASS " : "FAIL ") + what); if (!ok) fails++; }
    static long Now => Environment.TickCount64;

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        if (args.Length > 0 && args[0] == "--browser") return Browser();
        string result = Path.Combine(AppContext.BaseDirectory, "dialogcover-result.txt");
        try { Host(); } catch (Exception e) { lines.Add("FAIL crashed: " + e); fails++; }
        File.WriteAllLines(result, lines);
        return fails == 0 ? 0 : 1;
    }

    // ---- 假浏览器：两个窗口（嵌入用、停靠用），按指令自己显示 / 排到最上面 / 卡住
    static int Browser()
    {
        var a = new Form { Text = "browser", ShowInTaskbar = false, StartPosition = FormStartPosition.Manual, Location = new Point(-32000, -32000), Size = new Size(400, 300), BackColor = Color.Lime };
        var b = new Form { Text = "dock", ShowInTaskbar = false, StartPosition = FormStartPosition.Manual, Location = new Point(-32000, -32000), Size = new Size(300, 200), BackColor = Color.Blue };
        a.Load += (_, _) =>
        {
            b.Show();
            Console.Out.WriteLine(a.Handle.ToInt64() + " " + b.Handle.ToInt64()); Console.Out.Flush();
            new Thread(() =>
            {
                string cmd;
                while ((cmd = Console.In.ReadLine()) != null)
                {
                    var c = cmd;
                    a.BeginInvoke(() =>
                    {
                        nint h = c.EndsWith("dock") ? b.Handle : a.Handle;
                        W.ShowWindow(h, W.SW.SHOWNORMAL);
                        W.SetWindowPos(h, 0, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOACTIVATE);
                        if (c.StartsWith("busy")) Thread.Sleep(2000);
                    });
                    if (c == "quit") { a.BeginInvoke(() => Application.Exit()); return; }
                }
            }) { IsBackground = true }.Start();
        };
        Application.Run(a);
        return 0;
    }

    static void Pump(int ms, Func<bool> until = null)
    {
        long end = Now + ms;
        while (Now < end) { Application.DoEvents(); if (until != null && until()) return; Thread.Sleep(2); }
    }

    static void Host()
    {
        var form = new Form { Text = "commander", StartPosition = FormStartPosition.Manual, Location = new Point(50, 50), Size = new Size(900, 650) };
        var ui = new Panel { Dock = DockStyle.Fill, BackColor = Color.Red };
        form.Controls.Add(ui);
        form.Show(); Pump(300);
        nint host = form.Handle, uiH = ui.Handle;

        var psi = new ProcessStartInfo(Environment.ProcessPath, "--browser") { UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true };
        using var proc = Process.Start(psi);
        var parts = proc.StandardOutput.ReadLine().Split(' ');
        nint browser = (nint)long.Parse(parts[0]), dock = (nint)long.Parse(parts[1]);
        void Send(string c) { proc.StandardInput.WriteLine(c); proc.StandardInput.Flush(); }
        try
        {
            // 像指挥舱那样嵌进来：藏起来、改成子窗口、挂到指挥舱下、摆进显示区、排最上面、显示
            W.ShowWindow(browser, 0);
            SetLong(browser, -16, (nint)((GetLong(browser, -16) & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME)) | WS_CHILD));
            W.SetParent(browser, host);
            W.SetWindowPos(browser, 0, 20, 20, 400, 300, W.SWP.NOACTIVATE | W.SWP.FRAMECHANGED);
            W.ShowWindow(browser, W.SW.SHOWNA);
            W.ShowWindow(dock, 0); SetLong(dock, -8, host);   // 停靠：归属指挥舱的独立窗口
            W.SetWindowPos(dock, 0, 500, 200, 300, 200, W.SWP.NOACTIVATE | W.SWP.NOZORDER);
            Pump(300);
            Check(W.GetParent(browser) == host && W.IsWindowVisible(browser) && W.GetWindow(host, W.GW_CHILD) == browser, "嵌进来以后浏览器在最上面、显示着");

            // 1) 弹窗打开
            long hideAt = 0;
            DialogCover.HideShown(browser, ref hideAt, Now);
            Check(DialogCover.RaiseUi(host, uiH) && DialogCover.UiOnTop(host, uiH), "弹窗打开：界面层排到最上面");
            Pump(1000, () => !W.IsWindowVisible(browser));
            Check(!W.IsWindowVisible(browser), "弹窗打开：浏览器藏起来了");
            Check(!DialogCover.RaiseUi(host, uiH), "界面层已经在最上面时不重复排");

            int posts = 0; long dockAt = 0; hideAt = 0;
            using var watcher = new ShowWatcher(h =>
            {
                DialogCover.RaiseUi(host, uiH);
                if (DialogCover.HideShown(browser, ref hideAt, Now)) posts++;
                DialogCover.HideShown(dock, ref dockAt, Now);
            }, h => h == host || h == browser || h == dock);
            Check(watcher.Start(), "监视器装上了");

            // 2) 浏览器自己显示出来、排到最上面
            Send("show");
            long t0 = Now; bool sawShown = false;
            Pump(3000, () => { if (W.IsWindowVisible(browser)) sawShown = true; return (sawShown || posts > 0) && !W.IsWindowVisible(browser) && DialogCover.UiOnTop(host, uiH); });
            long ms = Now - t0;
            Check(sawShown || posts > 0, "浏览器确实自己显示过（监视器看到了）");
            Check(!W.IsWindowVisible(browser) && DialogCover.UiOnTop(host, uiH), $"浏览器自己冒出来：{ms} 毫秒内藏回去，界面层在最上面");
            Check(ms < 1000, "反应够快（1 秒内）");

            // 3) 浏览器正忙时自己冒出来
            posts = 0; hideAt = 0;
            Send("busy");
            Pump(600);   // 它在这 2 秒里不处理任何消息
            Check(DialogCover.UiOnTop(host, uiH), "浏览器正忙：界面层照样在最上面（不用等它）");
            Check(posts <= 3, $"浏览器正忙：藏起来的请求不狂发（发了 {posts} 次）");
            Pump(3000, () => !W.IsWindowVisible(browser));
            Check(!W.IsWindowVisible(browser), "浏览器忙完：藏回去了");

            // 4) 停靠的窗口自己冒出来
            dockAt = 0;
            Send("show dock");
            bool dockSeen = false;
            Pump(3000, () => { if (W.IsWindowVisible(dock)) dockSeen = true; return (dockSeen || dockAt != 0) && !W.IsWindowVisible(dock); });
            Check(dockSeen || dockAt != 0, "已观测到停靠窗口重新显示或收到隐藏请求");
            Check(!W.IsWindowVisible(dock), "停靠的窗口自己冒出来：藏回去了");

            watcher.Stop();
            Check(!watcher.Running, "弹窗关了：监视器停了");
        }
        finally
        {
            try { Send("quit"); } catch { }
            if (!proc.WaitForExit(3000)) try { proc.Kill(); } catch { }
            form.Close();
        }
    }
}
