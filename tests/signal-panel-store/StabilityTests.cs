using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;
using BeyondShell.SignalPanel;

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
    static async Task CheckQueueCancellation()
    {
        var slots = new TranslationQueue.PrioritySlots(1);
        await slots.WaitAsync(false, default);
        var first = slots.WaitAsync(false, default);
        using var stop = new CancellationTokenSource();
        var waiting = Enumerable.Range(0, 1000).Select(i => slots.WaitAsync(i % 2 == 0, stop.Token)).ToArray();
        var second = slots.WaitAsync(false, default);
        var manual = slots.WaitAsync(true, default);
        if (slots.Pending != waiting.Length + 3) throw new Exception("Translation waiters missing before cancellation");
        stop.Cancel();
        try { await Task.WhenAll(waiting).WaitAsync(TimeSpan.FromSeconds(5)); }
        catch (OperationCanceledException) { }
        if (waiting.Any(t => !t.IsCanceled) || slots.Pending != 3)
            throw new Exception($"Translation waiters after cancellation: {slots.Pending} (expected 3)");
        foreach (var next in new[] { manual, first, second })
        {
            if (next.IsCompleted) throw new Exception("A cancelled waiter released a live slot");
            slots.Release();
            await next.WaitAsync(TimeSpan.FromSeconds(2));
        }
        slots.Release();
        if (slots.Pending != 0) throw new Exception("Translation queue did not drain");
        Console.WriteLine("PASS 1000 cancelled translations unlinked while busy, manual priority and FIFO preserved");
    }

    static async Task CheckCurrentSystemProxy()
    {
        using var first = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        using var next = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        using var origin = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        first.Start();
        next.Start();
        origin.Start();
        var sample = new Uri($"http://sample.invalid:{((System.Net.IPEndPoint)origin.LocalEndpoint).Port}/sample");
        var settings = new System.Net.WebProxy("http://127.0.0.1:7897");
        var policy = new BeyondShell.CurrentSystemProxy.Policy(AutoDetect:true, Server:null);
        var route = new BeyondShell.CurrentSystemProxy(settings, () => policy);
        if (route.GetProxy(sample) != null || !route.IsBypassed(sample))
            throw new Exception("AutoDetect retained a disabled loopback proxy");
        // Route the synthetic origin and both proxy endpoints to local listeners.
        using var client = new HttpClient(new SocketsHttpHandler {
            Proxy = route, AllowAutoRedirect = false,
            ConnectCallback = async (context, ct) => {
                var socket = new System.Net.Sockets.Socket(System.Net.Sockets.SocketType.Stream,System.Net.Sockets.ProtocolType.Tcp);
                try {
                    await socket.ConnectAsync(System.Net.IPAddress.Loopback, context.DnsEndPoint.Port, ct);
                    return new System.Net.Sockets.NetworkStream(socket, ownsSocket:true);
                } catch { socket.Dispose(); throw; }
            }
        })
            { Timeout = TimeSpan.FromSeconds(5) };

        async Task Expect(System.Net.Sockets.TcpListener expected, string label)
        {
            using var stop = new CancellationTokenSource(5500);
            var pending = client.GetStringAsync(sample, stop.Token);
            using var socket = await expected.AcceptTcpClientAsync(stop.Token);
            using var stream = socket.GetStream();
            using var reader = new StreamReader(stream);
            while (await reader.ReadLineAsync(stop.Token) is { Length: > 0 }) { }
            await stream.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {label.Length}\r\n\r\n{label}"), stop.Token);
            if (await pending != label || origin.Pending() || first.Pending() || (next.Server.IsBound && next.Pending()))
                throw new Exception("unexpected translation route: " + label);
        }

        await Expect(origin, "direct");
        policy = new(true, first.LocalEndpoint.ToString());
        await Expect(first, "proxyA");
        policy = new(true, $"http={next.LocalEndpoint};https={first.LocalEndpoint}");
        if (route.GetProxy(new Uri("https://example.invalid"))?.Authority != first.LocalEndpoint.ToString())
            throw new Exception("HTTPS proxy selection failed");
        await Expect(next, "proxyB");
        next.Stop();
        try { await client.GetStringAsync(sample); throw new Exception("dead proxy accepted"); }
        catch (HttpRequestException) { if (origin.Pending()) throw new Exception("failed proxy leaked to origin"); }

        var destination = new Uri("https://example.invalid/translate");
        policy = new(true, null);
        await Expect(origin, "disabled");
        policy = new(true, "socks=127.0.0.1:1080", Bypass:"<local>;*.example.invalid");
        if (!route.IsBypassed(new Uri("http://intranet")) || !route.IsBypassed(new Uri("http://localhost")) ||
            !route.IsBypassed(new Uri("http://127.0.0.1")) || !route.IsBypassed(new Uri("https://api.example.invalid")) ||
            route.GetProxy(destination) != new Uri("socks5://127.0.0.1:1080"))
            throw new Exception("local, wildcard or SOCKS proxy selection failed");
        policy = new(true, null, "https://pac.invalid/script");
        if (route.GetProxy(destination) != settings.Address) throw new Exception("PAC route lost");
        settings.Address = new Uri("http://proxy.invalid");
        policy = new(true, null);
        if (route.GetProxy(destination) != settings.Address) throw new Exception("remote proxy lost");
        foreach (string key in new[] { "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY" })
            if (!BeyondShell.CurrentSystemProxy.HasEnvironmentProxy(k => k == key ? "socks5://proxy.invalid" : null))
                throw new Exception("environment route ignored");
        if (BeyondShell.CurrentSystemProxy.HasEnvironmentProxy(_ => null)) throw new Exception("unexpected environment proxy");
        if (OperatingSystem.IsWindows()) _ = BeyondShell.CurrentSystemProxy.ReadWindowsPolicy();
        Console.WriteLine("PASS translation proxy enable, disable, address change, bypass and environment settings");
    }

    static void CheckAccountEncoding()
    {
        var temp = Directory.CreateTempSubdirectory("panel-encoding-");
        try
        {
            var store = new PanelStore(temp.CreateSubdirectory("panel").FullName,temp.CreateSubdirectory("data").FullName);
            string file = store.ConfigPath, backup = file + ".last-good";
            JsonObject Row(int n) => new() { ["name"]="Account"+n, ["dataDir"]=Directory.CreateDirectory(Path.Combine(store.DataRoot,"Account"+n)).FullName, ["note"]="sample" };
            var rows = new JsonArray(Row(2),Row(3));
            foreach (bool bom in new[]{false,true})
            {
                store.SaveAccounts(rows);
                byte[] good=File.ReadAllBytes(backup);
                byte[] bad=new UTF8Encoding(bom).GetPreamble().Concat(good).ToArray();
                int offset=bad.AsSpan().IndexOf("sample"u8);
                if(offset<0) throw new Exception("Missing encoding fixture");
                bad[offset]=0xff;
                File.WriteAllBytes(file,bad);
                bool edited=false,rejected=false;
                try { store.MutateAccounts(items=>{edited=true;items[1]["note"]="changed";}); }
                catch (PanelStoreException) { rejected=true; }
                bool intact=File.ReadAllBytes(file).SequenceEqual(bad) && File.ReadAllBytes(backup).SequenceEqual(good);
                string target=Path.Combine(temp.FullName,"moved"), pointer=Path.Combine(temp.FullName,"pointer.json");
                File.WriteAllBytes(file,bad);
                bool blocked=false;
                try { StorageMigration.Run(store.Root,store.DataRoot,target,pointer,Path.Combine(temp.FullName,"launcher"),false); }
                catch (PanelStoreException) { blocked=!File.Exists(pointer) && !Directory.Exists(target); }
                File.Delete(file);
                File.WriteAllBytes(backup,bad);
                bool refused=false;
                try { store.GetAccounts(); }
                catch (PanelStoreException) { refused=!File.Exists(file) && File.ReadAllBytes(backup).SequenceEqual(bad); }
                Console.WriteLine($"account encoding bom={bom} edited={edited} preserved={intact} migrationBlocked={blocked} recoveryBlocked={refused}");
                if (edited || !rejected || !intact || !blocked || !refused) throw new Exception("Unsafe account encoding");
                File.WriteAllBytes(backup,new UTF8Encoding(bom).GetPreamble().Concat(good).ToArray());
                if(!JsonNode.DeepEquals(store.GetAccounts(),rows)) throw new Exception("Valid account encoding recovery failed");
            }
            rows[0]["note"]="中文";
            store.SaveAccounts(rows);
            var complete=File.ReadAllBytes(backup);
            int cut=complete.AsSpan().IndexOf("中文"u8);
            if (cut<1) throw new Exception("Missing split character fixture");
            foreach(int kept in new[]{1,2})
            {
                var fragment=complete[..(cut+kept)];
                var changed=(byte[])fragment.Clone();
                changed[0]=(byte)' ';
                File.WriteAllBytes(file,changed);
                bool stopped=false;
                try { store.GetAccounts(); } catch(PanelStoreException) { stopped=true; }
                if(!stopped || !File.ReadAllBytes(file).SequenceEqual(changed) || !File.ReadAllBytes(backup).SequenceEqual(complete))
                    throw new Exception("Different account prefix must not be overwritten");
                File.WriteAllBytes(file,fragment);
                var recovered=store.GetAccounts();
                if(!JsonNode.DeepEquals(recovered,rows) || !JsonNode.DeepEquals(new PanelStore(store.Root,store.DataRoot).GetAccounts(),rows) ||
                    !File.ReadAllBytes(backup).SequenceEqual(complete) ||
                    !Directory.EnumerateFiles(store.Root,"accounts.json.broken-*").Any(p=>File.ReadAllBytes(p).SequenceEqual(fragment)))
                    throw new Exception("Exact truncated account prefix must be preserved and recovered");
            }
            Console.WriteLine("PASS account encoding preserves primary and backup on invalid input and recovers exact split prefixes");
        }
        finally {temp.Delete(true);}
    }

    static void CheckProfileOwnership()
    {
        var root = Directory.CreateTempSubdirectory("panel-ownership-");
        try
        {
            string Dir(string name) => root.CreateSubdirectory(name).FullName;
            var store = new PanelStore(Dir("panel"), Dir("managed"));
            var external = Dir("external");
            var managed = Dir(Path.Combine("managed", "Account3"));
            foreach (var dir in new[] { external, managed })
                File.WriteAllText(Path.Combine(dir, "config.json"), "{}");
            var backup = store.ConfigPath + ".last-good";
            JsonObject Profile(string name, string dir, bool imported = true) =>
                new() { ["name"] = name, ["dataDir"] = dir, ["imported"] = imported };
            JsonArray Valid() => new(Profile("Account2", external), Profile("Account3", managed, false));
            var accepted = new List<string>();
            void Reject(string label, Action operation)
            {
                byte[] Read(string path) => File.Exists(path) ? File.ReadAllBytes(path) : null;
                var main = Read(store.ConfigPath);
                var copy = Read(backup);
                try { operation(); }
                catch (PanelStoreException)
                {
                    if (EqualsBytes(main, Read(store.ConfigPath)) && EqualsBytes(copy, Read(backup))) return;
                }
                accepted.Add(label);
            }
            static bool EqualsBytes(byte[] a, byte[] b) => a == null ? b == null : b != null && a.SequenceEqual(b);
            JsonArray Shared(string field)
            {
                var rows = Valid();
                for (int i = 0; i < rows.Count; i++)
                {
                    rows[i]["cdpPort"] = 9302 + i;
                    rows[i]["webPort"] = 7802 + i;
                }
                rows[1][field] = rows[0][field].DeepClone();
                return rows;
            }
            foreach (var (label, conflict) in new (string, JsonArray)[] {
                ("shared storage number", Shared("cdpPort")),
                ("shared web port", Shared("webPort")),
                ("same directory", new(Profile("Account2", external), Profile("Account3", external + "\\"))),
                ("same name", new(Profile("Account3", external), Profile("account3", managed, false))),
                ("managed import", new(Profile("Account2", managed))),
                ("nested child first", new(Profile("Account4", Dir(Path.Combine("external", "child"))), Profile("Account2", external))),
                ("nested parent first", new(Profile("Account2", external), Profile("Account4", Path.Combine(external.ToUpperInvariant(), "child"))))
            })
            {
                File.Delete(store.ConfigPath);
                PanelStore.WriteJsonList(backup, conflict);
                Reject("restore " + label, () => store.GetAccounts());
                PanelStore.WriteJsonList(store.ConfigPath, conflict);
                PanelStore.WriteJsonList(backup, Valid());
                Reject("primary " + label, () => store.GetAccounts());
                store.SaveAccounts(Valid());
                Reject("write " + label, () => store.SaveAccounts(conflict));
            }
            store.SaveAccounts(Valid());
            Reject("invalid mutation", () => store.MutateAccounts(rows => rows.Add(new JsonObject())));
            File.Delete(store.ConfigPath);
            if (!JsonNode.DeepEquals(store.GetAccounts(), Valid())) throw new Exception("Independent profiles were not restored");
            if (accepted.Count != 0) throw new Exception("Unsafe profile operations: " + string.Join(", ", accepted));
            Console.WriteLine("PASS account names and directories isolated on read, write and recovery");
            Console.WriteLine("PASS separate account numbers and web ports on read, write and recovery");
        }
        finally { root.Delete(true); }
    }

    static void CheckNestedAccountDelete()
    {
        var root = Directory.CreateTempSubdirectory("panel-cleanup-");
        try
        {
            var panel = root.CreateSubdirectory("panel").FullName;
            var data = root.CreateSubdirectory("data").FullName;
            var dir = Path.Combine(data, "Account2");
            var child = Directory.CreateDirectory(Path.Combine(dir, "nested")).FullName;
            var marker = Path.Combine(child, "config.json");
            File.WriteAllText(marker, "{}");
            JsonObject Row(string name, string path, int n) => new() {
                ["name"] = name, ["dataDir"] = path, ["cdpPort"] = 9300 + n, ["webPort"] = 7800 + n
            };
            var config = Path.Combine(panel, "accounts.json");
            var ledger = Path.Combine(panel, "deleted-accounts.json");
            var rows = new JsonArray(Row("Account2", dir, 2), Row("Account3", child, 3));
            PanelStore.WriteJsonList(config, rows);
            bool rejected = false;
            try { AccountDataDelete.Run(panel, data, "Account2", "Account2"); }
            catch (PanelStoreException) { rejected = true; }
            if (!rejected || !File.Exists(marker) || File.Exists(ledger))
                throw new Exception($"Nested account must survive cleanup: rejected={rejected}, retained={File.Exists(marker)}, retired={File.Exists(ledger)}");
            var locator = Path.Combine(root.FullName, "location.json");
            var destination = Path.Combine(root.FullName, "target");
            rejected = false;
            try { StorageMigration.Run(panel, data, destination, locator, root.CreateSubdirectory("launcher").FullName, true); }
            catch (PanelStoreException) { rejected = true; }
            if (!rejected || !File.Exists(marker) || Directory.Exists(destination) || File.Exists(locator))
                throw new Exception("Migration adopted nested profiles");
            // Account20 is a sibling of Account2 even though their names share a prefix.
            var sibling = Path.Combine(data, "Account20");
            Directory.Move(child, sibling);
            PanelStore.WriteJsonList(config, new JsonArray(Row("Account2", dir, 2), Row("Account20", sibling, 20)));
            AccountDataDelete.Run(panel, data, "Account2", "Account2");
            if (Directory.Exists(dir) || !File.Exists(Path.Combine(sibling, "config.json")) || !File.Exists(ledger))
                throw new Exception("Independent sibling cleanup failed");
            Console.WriteLine("PASS nested profile survives account cleanup without retirement");
        }
        finally { root.Delete(true); }
    }

    static void CheckAmbiguousSnapshots()
    {
        var root = Directory.CreateTempSubdirectory("bridge-snapshots-");
        try
        {
            var contacts = new ContactStore(root.FullName);
            string path = contacts.FileFor("legacy"), target = contacts.FileFor("aci:current");
            var failures = new List<string>();
            void Reject(string label, string file, string raw, Action operation, string created = null)
            {
                byte[] before = Encoding.UTF8.GetBytes(raw);
                File.WriteAllBytes(file, before);
                bool refused = false;
                try { operation(); } catch (BridgeHttpException) { refused = true; }
                bool changed = !File.ReadAllBytes(file).SequenceEqual(before);
                bool copied = created != null && File.Exists(created);
                if (!refused || changed || copied)
                    failures.Add($"{label} refused={refused} changed={changed} copied={copied}");
            }
            const string row = """{"revision":1,"fields":{},"records":[{"id":"a","time":1,"content":"keep"}],"rec\u006frds":[]}""";
            const string field = """{"revision":1,"fields":{"name":"keep","name":""},"records":[]}""";
            const string valid = """{"revision":1,"fields":{"name":"ok"},"records":[{"id":"a","time":1,"content":"a"},{"id":"b","time":2,"content":"b"}]}""";
            Reject("records", path, row, () => contacts.Write("legacy", contacts.Read("legacy")));
            Reject("field", path, field, () => contacts.Write("legacy", contacts.Read("legacy")));
            Reject("adopt", path, row, () => contacts.Adopt("aci:current", "legacy"), target);
            string legacy = Path.Combine(root.FullName, "notes.json");
            var notes = new LocalNotesStore(legacy, root.FullName);
            Reject("notes", legacy, """{"a":"keep","a":""}""", () => notes.Set("a", "new"), notes.FileFor("a"));
            Reject("header", notes.FileFor("b"), "{\"version\":2,\"version\":1,\"preview\":\"\"}\nkeep", () => notes.Set("b", "new"));
            if (failures.Count > 0) throw new Exception("Ambiguous snapshots: " + string.Join(", ", failures));
            File.WriteAllText(path, valid);
            contacts.Adopt("aci:current", "legacy");
            var saved = contacts.Write("aci:current", contacts.Read("aci:current"));
            if (saved["records"].AsArray().Count != 2 || (string)saved["fields"]["name"] != "ok" ||
                (double)saved["revision"] != 2 || File.ReadAllText(path) != valid)
                throw new Exception("Valid contact recovery failed");
            File.WriteAllText(legacy, """{"a":"restored"}""");
            string text = new string('a', 79) + "😀";
            if (!notes.TrySet("a", text, true, "restored") || notes.Read("a") != text ||
                notes.Read("a", true) != LocalNotesStore.NotePreview(text) ||
                (string)JsCompat.Parse("""{"a":"old","a":"last"}""")["a"] != "last")
                throw new Exception("Valid note recovery or JS compatibility failed");
            Console.WriteLine("PASS ambiguous contact and note snapshots keep original bytes, valid recovery and JS semantics");
        }
        finally { root.Delete(true); }
    }

    static void CheckRecoveredAccountData()
    {
        var root = Directory.CreateTempSubdirectory("bridge-recovery-");
        try
        {
            var store = new PanelStore(root.CreateSubdirectory("panel").FullName, root.CreateSubdirectory("profiles").FullName);
            var places = new PanelPlaces { Here = root.FullName, Root = store.Root, UseSystem = false, Env = _ => null,
                UserProfile = root.FullName, LocalAppData = root.FullName };
            var panel = new PanelApp(store, places);
            var failures = new List<string>();
            foreach (string kind in new[] { "contacts-v1", "notes-v2", "translation-vault", "results", "lan-data" })
            {
                store.SaveAccounts(new JsonArray());
                var backup = File.ReadAllBytes(store.ConfigPath + ".last-good");
                string oldName = panel.NewAccount();
                int oldId = (int)store.GetAccounts().Single()["cdpPort"];
                string Base(int id) => kind switch
                {
                    "contacts-v1" or "notes-v2" => Path.Combine(store.Work, kind, id.ToString()),
                    "results" => Path.Combine(store.Root, "transcription-data", kind, id.ToString()),
                    _ => Path.Combine(store.Root, kind, id.ToString())
                };
                string dir = Directory.CreateDirectory(Base(oldId)).FullName;
                if (kind == "contacts-v1")
                    new ContactStore(dir).Write("aci:shared", JsCompat.Parse("""{"revision":0,"fields":{"name":"prior"},"records":[]}"""));
                if (kind == "notes-v2")
                    new LocalNotesStore(Path.Combine(store.Work, "notes.json"), dir).Set("cid", "prior");
                string marker = Path.Combine(dir, "marker");
                File.WriteAllText(marker, "keep");
                // The backup may predate the last successful primary write.
                File.WriteAllBytes(store.ConfigPath + ".last-good", backup);
                File.Delete(store.ConfigPath);
                string nextName = panel.NewAccount(desktopOnly: true);
                int nextId = (int)store.GetAccounts().Single()["cdpPort"];
                bool exposed = kind switch
                {
                    "contacts-v1" => (string)new ContactStore(Base(nextId)).Read("aci:shared")["fields"]["name"] == "prior",
                    "notes-v2" => new LocalNotesStore(Path.Combine(store.Work, "notes.json"), Base(nextId)).Read("cid") == "prior",
                    _ => File.Exists(Path.Combine(Base(nextId), "marker"))
                };
                if (oldName == nextName || oldId == nextId || exposed || File.ReadAllText(marker) != "keep")
                    failures.Add($"{kind} reused={oldId == nextId} exposed={exposed}");
                Directory.Move(dir, Path.Combine(root.FullName, "saved-" + kind));
            }
            if (failures.Count > 0) throw new Exception("Recovered identity: " + string.Join(", ", failures));
            Console.WriteLine("PASS recovered account list never assigns retained bridge data to a new account");
        }
        finally { root.Delete(true); }
    }

    static void CheckBridgeIdentity()
    {
        var root = Directory.CreateTempSubdirectory("bridge-identity-");
        try
        {
            var runner = new AccountRunner(new PanelStore(root.FullName, root.FullName),
                new PanelPlaces { Here=root.FullName, Root=root.FullName, UseSystem=false, Env=_=>null });
            int reached = 0;
            runner.FindSignal = () => { reached++; return null; };
            bool Refused(JsonNode id)
            {
                var row = new JsonObject { ["name"]="Account3", ["dataDir"]=root.FullName, ["webPort"]=7803, ["cdpPort"]=id };
                try { runner.StartOne(row).GetAwaiter().GetResult(); }
                catch (PanelStoreException ex) { return ex.PublicMessage == "账号资料编号无效，请核对后重试。"; }
                throw new Exception("Unexpected account launch");
            }
            int rejected = new JsonNode[] { null, 0, -1, "broken", 65536, 9222.5, "9223.2" }.Count(Refused);
            Console.WriteLine($"Bridge identity rejected={rejected} reached={reached}");
            if (rejected != 7 || reached != 0) throw new Exception("Invalid profile reached client selection");
            if (Refused(9222) || Refused("9223") || reached != 2) throw new Exception("Legacy account unavailable");
            Console.WriteLine("PASS bridge identity checked before client selection, valid legacy ids preserved");
        }
        finally { root.Delete(true); }
    }

    public static void Run()
    {
        CheckBridgeIdentity();
        BridgeDiffTests.CheckRequestIdioms().GetAwaiter().GetResult();
        CheckRecoveredAccountData();
        CheckAmbiguousSnapshots();
        CheckNestedAccountDelete();
        CheckProfileOwnership();
        CheckAccountEncoding();
        CheckQueueCancellation().GetAwaiter().GetResult();
        BridgeDiffTests.CheckTruncatedTranslations().GetAwaiter().GetResult();
        CheckCurrentSystemProxy().GetAwaiter().GetResult();
        using (var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0))
        {
            listener.Start();
            int port = ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
            var serve = Task.Run(async () =>
            {
                using var slow = await listener.AcceptTcpClientAsync();
                await Task.Delay(1300);
                using var retry = await listener.AcceptTcpClientAsync();
                using var stream = retry.GetStream();
                using var reader = new StreamReader(stream);
                while (await reader.ReadLineAsync() is { Length: > 0 }) { }
                string body = "{\"cdpPort\":9302,\"status\":\"ready\"}";
                await stream.WriteAsync(Encoding.ASCII.GetBytes($"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: {body.Length}\r\n\r\n{body}"));
            });
            var status = new BridgeStatusReader();
            if (status.Read(9302, port) != "ready" || !serve.Wait(3000)) throw new Exception("Slow healthy bridge was lost");
            if (status.Interpret("{\"cdpPort\":9303,\"status\":\"ready\"}",9302,port) != "disconnected")
                throw new Exception("Wrong account reused");
            Console.WriteLine("PASS slow bridge retry and account isolation");
        }
        EventTests.Run().GetAwaiter().GetResult();
        MediaTests.Run().GetAwaiter().GetResult();
        var root = Directory.CreateTempSubdirectory("panel-note-test-");
        try
        {
            string file = Path.Combine(root.FullName, "notes.json");
            var notes = new LocalNotesStore(file,root.FullName);
            string final = notes.FileFor("a"), abandoned = final + ".2147483647." + Guid.NewGuid() + ".tmp";
            string recent = final + ".2147483647." + Guid.NewGuid() + ".tmp";
            File.WriteAllText(final,"ok");
            File.WriteAllText(abandoned,"old");
            File.WriteAllText(recent,"new");
            File.SetLastWriteTimeUtc(abandoned, DateTime.UtcNow.AddDays(-2));
            _ = new LocalNotesStore(file,root.FullName);
            if (File.Exists(abandoned) || !File.Exists(recent) || File.ReadAllText(final)!="ok") throw new Exception("Unsafe temp cleanup");
            File.Delete(final);
            File.Delete(recent);
            Console.WriteLine("PASS abandoned note cleanup preserves current writes");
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
            LanTests.CheckEventDeadline().GetAwaiter().GetResult();
            foreach (var bad in new[] { "{", "[]", "null", """{"username":"a","username":"b"}""" })
            {
                using var body = new MemoryStream(Encoding.UTF8.GetBytes(bad));
                if (BridgeLan.ParseLogin(body).Error != "请求无法处理") throw new Exception("Malformed login input accepted");
            }
            using (var large = new MemoryStream(new byte[4097]))
                if (BridgeLan.ParseLogin(large).Error != "请求内容过长") throw new Exception("Missing login body limit");
            using (var limit = new MemoryStream(Encoding.UTF8.GetBytes("{}".PadRight(4096))))
                if (BridgeLan.ParseLogin(limit).Data == null) throw new Exception("Login body at limit rejected");
            Console.WriteLine("PASS LAN login malformed, duplicate fields, 4096 / 4097 byte boundary");
            var package = root.CreateSubdirectory("manifest");
            var rendered = Path.Combine(package.CreateSubdirectory("src").FullName,"page-api.rendered.json");
            File.WriteAllText(rendered,"{}");
            var manifest = new JsonObject { ["version"]=1, ["files"]=new JsonObject {
                ["src/page-api.rendered.json"]=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(rendered))) } };
            void VerifyManifest(bool valid)
            {
                File.WriteAllText(Path.Combine(package.FullName,"bundle-manifest.json"),manifest.ToJsonString());
                try { AccountRunner.ValidateBundleManifest(package.FullName); }
                catch (PanelStoreException) when (!valid) { return; }
                if (!valid) throw new Exception("Invalid native bundle accepted");
            }
            VerifyManifest(true);
            manifest["version"]=2;
            VerifyManifest(false);
            manifest["version"]=1;
            manifest["files"]=new JsonObject();
            VerifyManifest(false);
            Console.WriteLine("PASS native bridge requires supported manifest version and rendered script digest");
            AdultGifTests.CheckSharedSuggestion(root.FullName).GetAwaiter().GetResult();
            for (int round=0; round<8; round++)
            {
                string library = Path.Combine(root.FullName, $"channels-{round}.json");
                var results = new int[8];
                Parallel.For(0,results.Length,i => results[i]=ChannelLibrary.Handle(library,
                    """{"op":"mutate","changes":[{"id":"deepl","baseRevision":0,"profile":{"key":"test"}}]}""").status);
                if (results.Count(v=>v==200)!=1 || results.Any(v=>v is not (200 or 409 or 423)) ||
                    Directory.Exists(library+".lock") || JsonNode.Parse(File.ReadAllText(library))["revision"].GetValue<int>()!=1)
                    throw new Exception("Concurrent channel revision/lock failure: "+string.Join(",",results));
            }
            Console.WriteLine("PASS eight competing writes per channel leave a single revision and no stale lock");
            var places = new PanelPlaces { Here=root.FullName, Root=root.FullName, UseSystem=false, Env=_=>null,
                LocalAppData=root.FullName, UserProfile=root.FullName };
            var panel = new PanelApp(new PanelStore(root.FullName,Path.Combine(root.FullName,"data")),places);
            Directory.CreateDirectory(Path.Combine(places.Work,"src"));
            File.WriteAllText(Path.Combine(places.Work,"src","page-api.rendered.json"),"{}");
            var first = panel.StartTranscriptionCheck();
            if (!ReferenceEquals(first,panel.StartTranscriptionCheck()) || !(bool)first["running"])
                throw new Exception("Native probe was not coalesced");
            if (!SpinWait.SpinUntil(()=>{
                panel.UpdateTranscriptionCheck();
                return panel.TranscriptionCheck["running"]?.GetValue<bool>()!=true;
            },5000) || panel.TranscriptionCheck["componentPath"]==null || (bool)panel.TranscriptionCheck["ready"])
                throw new Exception("Native probe should report missing components without Node");
            panel.StartTranscriptionCheck();
            panel.StopTranscriptionCheck();
            Console.WriteLine("PASS native panel probes speech without Node, coalesces checks and drains on shutdown");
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
