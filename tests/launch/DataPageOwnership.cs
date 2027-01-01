using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // The menu can outlive a window. Check the actual destination CDP
    // connection even when another browser is available as a fallback.
    static async Task CheckDataPageOwnership(Tab current)
    {
        var requested = new Tab { id = 8102, type = "chrome", key = "chrome:requested", pendingReveal = true };
        var opened = new List<int>();
        Cdp Attach(Tab owner) => new Cdp(raw =>
        {
            var command = JsonNode.Parse(raw);
            if (J.S(command, "method") == "Target.createTarget" && J.S(command["params"], "url") == DATA_URL)
                opened.Add(owner.id);
            owner.pipe.Receive(J.Stringify(new { id = (int)command["id"], result = new { } }));
        });
        static Task<object> Open(params JsonNode[] args) =>
            Bridge.Invoke("openDataPage", new A(new JsonArray(args)));
        registerIpcMaint();
        tabs.Add(requested);
        requested.pipe = Attach(requested);
        current.pipe = Attach(current);
        try
        {
            await Open();
            if (!opened.SequenceEqual(new[] { current.id })) throw new Exception("全局资料入口没有打开当前分身");
            opened.Clear();
            await Open(requested.id + 1, requested.key);
            await Open(current.id, requested.key);
            await Open(null, requested.key);
            await Open(requested.id);
            if (opened.Count != 0 || activeTab() != current)
                throw new Exception($"过期或不完整的窗口请求打开了其他分身资料页 {opened.Count} 次");
            config.lastActive = requested.key;
            await Open(requested.id, requested.key);
            if (!opened.SequenceEqual(new[] { requested.id }) || activeTab() != requested)
                throw new Exception("资料页没有在指定分身中打开");
        }
        finally
        {
            requested.pipe.Close();
            current.pipe.Close();
            current.pipe = null;
            tabs.Remove(requested);
        }
        Console.WriteLine("PASS 资料与备份只在指定窗口打开，过期选择不会回退到其他分身");
    }
}
