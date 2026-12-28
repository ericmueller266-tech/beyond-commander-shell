using System.Net;
using System.Net.Sockets;
using System.Text;

// 假的 Signal 桌面版和假的 Node 网页桥：测试程序被复制成 Signal.exe / node.exe 后按名字进这里。
// 它们是真进程、真监听端口，面板代码对它们做的事（找、等端口、停）和对真程序一样。
static class FakeApps
{
    static string Arg(string[] args, string prefix) =>
        args.Select(a => a.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? a[prefix.Length..] : null).FirstOrDefault(a => a != null);

    // 一个只会回同一段 JSON 的 HTTP 服务（用 TcpListener：监听者是这个进程自己，面板会核对端口归属）
    static void Serve(TcpListener listener, Func<string> body)
    {
        while (true)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); } catch { return; }
            Task.Run(() =>
            {
                using (client)
                {
                    var stream = client.GetStream();
                    var buf = new byte[4096];
                    var seen = new StringBuilder();
                    while (!seen.ToString().Contains("\r\n\r\n"))
                    {
                        int n = stream.Read(buf, 0, buf.Length);
                        if (n <= 0) return;
                        seen.Append(Encoding.ASCII.GetString(buf, 0, n));
                    }
                    byte[] payload = Encoding.UTF8.GetBytes(body());
                    byte[] head = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: " + payload.Length + "\r\nConnection: close\r\n\r\n");
                    stream.Write(head);
                    stream.Write(payload);
                }
            });
        }
    }

    public static int Signal(string[] args)
    {
        string dataDir = Arg(args, "--user-data-dir=");
        // 不带资料目录 = 默认资料目录的 Signal（比如官方更新后自动打开的那个）：一直开着，直到被关
        if (dataDir == null) { Thread.Sleep(600000); return 0; }
        Directory.CreateDirectory(dataDir);
        File.WriteAllText(Path.Combine(dataDir, "env.txt"), (Environment.GetEnvironmentVariable("HTTPS_PROXY") ?? "") + "|" + (Environment.GetEnvironmentVariable("NO_PROXY") ?? ""));
        if (args.Contains("--remote-debugging-port=0"))
        {
            var listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            new Thread(() => Serve(listener, () => "{\"Browser\":\"FakeSignal\"}")) { IsBackground = true }.Start();
            File.WriteAllText(Path.Combine(dataDir, "DevToolsActivePort"), ((IPEndPoint)listener.LocalEndpoint).Port + "\n/devtools/browser/fake\n");
        }
        Thread.Sleep(TimeSpan.FromSeconds(120));   // 测试没停它的话，两分钟后自己退出
        return 0;
    }

    public static int Node(string[] args)
    {
        if (args.Length == 1 && args[0] == "--version") { Console.WriteLine("v22.12.0"); return 0; }
        if (args.Length == 2 && args[0] == "--check")
        {
            if (File.ReadAllText(args[1]).Contains("SYNTAX_ERROR")) { Console.Error.WriteLine("SyntaxError: fake"); return 1; }
            return 0;
        }
        if (args.Length >= 1 && args[0].EndsWith("validate-bundle.mjs", StringComparison.OrdinalIgnoreCase)) return 0;
        if (args.Length >= 1 && args[0].EndsWith("server.js", StringComparison.OrdinalIgnoreCase))
        {
            if (args.Contains("--self-test")) return File.ReadAllText(args[0]).Contains("SELF_TEST_FAIL") ? 1 : 0;
            string dataDir = Environment.GetEnvironmentVariable("SIGNAL_ACCOUNT_DATA_DIR") ?? "";
            if (dataDir.Contains("exit-early")) return 3;
            int port = int.Parse(Environment.GetEnvironmentVariable("PORT") ?? "0");
            string cdp = Environment.GetEnvironmentVariable("SIGNAL_CDP_PORT") ?? "0";
            // 外部面板的存活探针没有账号目录，不能回落到调用者的当前目录。
            if (Path.IsPathFullyQualified(dataDir))
                File.WriteAllText(Path.Combine(dataDir, "bridge-env.txt"), Environment.GetEnvironmentVariable("SIGNAL_DEVTOOLS_FILE"));
            var listener = new TcpListener(IPAddress.Loopback, port);
            listener.Start();
            new Thread(() => Serve(listener, () => "{\"cdpPort\":" + cdp + ",\"status\":\"ready\"}")) { IsBackground = true }.Start();
            Thread.Sleep(TimeSpan.FromSeconds(120));
            return 0;
        }
        return 9;
    }
}
