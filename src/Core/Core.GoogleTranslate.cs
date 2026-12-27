namespace BeyondShell;

internal static partial class Core
{
    static GoogleTranslateWindow googleWindow;

    static bool ToggleGoogleTranslate(Form owner)
    {
        if (googleWindow is { IsDisposed:false })
        {
            googleWindow.Close();
            return false;
        }
        var window = new GoogleTranslateWindow(owner);
        googleWindow = window;
        window.FormClosed += (_, _) => {
            if (googleWindow != window) return;
            googleWindow = null;
            PublishGoogleState();
        };
        try
        {
            window.Show();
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

    // 只在同一组从属窗口内查找，遇到工作台就停止，避免在轮询中遍历整个桌面。
    static bool IsAboveInWorkspace(nint upper, nint lower)
    {
        for (int i = 0; i < 32 && upper != 0 && upper != hostHwnd; i++)
        {
            upper = W.GetWindow(upper, W.GW_HWNDNEXT);
            if (upper == lower) return true;
        }
        return false;
    }

    // 停靠浏览器与桌宠、小窗都是工作台的同级从属窗口。页面放在两个工具下方。
    static nint WorkspaceAnchor()
    {
        nint pet = desktopPet?.WorkspaceAnchor(hostHwnd) ?? 0;
        if (googleWindow is not { Visible:true, IsHandleCreated:true } window ||
            W.GetWindow(window.Handle, GW_OWNER) != hostHwnd || !W.IsWindowVisible(window.Handle)) return pet;
        return pet != 0 && IsAboveInWorkspace(window.Handle, pet) ? pet : window.Handle;
    }

    // 原生停靠页被点击后 Windows 会把它提升到同级工具窗上面。仅修复这个顺序，
    // 不激活小窗，不越过当前前台的其他应用。
    static void KeepGoogleAbove(Tab tab)
    {
        if (googleWindow is not { Visible:true, IsHandleCreated:true } window ||
            (tab.mode != "dock" && !tab.lifted) || !tab.OwnsWindow || hostGesture ||
            W.GetForegroundWindow() != tab.hwnd || W.GetWindow(tab.hwnd, GW_OWNER) != hostHwnd) return;
        if (!IsAboveInWorkspace(tab.hwnd, window.Handle)) return;
        nint anchor = WorkspaceAnchor();
        if (anchor != 0 && W.GetForegroundWindow() == tab.hwnd)
            W.SetWindowPos(tab.hwnd, anchor, 0, 0, 0, 0, W.SWP.NOMOVE | W.SWP.NOSIZE | W.SWP.NOOWNERZORDER | W.SWP.NOACTIVATE | W.SWP.ASYNC);
    }
}
