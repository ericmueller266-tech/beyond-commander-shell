using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// main.js 第 4400~4510 行：R60 资源优化（后台窗口让出内存、内存快满时减负、深度静默冻结）、R59 翻译补丁体检
internal static partial class Core
{
    static BackgroundSaver bgSaver;

    sealed class ResState { public Dictionary<string, long> lastPressure = new(); public bool guardOn; public long guardToastAt; public Dictionary<string, MemInfo> mem = new(); public long memAt; public bool busy; }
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
        var measured = new Dictionary<uint,MemInfo>();
        var active = new HashSet<string>();
        foreach (var t in tabs)
        {
            if (!isBrowserTab(t) || t.windowPid == 0 || t.key == null) continue;
            if (!measured.TryGetValue(t.windowPid, out var m))
                measured[t.windowPid] = m = bgSaver.memoryOf(t.windowPid, rows);
            if (m != null) { res.mem[t.key] = m; active.Add(t.key); }
        }
        foreach (var k in res.mem.Keys.ToList()) if (!active.Contains(k)) res.mem.Remove(k);
        res.memAt = Now;
    }

    static string gb(double n) => n >= 1073741824 ? (n / 1073741824).ToString("0.0") + " GB" : Math.Round(n / 1048576) + " MB";
    static List<Tab> topMemory(int n = 3) => tabs.Where(t => res.mem.ContainsKey(t.key ?? "")).OrderByDescending(t => res.mem[t.key].priv).Take(n).ToList();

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
                    string top = string.Join("、", topMemory().Select(t => "「" + (!string.IsNullOrEmpty(t.name) ? t.name : t.type) + "」" + gb(res.mem[t.key].priv)));
                    string text = "电脑内存快满了（只剩 " + gb(free) + "），请保存正在进行的工作。" + (top != "" ? "最占内存的：" + top + "，不用的可以关掉。" : "");
                    toast(text, "warn"); Health.Mon.Add("memory-guard", "bad", text); healthDirty = true;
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

    // ---- R59 体检：翻译补丁的情况（每 20 秒读一次：中文发出去了 / 拦下中文 / 网站改版禁止发送 / 翻译失败）。只读次数和时间
    sealed class TrCount { public long at; public string key, kind; }
    sealed class TrHealthState { public bool busy; public Dictionary<string, long> since = new(); public List<TrCount> counts = new(); }
    static readonly TrHealthState trHealth = new();
    static readonly Dictionary<string, (string level, Func<string, string> text)> TR_KIND = new()
    {
        ["leak"] = ("bad", n => "「" + n + "」有一条中文发出去了（自己发的消息里出现中文，而且没在“放中文”里确认过）"),
        ["site"] = ("bad", n => "「" + n + "」翻译找不到输入框 / 发送按钮，已禁止发送（网站可能改版了）"),
        ["fail"] = ("warn", n => "「" + n + "」翻译失败"),
        ["blocked"] = ("info", n => "「" + n + "」拦下了一条要发出去的中文"),
    };
    static string trHealthJs(long since) => "(async()=>{const s=chrome.storage.local;const keys=s.getKeys?await s.getKeys():Object.keys(await s.get(null));const want=keys.filter(k=>k.startsWith('bt:health:')||k.startsWith('bt:fail:'));if(!want.length)return [];const all=await s.get(want);const out=[];for(const [k,v] of Object.entries(all)){if(!Array.isArray(v))continue;if(k.startsWith('bt:health:')){for(const e of v)if(e&&e.t>" + since + ")out.push({k:String(e.k).slice(0,12),t:e.t});}else for(const e of v)if(e&&e.t>" + since + "&&e.outcome==='失败')out.push({k:'fail',t:e.t,lane:String(e.lane||'').slice(0,10)});}return out})()";

    static async Task trHealthTick()
    {
        if (trHealth.busy || quitting) return;
        trHealth.busy = true;
        try
        {
            foreach (var t in tabs.Where(x => (x.type is "chrome" or "ads" or "bit") && !string.IsNullOrEmpty(x.key)).ToList())
            {
                var conn = navConn(t); if (conn == null) continue;
                try
                {
                    // R80：补丁直接注入网页，健康记录从这个环境里一个已注入的聊天网页读（数据在指挥舱里）
                    var page = patchPageFor(conn);
                    long since = trHealth.since.TryGetValue(t.key, out var s0) ? s0 : appStartedAt;
                    foreach (var w in page == null ? Array.Empty<PatchPage>() : new[] { page })
                    {
                        JsonNode r = null; try { r = await patchEval(w, trHealthJs(since), 4000); } catch { }
                        if (J.At(r, "result", "value") is not JsonArray ev) continue;
                        long last = since;
                        foreach (var e in ev)
                        {
                            long et = (long)J.N0(e, "t");
                            last = Math.Max(last, et);
                            if (!TR_KIND.TryGetValue(J.Str(J.Get(e, "k")) ?? "", out var k)) continue;
                            string nm = !string.IsNullOrEmpty(t.name) ? t.name : t.type;
                            Health.Mon.Add("tr-" + J.Str(J.Get(e, "k")), k.level, k.text(nm)); trHealth.counts.Add(new TrCount { at = et != 0 ? et : Now, key = t.key, kind = J.Str(J.Get(e, "k")) });
                            if (k.level != "info") { healthDirty = true; log("translate health", J.Str(J.Get(e, "k")), t.type); }
                        }
                        trHealth.since[t.key] = last;
                        break;
                    }
                }
                catch { }
            }
            long cut = Now - 3600000; trHealth.counts = trHealth.counts.Where(x => x.at > cut).ToList();
        }
        finally { trHealth.busy = false; }
    }
}
