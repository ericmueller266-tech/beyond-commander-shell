using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;

internal static class TestProcess
{
    public static (int code, string stdout, string stderr) Run(ProcessStartInfo psi, string input = null, int timeoutMs = 120000)
    {
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = psi.RedirectStandardError = true;
        psi.RedirectStandardInput = input != null;
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("Test process did not start");
        var stdout = p.StandardOutput.ReadToEndAsync();
        var stderr = p.StandardError.ReadToEndAsync();
        async Task Feed()
        {
            if (input == null) return;
            await using var stream = p.StandardInput.BaseStream;
            await stream.WriteAsync(Encoding.UTF8.GetBytes(input)).ConfigureAwait(false);
        }
        try
        {
            Task.WhenAll(stdout, stderr, Feed(), p.WaitForExitAsync())
                .WaitAsync(TimeSpan.FromMilliseconds(timeoutMs)).GetAwaiter().GetResult();
            return (p.ExitCode, stdout.Result, stderr.Result);
        }
        catch (TimeoutException ex)
        {
            try { if (!p.HasExited) p.Kill(true); } catch (InvalidOperationException) { }
            if (!p.WaitForExit(5000)) throw new InvalidOperationException("Test child failed to exit", ex);
            throw new TimeoutException($"Timed out after {timeoutMs}ms: {Path.GetFileName(psi.FileName)}", ex);
        }
    }
}

internal static class StabilityTests
{
    public static void Run()
    {
        EventTests.Run().GetAwaiter().GetResult();
        MediaTests.Run().GetAwaiter().GetResult();
        var root = Directory.CreateTempSubdirectory("panel-note-test-");
        try
        {
            string file = Path.Combine(root.FullName, "notes.json");
            Parallel.For(0, 48, new ParallelOptions { MaxDegreeOfParallelism = 8 }, i =>
            {
                LocalNotesStore.WriteNotes(file, new JsonObject { ["writer"] = i.ToString(), ["value"] = new string((char)('A' + i), 2048) });
            });
            var snapshot = LocalNotesStore.ReadNotes(file);
            int writer = int.Parse((string)snapshot["writer"]);
            if ((string)snapshot["value"] != new string((char)('A' + writer), 2048) || root.GetFiles().Length != 1)
                throw new Exception("Incomplete concurrent note snapshot or temp file left");
            Console.WriteLine("PASS concurrent note writes");
            LibraryTests.Run(root.FullName).GetAwaiter().GetResult();
            LocalInfoTests.Run().GetAwaiter().GetResult();
            ModelTests.Run().GetAwaiter().GetResult();
            LinkTests.Run().GetAwaiter().GetResult();
            if (BridgeAttachmentWriter.NativeUpgradeBinding("await fn({ type: 'outgoing', note: '}', conversationId: c, attachments: a })") != "fn" ||
                BridgeAttachmentWriter.NativeUpgradeBinding("await a({type:'outgoing',conversationId:1,attachments:[]});await b({type:'outgoing',conversationId:1,attachments:[]})") != null ||
                BridgeAttachmentWriter.NativeWriterBinding("{ writeNewAttachmentData: w1 }") != "w1" ||
                BridgeAttachmentWriter.NativeWriterReference("{ writeNewAttachmentData: mod.io.write }") is not { Binding: "mod", Properties: ["io", "write"] } ||
                BridgeAttachmentWriter.NativeWriterReference("{ writeNewAttachmentData: this.write }") != null ||
                BridgeAttachmentWriter.NativeWriterReference("{ writeNewAttachmentData: a.__proto__.b }") != null)
                throw new Exception("BridgeAttachmentWriter binding extraction failed");
            Console.WriteLine("PASS attachment writer binding extraction");
        }
        finally { root.Delete(true); }

        ProcessStartInfo Child(string mode)
        {
            var psi = new ProcessStartInfo(Environment.ProcessPath);
            if (Path.GetFileNameWithoutExtension(psi.FileName).Equals("dotnet", StringComparison.OrdinalIgnoreCase))
                psi.ArgumentList.Add(typeof(StabilityTests).Assembly.Location);
            psi.ArgumentList.Add(mode);
            return psi;
        }
        var flood = TestProcess.Run(Child("--test-flood"));
        if (flood.code != 0 || flood.stdout.Length != 262144 || flood.stderr.Length != 262144)
            throw new Exception("Incomplete child output");
        Console.WriteLine("PASS parallel pipe drain");
        try { TestProcess.Run(Child("--test-hang"), timeoutMs: 1000); }
        catch (TimeoutException) { Console.WriteLine("PASS child timeout"); return; }
        throw new Exception("Test child should time out");
    }
}
