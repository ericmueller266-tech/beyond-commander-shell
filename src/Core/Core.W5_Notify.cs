using System.Text.Json.Nodes;

namespace BeyondShell;

// 指挥舱里的浏览器窗口有新通知：不让 Chrome 弹它自己的 Windows 通知，改由指挥舱在右下角弹（DesktopNotice），
// 写明是哪个网站、哪个窗口；点一下切到那个窗口，再让网页执行它自己的“点通知”（打开对应聊天）。
// 网页那边的接管见 tools/assets/patch-js/bt-notify-main.js。
internal static partial class Core
{
    static string siteOf(string url)
    {
        if (!Uri.TryCreate(url ?? "", UriKind.Absolute, out var u)) return "";
        string h = u.Host.ToLowerInvariant();
        if (h == "web.whatsapp.com") return "WhatsApp";
        if (h.EndsWith("messenger.com") || h.EndsWith("facebook.com")) return "Messenger";
        if (h.EndsWith("instagram.com")) return "Instagram";
        if (h == "voice.google.com") return "Google Voice";
        if (h.EndsWith("textnow.com")) return "TextNow";
        if (h.EndsWith("snapchat.com")) return "Snapchat";
        if (h.EndsWith("pof.com")) return "POF";
        if (h == "127.0.0.1") return "Signal";
        return h;
    }

    static string noticeText(JsonNode d, string key, int max)
    {
        string s = J.Str(J.Get(d, key)) ?? "";
        s = new string(s.Where(c => !char.IsControl(c) || c == '\n').ToArray()).Replace('\n', ' ').Trim();
        return s.Length > max ? s[..max] + "…" : s;
    }

    static void pageNotice(PatchPage page, JsonNode d)
    {
        string key = envKeyFor(page.cdp);
        var t = key == null ? null : tabs.FirstOrDefault(x => x.key == key);
        if (t == null || config.mutedBrowsers.Contains(key)) return;   // 这个窗口关了通知
        // 正看着这个窗口：不弹（网页里已经能看到新消息）
        if (activeTab() == t && !away()) { nint fg = W.GetForegroundWindow(); if (fg == hostHwnd || fg == t.hwnd) return; }
        string title = noticeText(d, "title", 120), body = noticeText(d, "body", 300), tag = noticeText(d, "tag", 120);
        if (title == "" && body == "") return;
        int noticeId = (int)Math.Clamp(J.N0(d, "id"), 0, int.MaxValue), tabId = t.id;
        var item = new DesktopNotice.Item
        {
            Source = string.Join(" · ", new[] { siteOf(page.origin), dispName(key, t.name) }.Where(x => !string.IsNullOrEmpty(x)).Distinct()),
            Title = title == "" ? body : title,
            Body = title == "" ? "" : body,
            Group = key + "\n" + (tag == "" ? Guid.NewGuid().ToString("N") : tag),
            OnClick = () => openFromNotice(tabId, page, noticeId),
        };
        void show() { try { DesktopNotice.Show(item); } catch (Exception e) { log("notice show", e.Message); } }
        if (mainWin != null && !mainWin.IsDestroyed && mainWin.InvokeRequired) mainWin.BeginInvoke((Action)show); else show();
    }

    static async void openFromNotice(int tabId, PatchPage page, int noticeId)
    {
        try
        {
            workspaceTray?.Restore();
            var t = tabs.FirstOrDefault(x => x.id == tabId);
            if (t == null) { toast("这个窗口已经关了。", "warn"); return; }
            select(t.id, true, sendSelection);
            if (noticeId > 0 && patchPages.Contains(page))
                await page.cdp.Send("Runtime.evaluate", new { expression = "document.dispatchEvent(new CustomEvent('bt-page-notify-click',{detail:'" + noticeId + "'}))" }, 5000, page.sid);
        }
        catch (Exception e) { log("notice click", e.Message); }
    }
}
