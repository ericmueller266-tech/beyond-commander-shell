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

    // 浏览器只能参照普通窗口排序，不能跟随置顶的翻译框进入置顶层。
    static nint WorkspaceAnchor() => desktopPet?.WorkspaceAnchor(hostHwnd) ?? 0;
}
