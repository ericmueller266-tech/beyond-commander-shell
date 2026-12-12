using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 首页「电脑排查」：收集报告（只读）→ 客户看过后发给自己配置的 AI → 显示结论、可以追问。见 Modules/AiScan.cs
internal static partial class Core
{
    static Task<string> aiScanRunning;
    static bool aiScanAsking;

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
