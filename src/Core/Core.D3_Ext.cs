using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 指挥舱顶栏的「扩展」按钮（像 Chrome 的拼图）：列出装了的扩展，点了弹出扩展自己的弹窗。
// 弹窗要在扩展自己的环境里调 chrome.action.openPopup：扩展后台在跑就直接在后台里调；后台睡着了就在后台标签里临时打开它的弹窗页来调，调完关掉。
// 弹不出来（扩展不支持、浏览器不让）就显示原生顶栏，让客户在原生的拼图里点。
internal static partial class Core
{
    const string EXT_MANIFEST_JS = "(()=>{const m=chrome.runtime.getManifest(),a=m.action||m.browser_action;const t=s=>{const k=/^__MSG_(.+)__$/.exec(s||'');return k?(chrome.i18n.getMessage(k[1])||''):(s||'')};return a?{name:t(m.short_name)||t(m.name),popup:(a.default_popup||'').replace(/^\\//,'')}:null})()";
    const string EXT_OPEN_JS = "(async()=>{const w=await chrome.windows.getLastFocused({windowTypes:['normal']}).catch(()=>null)||(await chrome.windows.getAll({windowTypes:['normal']}))[0];if(!w)throw Error('no window');await chrome.windows.update(w.id,{focused:true}).catch(()=>{});await chrome.action.openPopup({windowId:w.id});return 'ok'})()";

    static bool ownExtension(string name) => Regex.IsMatch(name ?? "", "出海指挥舱|Beyond (Translator|Commander)", RegexOptions.IgnoreCase);

    static async Task<Dictionary<string, string>> extWorkers(Cdp conn)
    {
        var map = new Dictionary<string, string>();
        foreach (var x in J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")))
        {
            string type = J.S(x, "type");
            if (type != "service_worker" && type != "background_page") continue;
            var m = Regex.Match(J.S(x, "url"), "^chrome-extension://([a-p]{32})/");
            if (m.Success) map[m.Groups[1].Value] = J.S(x, "targetId");
        }
        return map;
    }

    static async Task<List<ExtensionManifests.Item>> navExtensions(Tab t, Cdp conn)
    {
        var all = new Dictionary<string, ExtensionManifests.Item>();
        if (t.type == "chrome" && !string.IsNullOrEmpty(t.dir))
            foreach (var e in await Task.Run(() => ExtensionManifests.Read(Path.Combine(t.dir, "Default")))) all[e.id] = e;
        foreach (var (id, target) in await extWorkers(conn))
        {
            if (all.TryGetValue(id, out var known)) { known.off = false; continue; }   // 后台在跑，肯定是开着的
            try
            {
                var r = await navCall(conn, target, "Runtime.evaluate", new { expression = EXT_MANIFEST_JS, returnByValue = true }, 3000);
                var v = J.Get(J.Get(r, "result"), "value");
                if (v is JsonObject && J.S(v, "name") != "") all[id] = new ExtensionManifests.Item { id = id, name = J.S(v, "name"), popup = J.S(v, "popup") };
            }
            catch { }
        }
        return all.Values.OrderBy(e => e.off).ThenBy(e => e.name, StringComparer.CurrentCultureIgnoreCase).ToList();   // 指挥舱自己的翻译扩展也列出来（原生顶栏里看得到，这里也该有）
    }

    static async Task<bool> extEvalOpen(Cdp conn, string target)
    {
        var r = await navCall(conn, target, "Runtime.evaluate", new { expression = EXT_OPEN_JS, awaitPromise = true, userGesture = true, returnByValue = true }, 5000);
        return J.Str(J.Get(J.Get(r, "result"), "value")) == "ok";
    }

    static async Task<object> navExtensionOpen(Tab t, Cdp conn, string id, string popup)
    {
        if (!Regex.IsMatch(id ?? "", "^[a-p]{32}$")) return new { ok = false };
        try
        {
            if ((await extWorkers(conn)).TryGetValue(id, out var worker) && await extEvalOpen(conn, worker)) { log("extension popup", "worker"); return new { ok = true }; }
        }
        catch (Exception e) { log("extension popup worker", e.Message); }
        if (!string.IsNullOrEmpty(popup) && !popup.Contains(".."))
        {
            string temp = null;
            try
            {
                temp = J.Str(J.Get(await conn.Send("Target.createTarget", new { url = $"chrome-extension://{id}/{popup}", background = true }, 6000), "targetId"));
                for (int i = 0; i < 20 && temp != null; i++)
                {
                    await Task.Delay(100);
                    try { if (await extEvalOpen(conn, temp)) { log("extension popup", "page"); return new { ok = true }; } break; }
                    catch (Exception e) when (i < 19 && Regex.IsMatch(e.Message ?? "", "context|chrome\\.|undefined|session", RegexOptions.IgnoreCase)) { }
                }
            }
            catch (Exception e) { log("extension popup page", e.Message); }
            finally { if (temp != null) await Js.Catch(conn.Send("Target.closeTarget", new { targetId = temp }, 3000)); }
        }
        // 弹不出来：显示原生顶栏，在原生的拼图里点
        if (!t.nativeBar) { unclip(t); t.nativeBar = true; t.topHAt = 0; layout(); push(); navSoon(300); }
        return new { ok = false, native = true };
    }
}
