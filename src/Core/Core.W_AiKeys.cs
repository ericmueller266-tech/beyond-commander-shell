using System.Text.Json.Nodes;

namespace BeyondShell;

// 共享翻译设置。界面只接收脱敏密钥，应用默认通道不覆盖会话单独选择。
internal static partial class Core
{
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

    static void registerIpcAiKeys()
    {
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
    }
}
