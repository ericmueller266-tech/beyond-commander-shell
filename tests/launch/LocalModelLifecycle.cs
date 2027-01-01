using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
    static void RunModelFixture()
    {
        // 卸载会递归删除程序旁的 LocalHY，测试进程必须拥有独立的空目录。
        var dir = Directory.CreateTempSubdirectory("model-lifecycle-");
        try
        {
            foreach (string file in Directory.EnumerateFiles(AppContext.BaseDirectory))
                if (Path.GetFileName(file).StartsWith("LaunchSmoke.", StringComparison.OrdinalIgnoreCase) ||
                    Path.GetFileName(file).StartsWith("Microsoft.Web.WebView2.", StringComparison.OrdinalIgnoreCase))
                    File.Copy(file, Path.Combine(dir.FullName, Path.GetFileName(file)));
            using var child = Process.Start(new ProcessStartInfo(Path.Combine(dir.FullName, "LaunchSmoke.exe"))
            {
                UseShellExecute = false, WorkingDirectory = dir.FullName,
                ArgumentList = { "--model-fixture", dir.FullName }
            });
            if (!child.WaitForExit(30000)) { child.Kill(true); child.WaitForExit(); throw new TimeoutException("model fixture"); }
            if (child.ExitCode != 0) throw new Exception("local model lifecycle regression");
        }
        finally { dir.Delete(true); }
    }

    static async Task CheckModelLifecycle(string root)
    {
        if (ROOT != root || !Path.GetFileName(root).StartsWith("model-lifecycle-", StringComparison.Ordinal) ||
            Directory.Exists(HY_DIR)) throw new Exception("expected an empty isolated model fixture");
        // 仅用文件名和逻辑长度满足安装检查，不下载程序或模型。运行文件为空，不能执行。
        Directory.CreateDirectory(HY_RUNTIME);
        foreach (string file in HY_RUNTIME_DLLS.Append("llama-server.exe"))
            File.WriteAllBytes(Path.Combine(HY_RUNTIME, file), Array.Empty<byte>());
        using (var model = File.Create(Path.Combine(HY_DIR, HY_Q4))) model.SetLength(HY_Q4_MIN);
        var errors = new List<string>();
        // 持有端口但不监听，保证不会连接机器上的其他服务。
        using (var reserved = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp))
        {
            reserved.ExclusiveAddressUse = true;
            reserved.Bind(new IPEndPoint(IPAddress.Loopback, HY_PORT));
            var probe = hyStart();
            if (probe.IsCompleted || !hy.starting) throw new Exception("missing pending port probe");
            quitting = true;
            hyStop();
            await probe;
            quitting = false;
            if (File.Exists(Path.Combine(HY_DIR, "server.log")) || hy.starting || hy.child != null)
                errors.Add("attempted startup after shutdown during port probe");
        }
        using var timeout = new CancellationTokenSource(10000);
        var listener = new TcpListener(IPAddress.Loopback, HY_PORT) { ExclusiveAddressUse = true };
        listener.Start();
        try
        {
            foreach (bool remove in new[] { false, true })
            {
                var startup = hyStart();
                using var probe = await listener.AcceptTcpClientAsync(timeout.Token);
                using var check = await listener.AcceptTcpClientAsync(timeout.Token);
                var stream = check.GetStream();
                using var reader = new StreamReader(stream);
                if (await reader.ReadLineAsync(timeout.Token) != "GET /health HTTP/1.1")
                    throw new Exception("unexpected model health request");
                while (await reader.ReadLineAsync(timeout.Token) is { Length: > 0 }) { }
                Task removal = Task.CompletedTask;
                if (remove)
                {
                    removal = hyRemove();
                    var duplicate = hyRemove();
                    if (!duplicate.IsCompleted) errors.Add("concurrent removals accepted");
                    removal = Task.WhenAll(removal, duplicate);
                }
                await stream.WriteAsync(Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 15\r\n\r\n{\"status\":\"ok\"}"), timeout.Token);
                await Task.WhenAll(startup, removal);
                if (!remove && !hy.running) throw new Exception("live model health not accepted");
                if (remove && (hy.running || hy.starting || hy.installed || Directory.Exists(HY_DIR)))
                    errors.Add("late health response revived removed model");
                hyStop();
            }
        }
        finally { listener.Stop(); }
        if (errors.Count > 0) throw new Exception(string.Join(", ", errors));
        Console.WriteLine("PASS local model shutdown during probe, normal health and removal during pending health");
    }
}
