using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using BeyondShell.SignalPanel;

namespace BeyondShell.SignalBridge;

// C# 原生 Signal 网页桥进程入口（替代 node.exe src/server.js）。
// 用法：BeyondShell.exe --signal-bridge --work <signalwebapp-main 目录> [--signal-panel-account=<账号名>] [--self-test]
internal static class BridgeHost
{
    internal static int Run(string[] args)
    {
        string work = null, label = "Signal 账号";
        bool selfTest = false;
        for (int i = 1; i < args.Length; i++)
        {
            string a = args[i];
            if (a == "--self-test") selfTest = true;
            else if (a.StartsWith("--work=", StringComparison.Ordinal)) work = a[7..];
            else if (a == "--work" && i + 1 < args.Length) work = args[++i];
            else if (a.StartsWith("--signal-panel-account=", StringComparison.Ordinal))
            {
                string val = a["--signal-panel-account=".Length..];
                if (!string.IsNullOrEmpty(val)) label = val;
            }
        }
        work = Path.GetFullPath(string.IsNullOrEmpty(work) ? Environment.CurrentDirectory : work);
        LoadEnvFile(Path.Combine(work, ".env"));

        int port = EnvInt("PORT", 7700);
        int cdpPort = EnvInt("SIGNAL_CDP_PORT", 9222);
        string cdpHost = Environment.GetEnvironmentVariable("SIGNAL_CDP_HOST");
        if (string.IsNullOrWhiteSpace(cdpHost)) cdpHost = null;
        string devtoolsFile = Environment.GetEnvironmentVariable("SIGNAL_DEVTOOLS_FILE") ?? "";

        var (installScript, drainScript, build) = LoadRenderedScripts(work);
        string accountDir = Environment.GetEnvironmentVariable("SIGNAL_ACCOUNT_DATA_DIR");
        Func<int> currentPort = string.IsNullOrEmpty(devtoolsFile) && string.IsNullOrEmpty(accountDir)
            ? null : () => ReadDevtoolsPort(devtoolsFile, accountDir);
        var cdp = new CdpClient(cdpHost, cdpPort, currentPort);
        using var bridge = new SignalBridge(cdp, installScript, drainScript);
        BridgeHttp http = null;
        string lanRoot = Path.GetFullPath(Path.Combine(work, "..", "lan-data", cdpPort.ToString(CultureInfo.InvariantCulture)));
        using var lan = new BridgeLan(lanRoot, work, cdpPort, port + 10000,
            (req, ct) => http.Handle(req.Peer, req.Method, req.RawUrl, req.Header, req.Body, ct, lanAuth: true));
        using var api = new BridgeLocalApi(port, bridge, work, label, build,
            () => lan.View(), (data, ct) => lan.ConfigureAsync(data, ct), ct => lan.FirewallAsync(ct));
        http = new BridgeHttp(api, work, port);

        if (selfTest)
        {
            http.DisposeAsync().AsTask().GetAwaiter().GetResult();
            Console.WriteLine("Bridge module self-test passed");
            return 0;
        }

        using var stop = new ManualResetEventSlim(false);
        void SignalStop()
        {
            try { stop.Set(); } catch (ObjectDisposedException) { }
        }
        void Cancel(object sender, ConsoleCancelEventArgs e) { e.Cancel = true; SignalStop(); }
        void Exit(object sender, EventArgs e) => SignalStop();
        Console.CancelKeyPress += Cancel;
        AppDomain.CurrentDomain.ProcessExit += Exit;
        try
        {
            try { http.Start(); }
            catch (Exception e) when (e is System.Net.HttpListenerException or InvalidOperationException)
            {
                Console.Error.WriteLine($"Signal 网页桥无法监听本机端口 {port}，请检查端口占用和权限。");
                return 2;
            }
            Console.WriteLine($"\n  Signal web app  ->  http://127.0.0.1:{port}\n");
            Console.WriteLine($"  Bridging to Signal Desktop CDP on port {cdpPort} ...");
            using var loginWindow = BridgeLoginWindow.StartForBridge(bridge, work);

            _ = Task.Run(async () =>
            {
                try { await lan.InitializeAsync(); }
                catch (Exception ex) { Console.Error.WriteLine("LAN initialization failed: " + ex.GetType().Name); }
            });
            bridge.StatusChanged += s => Console.WriteLine("  [bridge] status: " + s);
            _ = Task.Run(async () =>
            {
                try { await bridge.Start(); }
                catch (Exception ex) { Console.Error.WriteLine("  [bridge] failed to start: " + ex.GetType().Name); }
            });

            stop.Wait();
            return 0;
        }
        finally
        {
            Console.CancelKeyPress -= Cancel;
            AppDomain.CurrentDomain.ProcessExit -= Exit;
            lan.Dispose();
            bridge.Stop();
            try { http.DisposeAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(3)).GetAwaiter().GetResult(); }
            catch (Exception e) { Console.Error.WriteLine("Bridge shutdown: " + e.GetType().Name); }
        }
    }

    internal static (string Install, string Drain, string Build) LoadRenderedScripts(string work)
    {
        string rendered = Path.Combine(work, "src", "page-api.rendered.json");
        if (!File.Exists(rendered))
            throw new FileNotFoundException("缺少预编译的页面脚本 src/page-api.rendered.json，请更新网页桥包", rendered);
        var doc = JsonNode.Parse(File.ReadAllText(rendered, Encoding.UTF8)) as JsonObject
            ?? throw new InvalidDataException("page-api.rendered.json 格式无效");
        string install = doc["install"]?.ToString() ?? "";
        string drain = doc["drain"]?.ToString() ?? "";
        string build = doc["build"]?.ToString() ?? "";
        if (string.IsNullOrEmpty(install) || string.IsNullOrEmpty(drain))
            throw new InvalidDataException("page-api.rendered.json 缺少 install/drain 脚本");
        if (string.IsNullOrEmpty(build))
        {
            string buildInfo = Path.Combine(work, "public", "build-info.js");
            if (File.Exists(buildInfo))
            {
                var m = Regex.Match(File.ReadAllText(buildInfo, Encoding.UTF8), @"export\s+const\s+BUILD\s*=\s*'([^']+)'");
                if (m.Success) build = m.Groups[1].Value;
            }
        }
        return (install, drain, build);
    }

    // The stable account number is not a substitute for the live listener during restart.
    internal static int ReadDevtoolsPort(string path, string accountDir,
        Func<int,IReadOnlyCollection<int>> listeners = null, Func<int,string,bool> owns = null)
    {
        try
        {
            if (string.IsNullOrEmpty(path)) return 0;
            var full = Path.GetFullPath(path);
            var dir = Path.GetFullPath(string.IsNullOrEmpty(accountDir) ? Path.GetDirectoryName(full) : accountDir);
            if (!string.Equals(full, Path.Combine(dir,"DevToolsActivePort"), StringComparison.OrdinalIgnoreCase)) return 0;
            int port = SignalDebugPort.Read(dir);
            if (port == 0) return 0;
            var pids = (listeners ?? PanelNet.ListenerPids)(port);
            if (pids.Count != 1) return 0;
            int pid = pids.First();
            if (pid <= 0 || !(owns ?? OwnsListener)(pid,dir)) return 0;
            return port;
        }
        catch { return 0; }
    }

    static bool OwnsListener(int pid,string dir)
    {
        string command = W.CommandLineOf((uint)pid);
        return SignalProcessMatch.IsAccountProcess(Path.GetFileName(W.ProcessImage((uint)pid)),command,dir)
            && !SignalProcessMatch.IsHelper(command);
    }

    static int EnvInt(string name, int fallback) =>
        int.TryParse(Environment.GetEnvironmentVariable(name), NumberStyles.Integer, CultureInfo.InvariantCulture, out int v) && v > 0 ? v : fallback;

    static void LoadEnvFile(string path)
    {
        if (!File.Exists(path)) return;
        try
        {
            foreach (string raw in File.ReadLines(path, Encoding.UTF8))
            {
                string line = raw.Trim();
                if (line.Length == 0 || line[0] == '#') continue;
                if (line.StartsWith("export ", StringComparison.Ordinal)) line = line[7..].TrimStart();
                int eq = line.IndexOf('=');
                if (eq <= 0) continue;
                string key = line[..eq].Trim();
                string val = line[(eq + 1)..].Trim().Trim('"', '\'');
                if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(key)))
                    Environment.SetEnvironmentVariable(key, val);
            }
        }
        catch { }
    }
}
