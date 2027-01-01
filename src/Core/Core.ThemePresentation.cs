using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static partial class Core
{
    // 主题切换时给浏览器窗口加“不抢焦点”保护
    static readonly Dictionary<nint, (uint pid, bool hadNoActivate)> themeActivationGuards = new();
    static bool validThemeWindow(Tab t) => t != null && t.windowPid > 0 && W.IsWindow(t.hwnd) && win32.pid(t.hwnd) == t.windowPid;
    static void guardThemeActivation(Tab t)
    {
        if (!validThemeWindow(t) || !(t.type is "chrome" or "ads" or "bit") || themeActivationGuards.ContainsKey(t.hwnd)) return;
        var saved = setNoActivate(t.hwnd);                 // R25：正忙的不去改
        if (saved != null) themeActivationGuards[t.hwnd] = (saved.Value.pid, saved.Value.had);
    }
    static void releaseThemeGuard(nint hwnd, (uint pid, bool hadNoActivate) saved)
    {
        try { if (W.IsWindow(hwnd) && win32.pid(hwnd) == saved.pid && !saved.hadNoActivate) clearNoActivate(hwnd, saved.pid); } catch { log("theme activation restore failed"); }
    }
    // 后台准备结束时只遍历仍接入的标签。提前移除的窗口须在离开时交还原样式。
    static void releaseTabThemeGuard(Tab t)
    {
        if (!themeActivationGuards.TryGetValue(t.hwnd, out var saved) || saved.pid != t.windowPid) return;
        themeActivationGuards.Remove(t.hwnd);
        releaseThemeGuard(t.hwnd, saved);
    }
    static void releaseThemeActivation()
    {
        foreach (var (hwnd, saved) in themeActivationGuards.ToList()) releaseThemeGuard(hwnd, saved);
        themeActivationGuards.Clear();
    }
    // 只放开某一个浏览器的窗口；手动切换进行中时由切换结束统一放开
    static void releaseThemeActivationFor(Cdp connection)
    {
        if (themeSyncBusy || connection == null) return;
        foreach (var t in tabs)
            if (themeConn(t) == connection) releaseTabThemeGuard(t);
    }

    static long themePaintSerial;
    static readonly Dictionary<long, Action<bool>> themePaintWaiters = new();

    static Task<bool> commitThemePaint(string mode, JsonObject state)
    {
        if (mainWin == null || mainWin.IsDestroyed) return Task.FromResult(false);
        long token = ++themePaintSerial;
        var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        JsTimer timer = null;
        themePaintWaiters[token] = value => { clearTimeout(timer); tcs.TrySetResult(value); };
        timer = setTimeout(() => { themePaintWaiters.Remove(token); tcs.TrySetResult(false); }, 1500);
        mainWin.Send("themeCommit", new JsonObject { ["token"] = token, ["theme"] = mode, ["state"] = state });
        return tcs.Task;
    }

    static void RestoreThemeClip(Tab tab,int width,int height)
    {
        // Signal can retain a mask even when there is no browser caption.
        int inset=topInset(tab);
        if(tab.type==SdType || inset!=0)topClip(tab,width,height,inset);
    }

    static async Task presentTheme(string mode, JsonObject result, ThemeOpts options)
    {
        options.check();
        result["paintConfirmed"] = await commitThemePaint(mode, snapshot());
        options.check();
        sampledThemeColor = null;
        var t = activeTab();
        bool current() => !options.signal.Aborted && activeTab() == t && validThemeWindow(t) && !quitting && !away() && !awaitingHostRect;
        if (current() && !t.loose && !W.IsHungAppWindow(t.hwnd) &&
            (!t.lifted || (responsive(t.hwnd, 25) && current())))
        {
            unparkTab(t);
            var r = targetRect(t);
            if (r != null && !t.deferred && !t.parked)
            {
                if (t.lifted && !lowerNow(t, "theme")) placeLiftedNow(t, r);
                else
                {
                    var f = embedFrame(t, r);
                    RestoreThemeClip(t,f.w,f.h);
                    win32.place(t.hwnd, f);
                }
                showTab(t, true); nudgeVisibility(t);
                await sleep(120);
                if (current() && clipWanted(t) && topInset(t) == 0)
                {
                    double k = (W.GetDpiForWindow(t.hwnd) is uint d && d > 0 ? d : 96) / 96.0;
                    W.GetWindowRect(t.hwnd, out var rc);
                    var point = new W.POINT { x = rc.right - R(144 * k), y = rc.top + R(2 * k) };
                    string previousColor = null; int stableSamples = 0;
                    for (int attempt = 0; attempt < 8; attempt++)
                    {
                        if (!current()) break;
                        sampledThemeColor = null;
                        await themeCurtain.sample(point, () => updateCaptionAsync(true, true), options);
                        if (!current()) break;
                        if (sampledThemeColor != null && t.capTheme == mode) { string col = sampledThemeColor; stableSamples = col == previousColor ? stableSamples + 1 : 1; previousColor = col; if (stableSamples >= 2) break; }
                        await sleep(40);
                    }
                    result["captionConfirmed"] = sampledThemeColor != null && t.capTheme == mode && stableSamples >= 2;
                }
                options.check();
                if (validThemeWindow(t) && (overlay || !current())) showTab(t, false);
            }
        }
        options.check();
        result["paintConfirmed"] = (await commitThemePaint(mode, null)) && J.IsTrue(result["paintConfirmed"]);
        options.check();
        lastThemeTransition = new JsonObject { ["scheme"] = mode, ["stage"] = "complete", ["nativeFailures"] = result["failures"]?.DeepClone(), ["pageFailures"] = result["pageFailures"]?.DeepClone(), ["paintConfirmed"] = result["paintConfirmed"]?.DeepClone(), ["captionConfirmed"] = !J.IsFalse(result["captionConfirmed"]) };
    }

    static void prepareThemeWindow(Tab t)
    {
        if (!t.lifted || t.liftBusy || !t.OwnsWindow) return;
        var h = t.hwnd;
        bool ready = responsive(h, 25);
        if (!t.lifted || t.liftBusy || !t.OwnsWindow || t.hwnd != h) return;
        // 目标停泵时换父窗口也会等待。让原窗口保留归属，恢复后由正常布局接管。
        if (!ready)
        {
            t.wantShown = false;
            if (W.IsWindowVisible(h)) hideOwnedWindow(t);
            return;
        }
        handoffForegroundToHost(h);
        if (W.IsWindowVisible(h)) W.ShowWindow(h, W.SW.HIDE);
        lowerNow(t, "theme");
    }

    static ThemeCurtain themeCurtain;
    static ThemeCoordinator _themeCoordinator;
    static ThemeCoordinator themeCoordinator => _themeCoordinator ??= new ThemeCoordinator(
        begin: async options =>
        {
            options.check();
            if (quitting || mainWin == null || mainWin.IsDestroyed) throw new Exception("theme-owner-closed");
            abortThemePreps("theme-manual-transition");
            themeSyncBusy = true; sampledThemeColor = null; windowGroup?.Cancel(); placementQueue?.Clear();
            foreach (var t in tabs.ToList()) if (t.frozen) await setFrozen(t, false);   // R60：冻着的网页换不了主题：先解冻
            themeCurtain ??= new ThemeCurtain(mainWin);
            await themeCurtain.begin(themeValue(), options);
            options.check();
            foreach (var t in tabs) prepareThemeWindow(t);
            // R25：只有正在看的那个浏览器在遮罩下面换主题，只给它加“不抢焦点”保护
            var front = activeTab();
            foreach (var t in tabs.ToList()) { if ((t.type is "chrome" or "ads" or "bit") && validThemeWindow(t)) { if (t == front) guardThemeActivation(t); showTab(t, false); parkTab(t); } }
        },
        apply: async (mode, options) =>
        {
            options.check();
            config.theme = mode; RefreshNotificationCards(); saveConfig();
            mainWin.SetSurfaceTheme(mode=="dark");
            var r = await applyThemeEverywhere(options);
            var o = new JsonObject { ["ok"] = true };
            foreach (var (k, v) in r) o[k] = v?.DeepClone();
            return o;
        },
        present: presentTheme,
        end: async error =>
        {
            // 先把遮罩收掉，再做任何跨进程的窗口操作
            try { themeCurtain?.end(); }
            finally
            {
                themeSyncBusy = false;
                try { releaseThemeActivation(); } finally { layout(); push(); }
                if(activeTab() is Tab current && current.type==SdType)ScheduleSignalRestore(current);
                // 切完了把焦点还给你正在用的那个，不然要先点一下才能打字
                setTimeout(() => { var t = activeTab(); if (t != null && !overlay && mainWin != null && !mainWin.IsDestroyed && mainWin.IsFocused && cursorInHost()) activate(t); }, 60);
            }
            if (error != null) { string code = Regex.IsMatch(error.Message ?? "", "^[a-z-]{1,60}$") ? error.Message : "unknown"; lastThemeTransition = new JsonObject { ["scheme"] = themeValue(), ["stage"] = "failed", ["code"] = code }; log("theme transition failed", code); }
            // R14：这次没确认成功的浏览器，后台再补一次
            try { queueThemeRetries(); } catch (Exception e) { log("theme retry queue", e.Message); }
            themePrepQuietUntil = Now + 1200;               // R25：刚掀开遮罩：后台的等 1.2 秒再开始
            kickThemePrep(1200);
        });

    static void registerIpcTheme()
    {
        h("setTheme", a => themeCoordinator.request(a.S(0)));
        h("themePainted", a =>
        {
            if (!a.IsInt(0)) return false;
            long token = (long)a.N(0);
            if (themePaintWaiters.TryGetValue(token, out var done)) { themePaintWaiters.Remove(token); done(true); }
            return true;
        });
    }
}
