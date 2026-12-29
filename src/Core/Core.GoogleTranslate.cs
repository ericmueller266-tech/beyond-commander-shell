namespace BeyondShell;

internal static partial class Core
{
    static GoogleTranslateWindow googleWindow;

    static bool ToggleGoogleTranslate(Form owner)
    {
        if (quitting) return false;
        if (googleWindow is { IsDisposed:false })
        {
            if (googleWindow.WindowState == FormWindowState.Minimized)
            {
                googleWindow.WindowState = FormWindowState.Normal;
                AlignGoogleWindow();
                return true;
            }
            googleWindow.Close();
            return false;
        }
        var window = new GoogleTranslateWindow(owner);
        googleWindow = window;
        owner.Activated += OnWorkspaceActivated;
        window.Disposed += (_, _) => owner.Activated -= OnWorkspaceActivated;
        window.FormClosed += (_, _) => {
            if (googleWindow != window) return;
            googleWindow = null;
            PublishGoogleState();
        };
        try
        {
            window.Show();
            AlignGoogleWindow();
            PublishGoogleState();
            return true;
        }
        catch
        {
            googleWindow = null;
            window.Dispose();
            throw;
        }
    }

    // 所有侧栏只共享开关状态，不交换页面网址、待译文本或翻译结果。
    static void PublishGoogleState()
    {
        if (quitting) return;
        foreach (var page in patchPages.Concat(sdLinks.Values).Distinct().ToArray())
            PaintGoogleButton(page);
    }

    static void PaintGoogleButton(PatchPage page)
    {
        if (!page.chat || page.ctx <= 0 || page.green || page.cdp.Closed) return;
        string open = googleWindow == null ? "false" : "true";
        string expression = "document.documentElement?.toggleAttribute('data-bt-google-open'," + open +
            ");document.querySelector('#bt-rail [data-bt-action=googleTranslate]')?.setAttribute('aria-pressed','" + open + "')";
        Js.Fire(Js.Catch(patchEval(page, expression, 2500)));
    }

    static void OnWorkspaceActivated(object sender, EventArgs e) => AlignGoogleWindow();

    // 仅处理工作台和当前受管的顶层浏览器。外部窗口在前台时绝不重新排列。
    static nint AlignGoogleWindow()
    {
        if (googleWindow is not { IsDisposed:false, IsHandleCreated:true, Visible:true } mini ||
            quitting || hostHwnd == 0 || W.IsIconic(hostHwnd) || !W.IsWindowVisible(hostHwnd) ||
            W.IsIconic(mini.Handle) || (W.ExStyle(mini.Handle) & W.WS_EX_TOPMOST) != 0) return 0;
        var fg = W.GetForegroundWindow();
        var tab = activeTab();
        var page = tab != null && tab.OwnsWindow && W.GetWindow(tab.hwnd,W.GW_OWNER) == hostHwnd &&
            W.IsWindowVisible(tab.hwnd) && !W.IsIconic(tab.hwnd) ? tab.hwnd : 0;
        if (!WindowIntent.InFront(hostHwnd,page,fg)) return 0;
        var target = page != 0 ? page : hostHwnd;
        var tool = mini.Handle;
        // 从目标向上找，避免窗口已经在正确位置时反复改层级。
        var previous = W.GetWindow(target,W.GW_HWNDPREV);
        var above = previous;
        for (int i = 0; above != 0 && i < 512; ++i)
        {
            if (above == tool) return tool;
            above = W.GetWindow(above,W.GW_HWNDPREV);
        }
        // 紧贴目标插入。相邻窗口若在置顶组，用 HWND_TOP 保持在普通组。
        if (previous != 0 && (W.ExStyle(previous) & W.WS_EX_TOPMOST) != 0) previous = 0;
        if (W.GetForegroundWindow() != fg || (page != 0 && !tab.OwnsWindow)) return 0;
        return W.SetWindowPos(tool,previous,0,0,0,0,
            W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOACTIVATE | W.SWP.NOOWNERZORDER) ? tool : 0;
    }

    static nint WorkspaceAnchor()
    {
        var tool = AlignGoogleWindow();
        var pet = desktopPet?.WorkspaceAnchor(hostHwnd) ?? 0;
        if (tool == 0 || pet == 0) return tool != 0 ? tool : pet;
        // 两个工具同时显示时，浏览器插在位置较低的那个之后。
        nint above = W.GetWindow(tool,W.GW_HWNDPREV);
        for (int i = 0; above != 0 && i < 512; ++i)
        {
            if (above == pet) return tool;
            above = W.GetWindow(above,W.GW_HWNDPREV);
        }
        return pet;
    }
}
