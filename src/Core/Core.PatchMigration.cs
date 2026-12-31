using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // ---------------------------------------------------------------- 旧扩展数据搬家
    static readonly HashSet<string> migrating = new();
    static readonly Dictionary<(Cdp, string), int> injectRetries = new();
    // 这次没读到旧扩展（例如环境是从 ADS / 比特客户端直接打开的、没带扩展）：先注入保护，数据下次由指挥舱启动时再搬
    static readonly HashSet<string> injectBeforeMigration = new();
    const string EXT_DISABLE_JS = @"(async () => {
  const all = await chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
  const ours = all.filter(e => /^(?:Beyond|出海指挥舱)\s*翻译补丁$/i.test(e.name));
  for (const e of ours) { try { await chrome.management.setEnabled(e.id, false); } catch {} }
  return ours.length;
})()";
    const string EXT_ENABLE_JS = @"(async () => {
  const dp = chrome.developerPrivate;
  try { const pc = await dp.getProfileConfiguration(); if (!pc.inDeveloperMode && !pc.isDeveloperModeControlledByPolicy) await dp.updateProfileConfiguration({ inDeveloperMode: true }); } catch {}
  const all = await dp.getExtensionsInfo({ includeDisabled: true, includeTerminated: true });
  const ours = all.filter(e => /^(?:Beyond|出海指挥舱)\s*翻译补丁$/i.test(e.name));
  for (const e of ours) { try { await chrome.management.setEnabled(e.id, true); } catch {} }
  return ours.length;
})()";

    // 在这个浏览器里后台开一个扩展管理页，跑一段脚本，再关掉
    static async Task<JsonNode> extensionsPage(Cdp c, string js)
    {
        string targetId = null;
        try
        {
            targetId = J.Str(J.Get(await c.Send("Target.createTarget", new { url = "chrome://extensions/", background = true }, 8000), "targetId"));
            string sid = J.Str(J.Get(await c.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            for (int i = 0; i < 12; i++)
            {
                await sleep(500);
                var ready = await c.Send("Runtime.evaluate", new { expression = "!!(globalThis.chrome && chrome.developerPrivate && chrome.management)", returnByValue = true }, 3000, sid);
                if (J.IsTrue(J.At(ready, "result", "value")))
                    return J.At(await c.Send("Runtime.evaluate", new { expression = js, awaitPromise = true, returnByValue = true }, 10000, sid), "result", "value");
            }
            return null;
        }
        finally { if (targetId != null) await Js.Catch(c.Send("Target.closeTarget", new { targetId }, 4000)); }
    }

    // 用扩展自己的页面读它的存储：扩展后台睡着了也能读（不依赖后台在不在）
    static async Task<(bool loaded, JsonObject items)> readExtensionStorage(Cdp c)
    {
        string targetId = null;
        try
        {
            targetId = J.Str(J.Get(await c.Send("Target.createTarget", new { url = "chrome-extension://" + EXT_ID + "/home.html", background = true }, 8000), "targetId"));
            string sid = J.Str(J.Get(await c.Send("Target.attachToTarget", new { targetId, flatten = true }, 5000), "sessionId"));
            for (int i = 0; i < 16; i++)
            {
                await sleep(500);
                JsonNode ready = null;
                try { ready = await c.Send("Runtime.evaluate", new { expression = "location.protocol==='chrome-extension:'&&!!(globalThis.chrome&&chrome.storage&&chrome.storage.local)", returnByValue = true }, 3000, sid); } catch { continue; }
                if (!J.IsTrue(J.At(ready, "result", "value"))) continue;
                var r = await c.Send("Runtime.evaluate", new { expression = "chrome.storage.local.get(null)", awaitPromise = true, returnByValue = true }, 30000, sid);
                return (true, J.At(r, "result", "value") as JsonObject);
            }
            return (false, null);   // 扩展页面打不开 = 扩展没装上 / 被停用
        }
        catch { return (false, null); }
        finally { if (targetId != null) await Js.Catch(c.Send("Target.closeTarget", new { targetId }, 4000)); }
    }

    static async Task migratePatchData(Cdp cdp, string key, string label)
    {
        if (!migrating.Add(key)) return;
        try
        {
            var st = PatchStore.For(key);
            if (st.Migrated) return;
            await sleep(1500);   // 浏览器刚启动：等扩展装好
            var (loaded, items) = await readExtensionStorage(cdp);
            if (!loaded)
            {
                // 新内核可能把扩展停用了：开发者模式 + 重新启用一次，再读
                log("patch migrate", label, "extension page not available, enabling once");
                await Js.Catch(extensionsPage(cdp, EXT_ENABLE_JS));
                await sleep(1500);
                (loaded, items) = await readExtensionStorage(cdp);
            }
            if (loaded && items == null)
            {
                // 扩展在，但这次没读出来：不标记“已搬完”。扩展照旧在保护这个环境，下次打开再搬
                log("patch migrate", label, "extension present but storage unreadable; will retry next launch");
                return;
            }
            if (!loaded && ++st.migrateTries < 3)
            {
                // 读不到旧扩展：先注入保护（中文拦截不能等），不标记“已搬完”，下次由指挥舱启动这个环境时再搬
                st.Touch(); st.Save();
                injectBeforeMigration.Add(key);
                log("patch migrate", label, "old extension not available, injecting now; will retry migration next launch (try " + st.migrateTries + ")");
                toast($"「{label}」暂时没读到旧版补丁里的设置，中文拦截照常工作。下次从指挥舱打开这个环境时会再搬一次。", "warn");
            }
            else
            {
                try { if (items != null) st.MergeLegacy(items, CRM_DATA_KEY); }
                catch (InvalidDataException)
                {
                    // 与扩展已加载但未能读取的分支一致，原扩展继续工作，不能停用或标记成已搬完。
                    log("patch migrate", label, "invalid customer data; original storage retained");
                    toast($"「{label}」客户资料格式异常，已停止迁移并保留原资料。请核对备份。", "warn");
                    return;
                }
                st.MarkMigrated(); st.Save();
                injectBeforeMigration.Remove(key);
                log("patch migrate", label, items != null ? "moved " + items.Count + " keys" : "no extension found (gave up after " + st.migrateTries + " tries)");
                if (!loaded) toast($"「{label}」旧版补丁里的设置读不出来，已改用新版。翻译设置如有缺失请重新填写。", "warn");
            }
            // 只在成功读取旧数据后停用对应补丁，重试期间保留原有保护。
            if (loaded && items != null) await Js.Catch(extensionsPage(cdp, EXT_DISABLE_JS));
            foreach (var sid in cdp.pages?.ToList() ?? new List<string>())
            {
                await injectPage(cdp, sid, label, false);
            }
        }
        finally { migrating.Remove(key); }
    }
}
