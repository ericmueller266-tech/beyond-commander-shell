using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static async Task CheckWindowReady()
    {
        var prior = (Js.UiSched, config);
        Js.UiSched = TaskScheduler.Default;
        config = new Config { ownBar = true };
        var t = new Tab { id = 1, type = "chrome", navReady = true, navActive = "selected" };
        var seen = new List<string>();
        bool switchDuringRead = false;
        bool newIntent = false;
        int scans = 0;
        object Row(string id, string url) => new { type = "page", targetId = id, url };
        var targets = new List<object> { Row("slow", "https://slow.invalid"), Row("selected", "https://done.invalid") };
        t.pipe = new Cdp(raw =>
        {
            var msg = JsonNode.Parse(raw);
            string sid = J.S(msg, "sessionId");
            object result;
            switch (J.S(msg, "method"))
            {
                case "Target.getTargets": scans++; result = new { targetInfos = targets }; break;
                case "Target.attachToTarget": result = new { sessionId = J.S(msg["params"], "targetId") }; break;
                case "Runtime.evaluate":
                    seen.Add(sid);
                    if (switchDuringRead) t.navActive = "slow";
                    if (newIntent) t.navIntent++;
                    result = new { result = new { value = sid == "selected" } };
                    break;
                default: throw new Exception("unexpected window command");
            }
            t.pipe.Receive(J.Stringify(new { id = (int)msg["id"], result }));
        });
        try
        {
            if (!await pagesPainted(t, Now, 0) || !seen.SequenceEqual(new[] { "selected" }))
                throw new Exception("后台标签挡住了已经画好的当前页，探测顺序 " + string.Join(",", seen));
            if (scans != 1) throw new Exception("同一轮重复读取标签列表");
            t.navActive = "slow";
            if (await pagesPainted(t, Now, 0)) throw new Exception("未画好的当前页提前显示");
            t.navActive = "selected";
            switchDuringRead = true;
            if (await pagesPainted(t, Now, 0)) throw new Exception("切页后的旧结果仍能解除遮罩");
            switchDuringRead = false;
            t.navActive = "selected";
            newIntent = true;
            if (await pagesPainted(t, Now, 0)) throw new Exception("下一次选择尚未完成时不能接受上一页结果");
            newIntent = false;
            t.navActive = "closed";
            if (await pagesPainted(t, Now, 0)) throw new Exception("目标消失后误用其他标签的结果");
            t.navReady = false;
            int before = scans;
            if (await pagesPainted(t, Now, 0) || scans != before) throw new Exception("顶栏定位前重复扫描了后台页面");
            t.ordinary = true;
            seen.Clear();
            if (await pagesPainted(t, Now, 0) || !seen.Contains("slow")) throw new Exception("原生顶栏无法确认当前页时放宽了保护");
            targets.RemoveAt(0);
            if (!await pagesPainted(t, Now, 0)) throw new Exception("原生顶栏已就绪仍被阻塞");
        }
        finally
        {
            t.pipe.Close();
            (Js.UiSched, config) = prior;
        }
        Console.WriteLine("PASS 独立加载、当前页等待、切换、关闭和原生顶栏");
    }
}
