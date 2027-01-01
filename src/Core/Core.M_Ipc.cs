using System.Diagnostics;
using System.Text.Json.Nodes;

namespace BeyondShell;

// Workspace commands available to the built-in UI.
internal static partial class Core
{
    static readonly HashSet<string> LOCK_OK = new() { "state", "hostRect", "overlay", "themePainted", "win", "quit", "unlock", "lockNow" };

    internal static JsonObject LockedSnapshot() => new()
    {
        ["locked"] = true, ["lock"] = J.Node(appLock?.Info()), ["theme"] = config?.theme,
        ["workspaces"] = new JsonArray(), ["external"] = new JsonArray(), ["groups"] = new JsonArray(),
        ["sidebarOrder"] = new JsonArray(), ["adsAll"] = new JsonArray(), ["bitAll"] = new JsonArray(),
        ["autoLaunch"] = new JsonArray(), ["mutedBrowsers"] = new JsonArray(),
        ["engines"] = new JsonObject { ["signalHealth"] = new JsonObject(), ["hy"] = new JsonObject() },
        ["bgModes"] = new JsonObject(), ["bgLevels"] = new JsonObject()
    };
    static void h(string name, Func<A, object> fn) => Bridge.H(name, fn);

    // 界面每一次 bt.xxx(...) 走到这里（照 h() 的包装：锁着的时候只认几件事，出错记日志 + 弹提示，返回 null）
    public static async Task<object> HandleIpc(string name, A args)
    {
        if (appLock?.Locked == true)
        {
            if (!LOCK_OK.Contains(name)) return null;
            if (name == "state" && !args.IsTrue(0)) return LockedSnapshot();
        }
        try { return await Bridge.Invoke(name, args); }
        catch (Exception e) { log(name, e.ToString()); toast(Friendly.Why(e), "warn"); return null; }
    }

    static void setNote(string key, string note)
    {
        if (!isWsKey(key)) return;
        if (!string.IsNullOrEmpty(note)) config.notes[key] = Js.Slice(note, 0, 80); else config.notes.Remove(key);
        saveConfig(); push();
    }

    static bool sameRect(HostRectIn a, HostRectIn b) => a != null && a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h && a.radius == b.radius;
    static bool layoutSettled()
    {
        if (themeSyncBusy || overlay || away()) return false;
        var t = activeTab();
        if (tabs.Any(x => x != t && W.IsWindowVisible(x.hwnd))) return false;
        return t == null || (!t.pendingReveal && !t.parked && !t.deferred && W.IsWindowVisible(t.hwnd));
    }


    static void setOrdinaryChrome(string key, bool on)
    {
        var before = config.ordinaryChrome;
        config.ordinaryChrome = before.Where(k => k != key).ToList();
        if (on) config.ordinaryChrome.Add(key);
        try { saveConfig(); } catch { config.ordinaryChrome = before; throw; }
        push();
    }

    // 两个网址都是这里选的：界面不能传网址、程序、分身路径进来
    static void openOrdinaryPage(Tab t, string url)
    {
        if (!t.ordinary || !W.IsWindow(t.hwnd) || win32.pid(t.hwnd) != t.windowPid || t.child == null || t.child.HasExited) throw new Exception("窗口已关闭，请重新打开分身。");
        var psi = new ProcessStartInfo { FileName = t.launchRecord.executable, UseShellExecute = false, CreateNoWindow = true };
        psi.ArgumentList.Add($"--user-data-dir={t.launchRecord.dir}"); psi.ArgumentList.Add(url);
        using var _ = Process.Start(psi);
    }

    static string SaveGreenMode(JsonObject o, Action persist)
    {
        // 新页面按内存里的模式决定是否安装发送保护。失败的设置也不能随下次保存生效。
        var extra = config.extra;
        bool hadGlobal = extra.TryGetPropertyValue("greenMode", out var global);
        bool hadOverrides = extra.TryGetPropertyValue("greenOverrides", out var overrides);
        try
        {
            string msg = null;
            if (J.Has(o, "global"))
            {
                bool on = J.IsTrue(J.Get(o, "global"));
                config.extra["greenMode"] = on;
                // 总开关管所有窗口：以前右键单独设置过的（包括设成“关”的）一并清掉，全部跟总开关；之后还想例外，再右键单独设
                config.extra["greenOverrides"] = new JsonObject();
                msg = on ? "已开启绿色模式，网页不再提供翻译和发送保护。" : "已关闭绿色模式，请等待网页发送保护就绪。";
            }
            if (J.IsStr(J.Get(o, "key")))
            {
                string key = J.Str(J.Get(o, "key"));
                if (!isWsKey(key)) throw new Exception("设置无效。");
                var ov = J.Get(config.extra, "greenOverrides")?.DeepClone() as JsonObject ?? new JsonObject();
                var v = J.Get(o, "value");
                if (J.IsTrue(v) || J.IsFalse(v)) ov[key] = J.IsTrue(v); else ov.Remove(key);
                config.extra["greenOverrides"] = ov;
                msg = greenFor(key) ? "这个窗口已开启绿色模式，网页发送保护已关闭。" : "这个窗口已恢复补丁，请等待发送保护就绪。";
            }
            // 从外部接回的绿色分身没有私有管道，不能靠刷新恢复发送保护。
            string scope = J.Has(o, "global") ? null : J.S(o, "key");
            if (pending.Concat(tabs).Any(t => t.type == "chrome" && !t.ordinary && t.pipe == null && t.child == null &&
                (scope == null || scope == t.key) && !greenFor(t.key)))
                throw new InvalidOperationException("请先保存草稿，关闭从外部接回的绿色 Chrome 分身，再关闭绿色模式并重新打开分身。");
            persist();
            return msg;
        }
        catch
        {
            if (hadGlobal) extra["greenMode"] = global; else extra.Remove("greenMode");
            if (hadOverrides) extra["greenOverrides"] = overrides; else extra.Remove("greenOverrides");
            throw;
        }
    }

    static void registerIpc1()
    {
        h("state", a => { if (a.IsTrue(0)) { push(); return null; } return snapshot(); });
        h("refresh", a => refreshEngines());
        // 点“添加窗口”时顺手再查一次：指挥舱开着的时候新装了 AdsPower / 比特浏览器，不用重启
        h("detectInstalled", a => DetectInstalledIpc());
        async Task<object> DetectInstalledIpc()
        {
            var adsT = engines.ads ? Task.FromResult(true) : Js.Catch(findAds(), false);
            var bitT = engines.bit ? Task.FromResult(true) : Js.Catch(bit.find(), false);
            bool adsOk = await adsT, bitOk = await bitT;
            bool newlyAds = !engines.ads && adsOk, newlyBit = !engines.bit && bitOk;
            engines.ads = adsOk; engines.bit = bitOk;
            if (newlyAds) await loadAdsList();
            if (newlyBit) await loadBitList();
            await detectInstalled();
            push();
            return new { ads = engines.ads || engines.adsInstalled, bit = engines.bit || engines.bitInstalled };
        }
        h("hostRect", a =>
        {
            var r = a[0];
            if (r == null) return null;
            var rr = new HostRectIn { x = J.Num(J.Get(r, "x")), y = J.Num(J.Get(r, "y")), w = J.Num(J.Get(r, "w")), h = J.Num(J.Get(r, "h")), epoch = (long)J.N0(r, "epoch") };
            var aid = J.Get(r, "activeId");
            var radius = J.N0(r, "radius");
            rr.radius = double.IsFinite(radius) ? Math.Clamp(radius,0,16) : 0;
            int? rActive = aid == null ? null : (int?)J.Num(aid);
            if (!J.IsNum(J.Get(r, "epoch")) || J.Num(J.Get(r, "epoch")) != hostLayoutEpoch || rActive != activeId || !new[] { rr.x, rr.y, rr.w, rr.h }.All(double.IsFinite) || !J.IsNum(J.Get(r, "x")) || !J.IsNum(J.Get(r, "y")) || !J.IsNum(J.Get(r, "w")) || !J.IsNum(J.Get(r, "h")) || rr.w <= 0 || rr.h <= 0) return null;
            // 位置没变、窗口也都在该在的状态时，不再重新摆一遍窗口
            if (!awaitingHostRect && sameRect(hostRect, rr) && layoutSettled()) return null;
            bool switched = awaitingHostRect;
            hostRect = rr; awaitingHostRect = false; layout();
            if (switched) navSoon(0);
            return null;
        });
        h("hyInstall", a => { Js.Fire(hyInstall()); return hyState(); });
        h("hyInstallRuntime", a => { Js.Fire(hyInstallRuntime()); return hyState(); });   // R61：不等下载完，进度通过状态推送
        h("hyCancel", a => hyCancel());
        h("hyUpgrade", a => { Js.Fire(hyUpgrade()); return hyState(); });
        h("hyRemove", a => hyRemove());
        h("inputOwner", a =>
        {
            string action = a.S(0); var t = activeTab();
            if (t == null || !a.IsNum(1) || t.id != a.N(1) || !a.IsNum(2) || hostLayoutEpoch != a.N(2)) return false;
            if (action == "endEdit") { t.shellEditing = false; return true; }
            if (action is "shell" or "edit")
            {
                long received = Now;
                long when = a.IsInt(3) ? Math.Min((long)a.N(3), received) : received;
                if (when < (t.pagePointer?.at ?? 0)) return false;
                t.shellIntentAt = Math.Max(when, t.shellIntentAt);
                t.shellEditing = action == "edit"; t.pagePointer = null; clearTimeout(t.inputWakeTimer); return true;
            }
            if (action == "toolbar")
            {
                if (t.addressEditing || t.shellEditing || overlay || away() || t.mode != "child") return false;
                var intent = t.pagePointer ?? new PagePointer { epoch = selectionEpoch, target = t.navActive, focus = 0 };
                t.pagePointer = intent;
                return returnPageFocus(t, intent, true);
            }
            return action == "page" && returnPageFocus(t, t.pagePointer);
        });
        h("repairChatInput", a =>
        {
            var t = activeTab();
            if (t?.type == "signal" && a.IsNum(0) && t.id == a.N(0) && !overlay && !t.parked && W.IsWindowVisible(t.hwnd))
            { activate(t); var target = W.ForegroundFocus(); if (focusInsideBrowser(t, target)) queueInputModeWake(t, target, false, true); return true; }
            if (t == null || !a.IsNum(0) || t.id != a.N(0) || t.mode != "child" || overlay || themeSyncBusy ||
                t.parked || t.deferred || W.GetForegroundWindow() != hostHwnd ||
                !W.IsWindowVisible(t.hwnd) || W.GetParent(t.hwnd) != hostHwnd)
            { toast("请先回到这个聊天窗口，再恢复输入法。", "warn"); return false; }
            if (!focusInsideBrowser(t, W.ForegroundFocus()))
            {
                if (!responsive(t.hwnd, 40)) { toast("浏览器正在忙，请稍后再试。", "warn"); return false; }
                W.SetFocus(t.hwnd);  // 只在这个窗口菜单里明确点了才做
            }
            nint focus = W.ForegroundFocus();
            if (!focusInsideBrowser(t, focus)) { toast("未能连接网页输入框，请点回聊天输入框。", "warn"); return false; }
            queueInputModeWake(t, focus, false, true); return true;
        });
        h("nav", a => NavIpc(a.Str(0), a[1]));   // R42
        async Task<object> NavIpc(string kind, JsonNode arg)
        {
            try { return await navAction(kind, arg); }
            catch (Exception e) { log("own bar", kind, e.Message); toast("操作没成功：" + Friendly.Why(e), "warn"); return false; }
        }
        h("overlay", a => { bool was = overlay; modalOverlay = a.T(0); overlay = modalOverlay || appLock.Locked; if(overlay)WarnCard.Dismiss(); layout(); if (was && !overlay) refocusSoon(); return null; });
        h("lockNow", a => appLock.LockNow("manual"));
        h("unlock", a => appLock.Unlock(a.Str(0)));
        h("setLockPin", a => { try { appLock.SetPin(a.Str(0), a.Str(1)); } catch (Exception e) { return new { ok = false, error = Friendly.Why(e) }; } push(); return new { ok = true }; });
        h("clearLock", a => { try { appLock.Clear(a.Str(0)); } catch (Exception e) { return new { ok = false, error = Friendly.Why(e) }; } push(); return new { ok = true }; });
        h("setLockAuto", a => { appLock.SetAuto(a.N(0)); push(); return appLock.Info(); });
        h("setRoundWindow", a => { config.roundWindow = a.T(0); saveConfig(); push(); return null; });   // R52c
        h("setCompatDisplay", a => { config.compatDisplay = a.T(0); saveConfig(); log("compat display set", a.T(0)); push(); return true; });   // R63：下次启动生效
        h("restartCommander", a => { log("restart requested"); setTimeout(() => { relaunchAfterQuit = true; Js.Fire(shutdown()); }, 300); return true; });
        h("setLockOnSystem", a => { appLock.SetOnSystem(a.T(0)); push(); return appLock.Info(); });
        h("select", a => { select(a.IsNum(0) ? (int?)a.N(0) : null, true, sendSelection); return null; });
        // R64：鼠标在左边某个窗口上停一下（还没点），先把它从后台省电 / 冻结里叫醒
        h("prewarm", a =>
        {
            var t = a.IsNum(0) ? tabs.FirstOrDefault(x => x.id == a.N(0)) : null;
            if (t == null || quitting || t == activeTab() || !(t.type is "chrome" or "ads" or "bit")) return false;
            if (Now - t.prewarmAt < 5000) return true;
            t.prewarmAt = Now;
            try { bgSaver?.wake(t); } catch { }
            if (t.frozen) Js.Fire(Js.Catch(setFrozen(t, false)));
            return true;
        });
        h("closeTab", a => { var t = a.IsNum(0) ? tabs.FirstOrDefault(x => x.id == a.N(0)) : null; return t != null ? closeTab(t, true) : null; });
        h("selectStarting", a => selectStarting(a.Str(0)));
        h("openWs", a => openByKey(a.Str(0)));
        h("sdList", a=>SdList());
        h("sdAdd", a=>SdAdd(a.Str(0)));
        h("sdWebAdd", a=>SdAdd(a.Str(0),web:true,profileName:a.Str(1).Trim(),note:a.S(2)));
        h("sdAction",a=>SdAction(a.Str(0),a.Str(1)));
        h("closeWs", a => { var t = tabs.FirstOrDefault(x => x.key == a.Str(0)); return t != null ? closeTab(t, true) : null; });
        h("setOrdinaryChrome", a =>
        {
            string key = a.Str(0);
            if (!a.IsBool(1) || !listProfiles().Any(n => "chrome:" + n.ToLowerInvariant() == key)) throw new Exception("找不到这个谷歌分身。");
            if (tabs.Any(t => t.key == key) || pending.Any(p => p.key == key)) throw new Exception("请先关闭这个分身，再切换打开方式。");
            setOrdinaryChrome(key, a.IsTrue(1)); return true;
        });
        h("copyPatchFolder", a =>
        {
            if (!File.Exists(Path.Combine(PATCH_DIR, "manifest.json"))) throw new Exception("缺少翻译补丁文件，请重新运行安装包修复。");
            clipboardSet(PATCH_DIR);
            var t = tabs.FirstOrDefault(item => item.key == a.Str(0) && item.ordinary);
            if (t != null && !quitting)
            {
                select(t.id, true);
                try { openOrdinaryPage(t, "chrome://extensions/"); return new { copied = true, requested = true }; } catch { }
            }
            return new { copied = true, requested = false };
        });
        h("newChromeBatch", a => CreateNumberedProfiles(a));
        h("newChrome", a =>
        {
            string name = a.Str(0).Trim(); string note = a.S(1);
            if (!validName(name)) { toast("名称不能为空，也不能包含 \\ / : * ? \" < > | 这些字符。", "warn"); return null; }
            if (engines.chrome == "") { toast("这台电脑没有检测到谷歌 Chrome。", "warn"); return null; }
            var siteId=a.S(2);
            if(string.IsNullOrEmpty(siteId))return CreateChromeWindow(name,note);
            using var stream=typeof(Core).Assembly.GetManifestResourceStream("Beyond.ChatAdapters");
            var site=JsonNode.Parse(stream).AsArray().SingleOrDefault(x=>J.S(x,"id")==siteId);
            if(site==null||!J.S(site,"launchUrl").StartsWith("https://",StringComparison.Ordinal))throw new Exception("未找到已接入的网站。");
            return CreateChromeWindow(name,note,J.S(site,"launchUrl"));
        });
        h("setBrowserNotifications", a =>
        {
            string key = a.Str(0);
            if (!isWsKey(key) || !a.IsBool(1)) throw new Exception("浏览器无效。");
            var old = config.mutedBrowsers;
            config.mutedBrowsers = old.Where(k => k != key).ToList();
            if (!a.IsTrue(1)) config.mutedBrowsers.Add(key);
            try { saveConfig(); } catch { config.mutedBrowsers = old; throw; }
            updateUnreadIndicator(Now, true); push(); return true;
        });
        // R55：右键“保持活跃 / 深度静默”
        h("setBgMode", a =>
        {
            string key = a.Str(0), mode = a.S(1);
            if (!isWsKey(key) || !(mode is "keep" or "deep" or "auto")) throw new Exception("设置无效。");
            config.bgModes = new Dictionary<string, string>(config.bgModes ?? new()); if (mode == "auto") config.bgModes.Remove(key); else config.bgModes[key] = mode;
            saveConfig(); push();
            toast(mode == "keep" ? "这个窗口切走也保持全速。" : mode == "deep" ? "这个窗口在后台会暂停网页脚本，可能暂停实时消息；切回后立即恢复。" : "这个窗口切走 15 秒后自动省电，消息照常收。", "ok");
            return true;
        });
        // 绿色模式（只多开）：{ global: bool } 全局开关；{ key, value: true / false / null } 单个窗口例外（null = 跟随全局）
        h("setGreenMode", a =>
        {
            var o = a[0] as JsonObject ?? new JsonObject();
            string msg = SaveGreenMode(o, saveConfig);
            push();
            Js.Fire(Js.Catch(applyGreen(msg,J.Has(o,"global") ? null : J.S(o,"key")), e => log("green mode", e.Message)));
            return true;
        });
        // R56：右键“随指挥舱启动”
        h("setAutoLaunch", a =>
        {
            string key = a.Str(0);
            if (!isWsKey(key)) throw new Exception("设置无效。");
            config.autoLaunch = new Dictionary<string, bool>(config.autoLaunch); if (a.T(1)) config.autoLaunch[key] = true; else config.autoLaunch.Remove(key);
            saveConfig(); push();
            if(SdValidShortcut(key)){
                toast(a.T(1)?"此信号桌面端将随指挥舱启动。":"已取消此信号桌面端自动启动。","ok");
                return true;
            }
            int n = config.autoLaunch.Keys.Count(k=>!SdValidShortcut(k));
            toast(a.T(1) ? "已设为随指挥舱启动。以后打开指挥舱只自动打开打勾的窗口（现在共 " + n + " 个）。" : n > 0 ? "这个窗口不再随指挥舱启动（还有 " + n + " 个会自动打开）。" : "已取消。没有打勾的窗口了，启动时按设置恢复上次开着的窗口。", "ok");
            return true;
        });
    }
    static bool creatingProfiles;
    static async Task<object> CreateNumberedProfiles(A a)
    {
        if (creatingProfiles || quitting || BackupProtected) return new { ok=false, error="正在处理其他操作，请稍后重试。" };
        if (engines.chrome == "") return new { ok=false, error="未检测到 Chrome。" };
        if (a[0] is not JsonArray input || input.Count is < 1 or > 100)
            return new { ok=false, error="一次最多创建 100 个分身。" };
        var names = input.Select(n => J.IsStr(n) ? J.Str(n) : "").ToArray();
        if (names.Any(deleting.Contains)) return new { ok=false, error="同名分身正在删除，请稍后重试。" };
        string group = a.S(1);
        if (!string.IsNullOrEmpty(group) && !config.groups.Any(g=>g.id==group))
            return new { ok=false, error="所选分组已移除，请重新选择。" };
        string root = profilesRoot();
        creatingProfiles = true;
        try
        {
            var (created, skipped) = await Task.Run(() => ChromeProfiles.CreateBatch(root, DEFAULT_PROFILES, names));
            bool grouped = !string.IsNullOrEmpty(group) && config.groups.Any(g=>g.id==group);
            foreach (string name in created)
            {
                var key = "chrome:" + name.ToLowerInvariant();
                InitializeChromeProfile(key);
                if (grouped) config.groupOf[key] = group;
            }
            if (grouped && created.Count>0) saveConfig();
            return new { ok=true, count=created.Count, skipped, groupMissing=!string.IsNullOrEmpty(group) && !grouped };
        }
        finally { creatingProfiles = false; profileListing = null; push(); }
    }
    static void InitializeChromeProfile(string key)
    {
        // 同名旧分身可能留有备份设置，新建的分身无需搬迁扩展数据。
        if (config.ordinaryChrome.Contains(key)) setOrdinaryChrome(key, false);
        try { var st = PatchStore.For(key); if (!st.Migrated) st.MarkMigrated(); } catch (Exception e) { log("new profile store", e.Message); }
    }
    static async Task<bool> CreateChromeWindow(string name,string note,string firstUrl=null)
    {
        string key = "chrome:" + name.ToLowerInvariant();
        if (!resourceOkToOpen(key)) return false;
        ChromeProfiles.Create(profilesRoot(), name, DEFAULT_PROFILES);
        profileListing = null;
        InitializeChromeProfile(key);
        if (!string.IsNullOrEmpty(note)) setNote(key, note);
        await openChrome(name, new OpenOpts { fresh = true, firstUrl=firstUrl });
        return true;
    }
}
