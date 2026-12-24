using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 首页「电脑排查」：收集报告（只读）→ 客户看过后发给自己配置的 AI → 显示结论、可以追问。见 Modules/AiScan.cs
internal static partial class Core
{
    static Task<string> aiScanRunning;
    static bool aiScanAsking;

    // Built-in providers have one shared profile across all three lanes.
    // A later explicit selection must win over a previously remembered sibling.
    static void ReconcileSharedSelection(JsonObject remembered, JsonObject signal, JsonObject applied)
    {
        string[] lanes = ["draft", "bubble", "reverse"];
        foreach (string lane in lanes)
        {
            string id = J.S(applied, lane);
            if (id == "" || id is "google" or "edge" or "hymt") continue;
            var provider = globalChannelProvider(id);
            if (provider == null) continue;
            foreach (string other in lanes)
            {
                string old = J.S(remembered, other);
                if (old == "" || old == id || globalChannelProvider(old) != provider) continue;
                remembered[other] = id;
                // Keep the original revision: don't reset a contact's later lane override.
                if (signal[other] is JsonObject choice && J.S(choice,"source") == old)
                    choice["source"] = id;
            }
        }
    }

    static void registerIpcAiScan()
    {
        h("aiScanChannels", _ => AiScan.Channels().Select(c => new { c.id, c.label, c.model }).ToList());

        // 统一的 AI 密钥（首页「AI 密钥」）：界面只拿到打码后的列表
        h("aiModels", a => AiModels.Query(a[0]));
        h("aiBalance", a => AiBalance.Query(a.Str(0)));
        h("aiKeys", _ => AiKeys.Masked());
        h("aiKeySave", a =>
        {
            try { string id = AiKeys.Save(a[0]); refreshSharedKeys(); log("ai key saved"); Js.Fire(syncSignalKeys("save")); return (object)new { ok = true, id }; }
            catch (Exception e) { return new { ok = false, error = e.Message }; }
        });
        h("aiKeyRemove", a => { AiKeys.Remove(a.Str(0)); refreshSharedKeys(); log("ai key removed"); Js.Fire(syncSignalKeys("remove")); return true; });
        // Apply defaults without rewriting explicit per-chat choices.
        h("aiApplyChannel", a => ApplyChannels(a));
        static async Task<object> ApplyChannels(A a)
        {
            var o = a[0] as JsonObject ?? throw new Exception("请求无效");
            var top = globalTranslationValues(o, out var perChat);
            if (top.Count == 0) throw new Exception("请至少给一项选一个统一的设置。");
            var remembered = J.Get(config.extra,"globalChannel")?.DeepClone() as JsonObject ?? new JsonObject();
            foreach (var f in top.Keys) remembered[f] = o[f]?.DeepClone();
            config.extra["globalChannel"] = remembered;
            // Assign a separate revision per explicitly applied field. An unrelated change
            // must never reapply an old language over a later per-contact choice.
            var signal=config.extra["signalTranslationApply"] as JsonObject??new JsonObject();
            foreach(var f in new[]{"draft","bubble","reverse","lang","tone","translationContext","sendMode"})
                if(top.ContainsKey(f)&&J.Str(top[f])!="yue" && (f!="sendMode" || J.Str(top[f]) is "shortcut" or "quick"))signal[f]=new JsonObject{
                    ["revision"]=Guid.NewGuid().ToString("N"),["value"]=top[f].DeepClone(),["source"]=o[f]?.DeepClone()};
            ReconcileSharedSelection(remembered, signal, o);
            if(signal.Parent==null)config.extra["signalTranslationApply"]=signal;
            var receipts=new List<Task<bool>>();
            int envs = 0, chats = 0;
            var liveEnvs = patchPages.Concat(sdLinks.Values).Where(p=>p.ctx>0&&!p.green)
                .Select(p=>envKeyFor(p.cdp)).Where(k=>!string.IsNullOrEmpty(k)).ToHashSet();
            foreach (var env in PatchStore.EnvKeys().Union(liveEnvs))
            {
                var st = PatchStore.For(env);
                var changes = new JsonObject();
                foreach (var (k, v) in st.Get(true, null))
                {
                    if (!k.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal) || v is not JsonObject cfg) continue;
                    foreach (var (f, val) in top) cfg[f] = val.DeepClone();
                    if(top.ContainsKey("sendMode"))cfg["defaultSendMode"]=top["sendMode"].DeepClone();
                    void set(JsonNode p) { if (p is JsonObject po) foreach (var (f, val) in perChat) po[f] = val.DeepClone(); }
                    if (perChat.Count > 0 && cfg["workbench"] is JsonObject wb)
                    {
                        set(wb["defaults"]);
                        if (wb["defaultsByScope"] is JsonObject ds) foreach (var (_, p) in ds.ToList()) set(p);
                        if (wb["chats"] is JsonObject cs) chats += cs.Count;
                    }
                    changes[k] = cfg.DeepClone();
                }
                if (changes.Count == 0 && !liveEnvs.Contains(env)) continue;
                var updates=st.Set(changes);
                // A first visit has no persisted site entry. Broadcast only the validated
                // fields the user applied, never profiles or credentials from another site.
                if(liveEnvs.Contains(env)){
                    var fields=new JsonObject();
                    foreach(var (f,val) in top) fields[f]=val.DeepClone();
                    updates["commander:apply"]=new JsonObject{["newValue"]=fields};
                    receipts.Add(DeliverSettings(env,updates));
                }
                if(changes.Count!=0)receipts.Add(st.ConfirmSaved());
                envs++;
            }
            saveConfig();
            refreshSharedKeys();
            Js.Fire(syncSignalKeys("global channel"));
            log("global translation applied", string.Join(",", top.Select(p => p.Key)), "envs", envs, "chats", chats);
            var done=await Task.WhenAll(receipts);
            if(done.Any(ok=>!ok))return new{ok=false,error="部分翻译设置未能保存或页面未确认收到，请检查窗口状态和磁盘后重新应用。"};
            return new { envs, chats };
        }
        h("aiGlobalChannel", _ => config.extra["globalChannel"]?.DeepClone());
        h("aiKeysImport", _ =>
        {
            try { int added = AiKeys.ImportFromEnvironments(); if (added > 0) { refreshSharedKeys(); Js.Fire(syncSignalKeys("import")); } return (object)new { ok = true, added }; }
            catch (Exception e) { log("ai keys import", e.GetType().Name); return new { ok = false, added = 0 }; }
        });

        async Task<object> collect()
        {
            aiScanRunning ??= Task.Run(() => AiScan.Collect(CancellationToken.None));
            var running = aiScanRunning;
            try { string report = await running; log("ai scan collected", report.Length); return new { ok = true, report }; }
            catch (Exception e) { log("ai scan collect failed", e.GetType().Name); return new { ok = false, error = "收集没能完成：" + Friendly.Why(e) }; }
            finally { if (aiScanRunning == running) aiScanRunning = null; }
        }
        h("aiScanCollect", _ => collect());

        async Task<object> ask(A a)
        {
            if (aiScanAsking) return new { ok = false, error = "上一个问题还在等 AI 回复" };
            var channel = AiScan.Channels().FirstOrDefault(c => c.id == a.Str(0));
            if (channel == null) return new { ok = false, error = "找不到这个密钥，可能已在翻译设置里删除" };
            string model = a.Str(1).Trim();
            if (model.Length is 0 or > 200 || Regex.IsMatch(model, @"[\s\u0000-\u001f\u007f]") || model.Contains("://"))
                return new { ok = false, error = "请填写有效的模型名称" };
            if (a[2] is not JsonArray input || input.Count is 0 or > 40) return new { ok = false, error = "对话内容无效" };
            var messages = new JsonArray();
            long total = 0;
            foreach (var m in input)
            {
                string role = J.S(m, "role"), content = J.S(m, "content");
                if (role is not ("user" or "assistant") || content.Length is 0 or > 200_000) return new { ok = false, error = "对话内容无效" };
                total += content.Length;
                messages.Add(new JsonObject { ["role"] = role, ["content"] = content });
            }
            if (total > 400_000 || J.S(messages[0], "role") != "user") return new { ok = false, error = "对话内容太长了" };
            var (url, headers, body) = AiScan.Request(channel, model, messages);
            aiScanAsking = true;
            try
            {
                var res = await fetch(url, "POST", timeoutMs: 180_000, headers: headers, body: body, net: true);
                if (!res.ok) { log("ai scan ask failed", channel.provider, res.status); return new { ok = false, error = AiScan.Failure(res.status, res.body) }; }
                string text = AiScan.Answer(channel, res.Json());
                if (text == null) return new { ok = false, error = "AI 没有返回内容（可能被它的安全策略拦下了），可以换个模型再试" };
                log("ai scan answered", channel.provider, text.Length);
                return new { ok = true, text };
            }
            catch (TaskCanceledException) { return new { ok = false, error = "AI 超过 3 分钟没有回复，请稍后再试或换个模型" }; }
            catch (Exception e) { log("ai scan ask error", e.GetType().Name); return new { ok = false, error = "连不上 AI 服务：" + Friendly.Why(e) }; }
            finally { aiScanAsking = false; }
        }
        h("aiScanAsk", a => ask(a));
    }
}
