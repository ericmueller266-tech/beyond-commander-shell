using System.Text.Json.Nodes;

namespace BeyondShell;

// 多开窗口的内存回收、低内存提醒和深度静默。
internal static partial class Core
{
    static BackgroundSaver bgSaver;

    sealed class ResState { public Dictionary<string, long> lastPressure = new(); public bool guardOn; public long guardToastAt; public Dictionary<uint, MemInfo> mem = new(); public long memAt; public bool busy; }
    static readonly ResState res = new();
    static bool isBrowserTab(Tab t) => t != null && (t.type is "chrome" or "ads" or "bit");

    static async Task<(Cdp conn, List<JsonNode> list)> resPages(Tab t)
    {
        var conn = navConn(t); if (conn == null) return (null, new List<JsonNode>());
        var list = J.Items(J.Get(await conn.Send("Target.getTargets", new { }, 3000), "targetInfos")).Where(navPage).ToList();
        return (conn, list);
    }

    static bool protectedSession(Tab t,Cdp conn,List<JsonNode> pages) =>
        quitting || !tabs.Contains(t) || t==activeTab() || !t.OwnsWindow || conn==null || conn!=navConn(t) ||
        config.bgSaver==false || (config.bgModes?.GetValueOrDefault(t.key??"")=="keep") ||
        pages.Count==0 || pages.Any(p=>{
            string url=J.S(p,"url")??"";
            return CHAT_URL.IsMatch(url)||!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.IsLoopback||
                uri.Host is "web.telegram.org" or "discord.com" or "app.slack.com" or "teams.microsoft.com" or "messages.google.com";
        });

    static async Task<bool> memoryPressure(Tab t, string level)
    {
        try
        {
            var (conn, pages) = await resPages(t);
            if(protectedSession(t,conn,pages)){res.lastPressure[t.key]=Now;return false;}
            await navCall(conn, J.S(pages[0], "targetId"), "Memory.simulatePressureNotification", new { level }, 4000);
            res.lastPressure[t.key] = Now; log("resource", "pressure", level, t.type);
            return true;
        }
        catch { res.lastPressure[t.key] = Now; log("resource", "pressure failed", t.type); return false; }
    }

    static async Task setFrozen(Tab t, bool on)
    {
        t.frozenBusy = true;
        try
        {
            var (conn, pages) = await resPages(t);
            if (conn == null) return;
            if(on && protectedSession(t,conn,pages))return;
            bool interrupted=false;
            foreach(var p in pages){
                if(on && (activeTab()==t||quitting||navConn(t)!=conn||themeSyncBusy)){interrupted=true;break;}
                try{await navCall(conn,J.S(p,"targetId"),"Page.setWebLifecycleState",new{state=on?"frozen":"active"},4000);}
                catch{interrupted=true;break;}
            }
            if(interrupted||on&&activeTab()==t){
                t.frozenKnown=false;
                if(on)foreach(var p in pages)await Js.Catch(navCall(conn,J.S(p,"targetId"),"Page.setWebLifecycleState",new{state="active"},4000));
                return;
            }
            bool? was = t.frozenKnown ? t.frozen : null; t.frozen = on; t.frozenKnown = true; if (on || pages.Count > 0) log("resource", on ? "freeze" : "unfreeze", t.type, pages.Count);
            if ((was ?? false) != on) { try { push(); } catch { } }
        }
        catch { log("resource", "freeze failed", t.type); }
        finally { t.frozenBusy = false; }
    }

    static void measureMemory()
    {
        if (bgSaver == null) return;
        List<ProcRow> rows; try { rows = bgSaver.snapshot(); } catch { return; }
        var measured = new Dictionary<uint, MemInfo>();
        foreach (var t in browserProcesses())
            if (bgSaver.memoryOf(t.windowPid, rows) is { } m) measured[t.windowPid] = m;
        res.mem = measured;
        res.memAt = Now;
    }

    static string gb(double n) => n >= 1073741824 ? (n / 1073741824).ToString("0.0") + " GB" : Math.Round(n / 1048576) + " MB";
    // 同一浏览器进程可对应多个窗口，测量与展示都只计一次。关窗后不再累计上轮采样。
    static IEnumerable<Tab> browserProcesses() =>
        tabs.Where(t => isBrowserTab(t) && t.windowPid != 0 && t.key != null).DistinctBy(t => t.windowPid);
    static List<Tab> memoryRanking() => browserProcesses().Where(t => res.mem.ContainsKey(t.windowPid))
        .OrderByDescending(t => res.mem[t.windowPid].priv).ToList();

    static async Task resourceTick()
    {
        if (res.busy || quitting) return;
        res.busy = true;
        try
        {
            measureMemory();
            long now = Now; var act = away() ? null : activeTab();
            var (free, total) = memNow(); double pct = total > 0 ? (double)free / total : 1;
            var bg = tabs.Where(t => isBrowserTab(t) && t != act && t.hiddenSince != null).OrderBy(t => t.hiddenSince).ToList();
            long lastP(Tab t) => res.lastPressure.TryGetValue(t.key ?? "", out var v) ? v : 0;
            // ② 内存快满：紧急让出
            if (pct < 0.10)
            {
                if (!res.guardOn) { res.guardOn = true; log("resource", "memory guard on", Math.Round(pct * 100)); }
                foreach (var t in bg) if (now - lastP(t) >= 120000) await memoryPressure(t, "critical");
                if (now - res.guardToastAt > 300000)
                {
                    res.guardToastAt = now;
                    string top = string.Join("、", memoryRanking().Take(3).Select(t => "「" + (!string.IsNullOrEmpty(t.name) ? t.name : t.type) + "」" + gb(res.mem[t.windowPid].priv)));
                    string text = "电脑内存快满了（只剩 " + gb(free) + "），请保存正在进行的工作。" + (top != "" ? "最占内存的：" + top + "，不用的可以关掉。" : "");
                    toast(text, "warn");
                }
            }
            else if (res.guardOn && pct > 0.18) { res.guardOn = false; log("resource", "memory guard off", Math.Round(pct * 100)); }
            // 平时每轮最多处理一个，避免多个后台浏览器同时回收。
            else {
                long gap=comfortMode=="eco"?300000:600000;
                var cold=bg.Where(t=>now-t.hiddenSince>=gap&&now-lastP(t)>=gap).OrderBy(lastP).FirstOrDefault();
                if(cold!=null)await memoryPressure(cold,"moderate");
            }
            foreach(var k in res.lastPressure.Keys.Where(k=>!tabs.Any(t=>t.key==k)).ToList())res.lastPressure.Remove(k);
            // ⑤ 深度静默：冻结 / 解冻（启动后第一次见到的窗口先确保是解冻的）
            foreach (var t in tabs.ToList())
            {
                if (!isBrowserTab(t) || t.frozenBusy) continue;
                string mode = config.bgModes != null && config.bgModes.TryGetValue(t.key ?? "", out var md) ? md : null;
                bool want = config.bgSaver != false && !themeSyncBusy && mode == "deep" && t != act && t.hiddenSince != null && now - t.hiddenSince >= 60000;
                if (want && !t.frozen) await setFrozen(t, true);
                else if (!want && !(t.frozenKnown && !t.frozen)) await setFrozen(t, false);
            }
        }
        catch (Exception e) { log("resource", e.Message); }
        finally { res.busy = false; }
    }
}
