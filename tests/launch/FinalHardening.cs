using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json.Nodes;
using BeyondShell.SignalBridge;
using BeyondShell.SignalPanel;

namespace BeyondShell.SignalBridge
{
    internal sealed partial class CdpClient
    {
        internal static async Task CheckWriteTimeout()
        {
            using var socket = new System.Net.WebSockets.ClientWebSocket();
            using var client = new CdpClient { ws = socket, connected = true };
            var reconnect = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            client.Reconnecting += _ => reconnect.TrySetResult();
            var frame = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            using var deadline = new CancellationTokenSource();
            var writing = client.WatchWrite(socket, frame.Task, deadline.Token);
            deadline.Cancel();
            await reconnect.Task.WaitAsync(TimeSpan.FromSeconds(5));
            if (client.connected || client.ws != null || writing.IsCompleted)
                throw new Exception("timeout failed to disconnect or released an unfinished frame");
            frame.SetResult();
            await writing.WaitAsync(TimeSpan.FromSeconds(2));
        }
    }

    internal sealed partial class BridgeSpeech
    {
        internal static async Task CheckLease(string root)
        {
            var lease = new Lease(root);
            string path = Path.Combine(root, "worker.lock");
            using (var held = File.OpenRead(path))
            {
                // 同步重试会占住单核环境的线程池，不能让解锁计时也排在它后面。
                var release = Task.Factory.StartNew(lease.Dispose, CancellationToken.None,
                    TaskCreationOptions.LongRunning, TaskScheduler.Default);
                await Task.Delay(100);
                if (release.IsCompleted) throw new Exception("lease did not retry");
                held.Dispose();
                await release.WaitAsync(TimeSpan.FromSeconds(4));
            }
            if (File.Exists(path)) throw new Exception("worker.lock left behind");
            var stale = new Lease(root);
            using (File.OpenRead(path)) stale.Dispose();
            using var current = new Lease(root);
            stale.Dispose();
            if (!File.Exists(path)) throw new Exception("stale release removed new lease");
            using var speech = new BridgeSpeech(root, null, "fixture", null);
            for (int i = 0; i < 300; i++)
                speech.jobs.Add(i.ToString(), new Job(new Target("a","b",i,i.ToString()),"",false,0) { state = "working" });
            try { speech.ForgetMemory(); throw new Exception("evicted active job"); }
            catch (Fault e) when (e.Message == "转写队列已满，请稍后重试") { }

            speech.Dispose();
            try { await speech.FormatMedia(new JsonObject(), "video", null, default); throw new Exception("conversion after shutdown"); }
            catch (BridgeMediaFormatException) { }
            if (BridgeMediaFormat.Converting) throw new Exception("conversion left busy");

            // The candidate path is occupied again before post-install inspection fails.
            string candidate = Directory.CreateDirectory(Path.Combine(root, "candidate")).FullName;
            string dest = Directory.CreateDirectory(Path.Combine(root, "runtime-v1")).FullName;
            File.WriteAllText(Path.Combine(dest,"old"),"ok");
            foreach (var file in new[] { "whisper-cli.exe","ffmpeg.exe","ggml-base.bin" })
                File.WriteAllText(Path.Combine(candidate,file),"fixture");
            File.WriteAllText(Path.Combine(candidate,"ready.json"),
                """{"whisper":"whisper-cli.exe","ffmpeg":"ffmpeg.exe","model":"ggml-base.bin"}""");
            using var installer = new BridgeSpeech(root, null, "fixture", null, (_,_,cwd,_,_,_) =>
            {
                if (cwd != dest) return Task.CompletedTask;
                Directory.CreateDirectory(candidate);
                throw new Fault("failed inspection");
            });
            try { await installer.Replace(candidate, default); throw new Exception("invalid install accepted"); }
            catch (Fault e) when (e.Message == "failed inspection") { }
            if (!File.Exists(Path.Combine(dest,"old"))) throw new Exception("runtime not restored");
        }
    }

    internal sealed partial class BridgeTranslation
    {
        sealed class RejectionMock(string option,string success) : HttpMessageHandler
        {
            public int Calls;
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage req,CancellationToken ct)
            {
                string raw=await req.Content.ReadAsStringAsync(ct);
                bool reject=raw.Contains(option);
                if(reject!=(Calls++==0))throw new Exception("unexpected option "+option);
                return new HttpResponseMessage(reject?HttpStatusCode.BadRequest:HttpStatusCode.OK)
                    {Content=new StringContent(reject?"unsupported "+option:success)};
            }
        }

        static async Task CheckBridgeOptions()
        {
            foreach(var (provider,model,option,success) in new[]{
                ("openai","gpt-6-luna","reasoning_effort","""{"choices":[{"message":{"content":"Hello"}}]}"""),
                ("anthropic","claude","temperature","""{"content":[{"type":"text","text":"Hello"}]}"""),
                ("gemini","gemini-2.5-flash","thinkingConfig","""{"candidates":[{"content":{"parts":[{"text":"Hello"}]}}]}"""),
                ("custom","custom-model","stream","""{"choices":[{"message":{"content":"Hello"}}]}"""),
                ("deepl","","model_type","""{"translations":[{"text":"Hello"}]}""")
            }){
                var handler=new RejectionMock(option,success);
                using var client=new HttpClient(handler);
                var bridge=new BridgeTranslation(client);
                var channel=provider=="custom"?new Channel(new Uri("https://example.org/chat/completions"),"chat","none"):null;
                for(int i=0;i<2;i++){
                    var value=provider=="deepl"?await bridge.Translate(provider,"你好","en","test",new(),false,default):
                        await bridge.Ai(new(),provider,"你好","en","test",new(),false,model,false,new(),default,channel,false,interactive:true);
                    if(value!="Hello")throw new Exception("translation fallback "+provider);
                }
                if(handler.Calls!=3)throw new Exception("rejection cache "+provider);
            }
            Console.WriteLine("PASS bridge options and successful retry cache");
        }

        internal static async Task CheckLimits()
        {
            await CheckBridgeOptions();
            foreach(string m in new[]{"gpt-6-luna","gpt-7-mini","gpt-10","o3"})
                if(Family("openai",m)!="reasoning"||Family("openrouter","openai/"+m)!="reasoning"||
                   Params("openai",m,"reasoning",false).ContainsKey("temperature")||Family("openai",m+"-chat")=="reasoning")
                    throw new Exception("model family "+m);
            long clock = 0;
            var bridge = new BridgeTranslation { Clock = () => clock };
            async Task<double?> Limit(int seconds)
            {
                using var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Content = new StringContent("{}") };
                response.Headers.RetryAfter = new(TimeSpan.FromSeconds(seconds));
                return (await bridge.Limited(response,"route","google",default,manual:false)).Retry;
            }
            if (await Limit(300) != 60) throw new Exception("rate limit cap");
            clock = 1000;
            if (await Limit(1) != 59) throw new Exception("shortened retry response");
            try { bridge.CheckLimit("route"); throw new Exception("lost limit"); }
            catch (Failure e) when (e.Retry == 59) { }
            clock = 60000;
            bridge.CheckLimit("route");
            using var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            foreach (var seconds in new[] { 2, 4, 8, 16, 30, 30 })
            {
                if ((await bridge.Limited(response,"fallback","openai",default,false)).Retry != seconds)
                    throw new Exception("429 exponential backoff");
                clock += seconds * 1000;
            }
            response.Headers.TryAddWithoutValidation("x-ratelimit-reset-requests","2.5s");
            response.Headers.TryAddWithoutValidation("x-ratelimit-reset-tokens","1m10s");
            if ((await bridge.Limited(response,"compound","openai",default,false)).Retry != 60)
                throw new Exception("compound reset");
            response.Headers.Remove("x-ratelimit-reset-tokens");
            response.Headers.TryAddWithoutValidation("x-ratelimit-reset-tokens", "24h");
            if (TranslationQueue.Retry(response, 1, true) != 300) throw new Exception("quota cap");
            var other = new BridgeTranslation();
            string key = TranslationQueue.Bucket(new Uri("https://test.invalid"), Guid.NewGuid().ToString());
            new BridgeTranslation().limits.Block(key, response, "limited");
            if (other.limits.Remaining(key).ms is < 59000 or > 60000 || await other.limits.Enter(key, false, default) != null)
                throw new Exception("missing shared cooldown");
            response.Headers.Remove("x-ratelimit-reset-tokens");
            if (TranslationQueue.Retry(response, 1) != 2.5) throw new Exception("fractional reset");
        }
    }

    internal sealed partial class BridgeLan
    {
        internal static async Task CheckLifecycle(string root)
        {
            using var probe = new BridgeLan(root,root,9302,19302,null,()=>[new LanNet("test","10.1.1.1","255.255.255.0")],loopbackOnly: true);
            probe.config["enabled"] = true;
            var session = probe.sessions["fixture"] = new SessionEntry(probe.now() + 10000);
            probe.Revoke("fixture");
            using var client = new System.Net.Sockets.TcpClient();
            if (probe.TryAttach("fixture", session, client) || session.Clients.Count != 0) throw new Exception("revoked session accepted");
            using var timeout = new CancellationTokenSource(5000);
            async Task<bool> Login(string ip, int status)
            {
                using var output = new MemoryStream();
                using var input = new MemoryStream("{"u8.ToArray());
                await probe.HandleRequestAsync(client, IPAddress.Parse(ip), "POST", "/lan/login",
                    new() { ["Host"]="127.0.0.1:19302", ["Origin"]="https://127.0.0.1:19302", ["X-Signal-LAN"]="1" },
                    input, output, timeout, timeout.Token);
                return System.Text.Encoding.ASCII.GetString(output.ToArray()).StartsWith("HTTP/1.1 " + status);
            }
            for (int i=0; i<20; i++) if (!await Login("10.1.1.2",400)) throw new Exception("early throttle");
            if (!await Login("10.1.1.2",429) || !await Login("10.1.1.3",400)) throw new Exception("per IP throttle");
            for (int i=0; i<256; i++) probe.EndLogin("locked"+i,true);
            if (!await Login("10.1.1.4",400) || !probe.failures.ContainsKey("locked0")) throw new Exception("failure cap");
            probe.failures.Clear();
            while (probe.logins.Count < 256) probe.logins["ip"+probe.logins.Count] = new FailureEntry(1,probe.now()+60000);
            if (!await Login("10.1.1.5",400) || probe.logins.Count != 256) throw new Exception("login cap");
            probe.logins["ip3"] = new FailureEntry(1,0);
            if (!await Login("10.1.1.5",400)) throw new Exception("expired login not pruned");
            foreach (var (header, status) in new[] { ("Content-Length: 1\r\nContent-Length: 2",400), ("Transfer-Encoding: chunked",501) })
            {
                using var stream = new MemoryStream();
                stream.Write(System.Text.Encoding.ASCII.GetBytes("POST / HTTP/1.1\r\n"+header+"\r\n\r\n"));
                stream.Position = 0;
                if (await LanHttp.ReadHttpRequestAsync(stream,default,default) != null ||
                    !System.Text.Encoding.ASCII.GetString(stream.ToArray()).Contains("HTTP/1.1 "+status)) throw new Exception("LAN framing");
            }
            using var key = RSA.Create(2048);
            var request = new CertificateRequest("CN=localhost",key,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
            using var cert = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1),DateTimeOffset.UtcNow.AddDays(1));
            var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var resume = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            using var lan = new BridgeLan(root,root,9302,19302,null,()=>Array.Empty<LanNet>(),async () =>
            {
                started.SetResult();
                await resume.Task;
                return (cert,"fixture");
            },loopbackOnly: true);
            File.WriteAllText(lan.file,"""{"enabled":true}""");
            var init = lan.InitializeAsync();
            await started.Task.WaitAsync(TimeSpan.FromSeconds(5));
            var disable = lan.ConfigureAsync(new JsonObject { ["enabled"]=false }, default);
            lan.CloseListener();
            resume.SetResult();
            await Task.WhenAll(init,disable).WaitAsync(TimeSpan.FromSeconds(5));
            if (lan.listener != null || cert.Handle != IntPtr.Zero || (bool)lan.config["enabled"]) throw new Exception("stale listener");
            for (int i=0;i<257;i++) lan.EndLogin("10.0."+i/256+"."+i%256,true);
            if (lan.failures.Count!=256 || lan.failures.ContainsKey("10.0.0.0") || !lan.failures.ContainsKey("10.0.1.0"))
                throw new Exception("incorrect LAN eviction");
        }
    }
}

namespace BeyondShell
{
    internal static partial class Core
    {
        sealed class OptionsMock(string error,int status) : HttpMessageHandler
        {
            public List<string> Bodies=new();
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken ct)
            {
                Bodies.Add(await request.Content.ReadAsStringAsync(ct));
                return new HttpResponseMessage((HttpStatusCode)(Bodies.Count==1?status:200))
                    {Content=new StringContent(Bodies.Count==1?error:"{}")};
            }
        }

        static async Task CheckOptions()
        {
            foreach(var (path,body,expected,error) in new[]{
                ("v1/chat/completions","{\"model\":\"gpt-6-luna\",\"temperature\":0.2,\"messages\":[]}","{\"model\":\"gpt-6-luna\",\"messages\":[]}","unsupported temperature"),
                ("custom/chat/completions","{\"model\":\"m\",\"max_tokens\":1,\"top_p\":1}","{\"model\":\"m\"}","unknown parameter max_tokens"),
                ("custom/responses","{\"input\":\"a\",\"store\":false,\"reasoning\":{}}","{\"input\":\"a\"}","unsupported store"),
                ("v1/messages","{\"max_tokens\":10,\"thinking\":{},\"messages\":[],\"temperature\":1}","{\"max_tokens\":10,\"messages\":[]}","invalid parameter thinking"),
                ("models/test:generateContent","{\"contents\":[],\"generationConfig\":{\"thinkingConfig\":{},\"topP\":1}}","{\"contents\":[]}","unsupported thinkingConfig"),
                ("v2/translate","{\"text\":[\"x\"],\"model_type\":\"test\",\"context\":\"x\"}","{\"text\":[\"x\"]}","unsupported model_type"),
                ("form/v2/translate","text=x&context=test&target_lang=EN","text=x&target_lang=EN","unsupported context")
            }){
                var mock=new OptionsMock(error,path.Contains("custom")?422:400);
                using var client=new HttpClient(mock);
                for(int i=0;i<2;i++){
                    var result=await PatchTransport.Fetch(new JsonObject{["method"]="POST",["url"]="https://options.invalid/"+path,["body"]=body},
                        default,()=>true,client);
                    if(J.N0(result,"status")!=200)throw new Exception("fallback "+path);
                }
                if(!mock.Bodies.SequenceEqual(new[]{body,expected,expected}))throw new Exception("options cache "+path);
            }
            foreach(var (code,error) in new[]{(400,"unsupported model"),(422,"messages cannot be empty"),(400,"insufficient balance"),(401,"unsupported"),(403,"temperature"),(456,"context")}){
                var mock=new OptionsMock(error,code);
                using var client=new HttpClient(mock);
                var result=await PatchTransport.Fetch(new JsonObject{["method"]="POST",["url"]="https://negative.invalid/v1/chat/completions",["body"]="{\"temperature\":1}"},default,()=>true,client);
                if(mock.Bodies.Count!=1||J.N0(result,"status")!=code||System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(J.S(result,"body")))!=error)
                    throw new Exception("unexpected retry "+error);
            }
            Console.WriteLine("PASS translation options, endpoint cache, error passthrough");
        }

        sealed class RateMock : HttpMessageHandler
        {
            public int Calls;
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                int n = Interlocked.Increment(ref Calls);
                bool ok = n == 2;
                var response = new HttpResponseMessage(ok ? HttpStatusCode.OK : HttpStatusCode.TooManyRequests)
                    { Content = new StringContent("{}") };
                if (!ok) response.Headers.TryAddWithoutValidation("x-ratelimit-reset-tokens", n == 3 ? "1m10s" : "200ms");
                return Task.FromResult(response);
            }
        }

        sealed class RedirectMock(string target) : HttpMessageHandler
        {
            internal int Calls;
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                if (++Calls > 1 && request.RequestUri.Host == "other.invalid" &&
                    request.Headers.Any(h => h.Key != "User-Agent")) throw new Exception("forwarded credentials");
                var response = new HttpResponseMessage(Calls == 1 || target == "/loop" ? HttpStatusCode.Found : HttpStatusCode.OK);
                response.Headers.Location = new Uri(target, UriKind.RelativeOrAbsolute);
                return Task.FromResult(response);
            }
        }

        static async Task CheckFollowup()
        {
            foreach (var target in new[] { "http://127.0.0.1", "http://other.invalid", "https://127.0.0.1", "https://u@other.invalid", "/loop", "https://other.invalid/" })
            {
                var mock = new RedirectMock(target);
                using var client = new HttpClient(mock);
                var headers = new JsonObject();
                foreach (var k in new[]{"Authorization","x-api-key","x-goog-api-key","api-key"}) headers[k]="secret";
                try
                {
                    await PatchTransport.Attempt(new JsonObject { ["url"]="https://start.invalid/", ["headers"]=headers }, default, null, client);
                    if (target != "https://other.invalid/" || mock.Calls != 2) throw new Exception("redirect accepted");
                }
                catch (Exception e) when (e.Message.StartsWith("重定向地址") && target != "https://other.invalid/")
                {
                    if (mock.Calls != (target == "/loop" ? 11 : 1)) throw;
                }
            }
            foreach (var url in new[]{"https://[::ffff:127.0.0.1]/v1","https://127.0.0.1./v1","https://test.local./v1"})
                try { AiKeys.CustomEndpoint(url,"chat","","full"); throw new Exception("invalid endpoint accepted"); }
                catch (ArgumentException) { }
            foreach (long? length in new long?[]{null, 9})
            {
                using var content = new StreamContent(new MemoryStream("{} "u8.ToArray()));
                content.Headers.ContentLength = length;
                try { await SdParseResponse(content,default,length == null ? 2 : 4); throw new Exception("oversized transcript"); }
                catch (InvalidDataException) { }
            }
            using var message = new MemoryStream(32*1024*1024);
            message.SetLength(message.Capacity-1);
            message.Position=message.Length;
            Cdp.AppendMessage(message,[1],0,1);
            try { Cdp.AppendMessage(message,[2],0,1); throw new Exception("oversized CDP"); }
            catch (InvalidDataException) { }
            FileStream pipe = new FileStream(Path.GetTempFileName(),FileMode.Open,FileAccess.ReadWrite,FileShare.None,1,FileOptions.DeleteOnClose);
            Parallel.For(0,16,_=>Cdp.ClosePipe(ref pipe));
            if (pipe != null) throw new Exception("pipe still owned");
        }

        static async Task CheckTranslationQueue()
        {
            var queue = new TranslationQueue();
            var host = new Uri("https://queue.invalid");
            string busy = TranslationQueue.Bucket(host, Guid.NewGuid().ToString());
            string blockedKey = TranslationQueue.Bucket(host, Guid.NewGuid().ToString());
            using (var a = await queue.Enter(busy, false, default))
            using (var b = await new TranslationQueue().Enter(busy, false, default))
            using (var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests))
            {
                response.Headers.TryAddWithoutValidation("x-ratelimit-reset-requests","24h");
                queue.Block(blockedKey, response, "limited");
                using var child = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Environment.ProcessPath)
                {
                    UseShellExecute = false, CreateNoWindow = true,
                    ArgumentList = { "--check-shared-route", busy, blockedKey }
                });
                await child.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(10));
                if (child.ExitCode != 0) throw new Exception("cross-process translation queue " + child.ExitCode);
            }
            using var guard = new CancellationTokenSource(6000);
            var ct = guard.Token;
            var handler = new RateMock();
            using var client = new HttpClient(handler);
            // 同一 Windows 会话中的并行夹具会共享限流状态。只让本轮同名请求命中同一通道。
            string run = Guid.NewGuid().ToString("N");
            Task<JsonNode> Fetch(string key) => PatchTransport.Fetch(new JsonObject {
                ["url"]="https://example.invalid/v1/chat/completions", ["method"]="POST",
                ["headers"]=new JsonObject { ["Authorization"]=$"Bearer {run}-{key}" }, ["body"]="{}"
            }, ct, () => true, client);
            long start = Environment.TickCount64;
            if (J.N0(await Fetch("one"),"status") != 200 || handler.Calls != 2 || Environment.TickCount64-start < 200)
                throw new Exception("silent retry or spacing");
            await Fetch("one");
            var blocked = await Fetch("one");
            if (handler.Calls != 3 || J.N0(blocked,"status") != 429 || int.Parse(J.S(blocked["headers"],"retry-after")) is < 59 or > 60)
                throw new Exception("long shared hold");
            if (J.N0(await Fetch("two"),"status") != 429 || handler.Calls != 5)
                throw new Exception("independent key or retry limit");

            using var first = await PatchTransport.Queue.Enter("pair", false, ct);
            using var second = await PatchTransport.Queue.Enter("pair", false, ct);
            using var third = await PatchTransport.Queue.Enter("other", false, ct);
            using var cancel = new CancellationTokenSource();
            var pending = PatchTransport.Queue.Enter("pair", false, cancel.Token);
            var full = PatchTransport.Queue.Enter("fourth", false, cancel.Token);
            if (pending.IsCompleted || full.IsCompleted) throw new Exception("translation concurrency");
            cancel.Cancel();
            try { await Task.WhenAll(pending,full); throw new Exception("cancel ignored"); }
            catch (OperationCanceledException) { }
        }

        static async Task CheckFinalHardening()
        {
            var root = Directory.CreateTempSubdirectory("final-check-").FullName;
            var prior = (config, appLock, Js.UiSched);
            string key = "fixture:" + Guid.NewGuid();
            try
            {
                Js.UiSched = TaskScheduler.Default;
                var inject = Directory.CreateDirectory(Path.Combine(root, "inject")).FullName;
                File.WriteAllBytes(Path.Combine(inject, "bundle-isolated.js"), []);
                try { GuardClient.ReadAsset(root, 1); throw new Exception("empty chat asset accepted"); }
                catch (InvalidDataException) { }
                using (var response = new HttpResponseMessage { Content = new StreamContent(new MemoryStream(new byte[9])) })
                using (var file = File.OpenHandle(Path.Combine(root,"limit"),FileMode.Create,FileAccess.Write))
                {
                    response.Content.Headers.ContentLength = null;
                    try { await FastDownloader.CopyBody(response,file,0,null,_=>{},default,8); throw new Exception("unbounded download"); }
                    catch (InvalidDataException) { if (RandomAccess.GetLength(file) != 0) throw; }
                }
                await BridgeSpeech.CheckLease(root);
                await BridgeTranslation.CheckLimits();
                await CheckFollowup();
                await CheckPatchBuffers();
                await CheckOptions();
                await CheckTranslationQueue();
                await BridgeLan.CheckLifecycle(root);
                await CdpClient.CheckWriteTimeout();

                string backup = "2026-12-19_010203";
                string before = Directory.CreateDirectory(Path.Combine(root,"backups","daily",backup)).FullName;
                string stage = Directory.CreateDirectory(Path.Combine(root,".restore-transaction")).FullName;
                File.WriteAllText(Path.Combine(before,"config.json"),"before");
                File.WriteAllText(Path.Combine(root,"config.json"),"after");
                string fresh = Path.Combine(root,"crm-hub.json");
                File.WriteAllText(fresh,"partial");
                File.WriteAllText(Path.Combine(stage,"journal.json"),
                    """{"Backup":"2026-12-19_010203","Files":{"config.json":true,"patch-data/missing.json":false,"crm-hub.json":false},"Complete":false}""");
                var journal = Path.Combine(stage, "journal.json");
                string validJournal = File.ReadAllText(journal);
                File.WriteAllText(journal, validJournal.Replace("\"crm-hub.json\":false", "\"crm-hub.json\":true"));
                try { Maint.RecoverRestore(root); throw new Exception("Missing rollback data accepted"); }
                catch (IOException) { }
                if (File.ReadAllText(Path.Combine(root,"config.json")) != "after" || File.ReadAllText(fresh) != "partial")
                    throw new Exception("Rollback overwrote current files before checking every source");
                File.WriteAllText(journal, validJournal);
                using (File.OpenRead(fresh))
                {
                    try { Maint.RecoverRestore(root); throw new Exception("ignored locked rollback"); }
                    catch (IOException) { }
                }
                Maint.RecoverRestore(root);
                Maint.RecoverRestore(root);
                if (File.Exists(fresh) || Directory.Exists(stage) || File.ReadAllText(Path.Combine(root,"config.json"))!="before")
                    throw new Exception("incomplete restore");
                Directory.CreateDirectory(stage);
                File.WriteAllText(Path.Combine(root,"config.json"),"committed");
                File.WriteAllText(Path.Combine(stage,"journal.json"),
                    """{"Backup":"2026-12-19_010203","Files":{"config.json":true},"Complete":true}""");
                Maint.RecoverRestore(root);
                if (Directory.Exists(stage) || File.ReadAllText(Path.Combine(root,"config.json"))!="committed")
                    throw new Exception("completed restore rolled back");

                var store = new PanelStore(root,root);
                await Task.WhenAll(Enumerable.Range(1,12).Select(i=>Task.Run(()=>
                    store.MutateAccounts(items=>items.Add(new JsonObject {
                        ["name"]="Account"+i, ["dataDir"]=Path.Combine(root,"Account"+i),
                        ["cdpPort"]=9300+i, ["webPort"]=7800+i
                    })))));
                var accounts = store.GetAccounts();
                if (accounts.Count!=12 || accounts.Select(a=>(string)a["name"]).Distinct().Count()!=12)
                    throw new Exception("lost accounts");
                var primary = File.ReadAllBytes(store.ConfigPath);
                var copy = File.ReadAllBytes(store.ConfigPath+".last-good");
                try
                {
                    store.MutateAccounts(items=>items.Add(new JsonObject { ["name"]="Incomplete" }));
                    throw new Exception("accepted an account that cannot be read back");
                }
                catch (PanelStoreException) { }
                if (!primary.SequenceEqual(File.ReadAllBytes(store.ConfigPath)) ||
                    !copy.SequenceEqual(File.ReadAllBytes(store.ConfigPath+".last-good")))
                    throw new Exception("invalid update replaced existing accounts");

                config = new Config { downloadFolder="private-path" };
                appLock = new AppLock(Path.Combine(root,"lock.json"), _=>{});
                appLock.SetPin("135790",""); appLock.LockNow();
                var state = (JsonObject)await HandleIpc("state",new A(null));
                if (!J.IsTrue(state["locked"]) || state["workspaces"].AsArray().Count!=0 || state.ContainsKey("downloadFolder") ||
                    snapshot().ToJsonString().Contains("private-path") || LOCK_OK.Contains("configurePet"))
                    throw new Exception("locked state");
                if (BitBrowser.normalizeUrl("https://example.org")!="" || BitBrowser.normalizeUrl("54345")!=BitBrowser.DEFAULT_URL)
                    throw new Exception("BitBrowser address");

                if (DisplayReleaseVersion(599)!="67.0.599" || DisplayReleaseVersion(600)!="v1.0.0" ||
                    DisplayReleaseVersion(601)!="v1.0.1" || DisplayReleaseVersion(710)!="v1.0.110")
                    throw new Exception("release display version");
                const string oldKey = "origin\n[\"message-v1\",\"chat\",\"id\",\"你好\",\"en\",true,\"old\",6]";
                const string newKey = "origin\n[\"message-v2\",\"chat\",\"id\",\"你好\",true]";
                var history = new JsonObject { [oldKey]="hello" };
                PatchStore.IndexLegacyBubbles(history);
                if ((string)history[newKey]!="hello") throw new Exception("missing build-599 history");
                history[newKey]="bonjour";
                PatchStore.IndexLegacyBubbles(history);
                if ((string)history[newKey]!="bonjour") throw new Exception("lost refreshed translation");

                var patch = PatchStore.For(key);
                const string retired = "bt:hanMode:v1";
                var legacy = new JsonObject { [retired]=new JsonObject { ["a.test"]=true, ["b.test"]=true, [""]=true } };
                if (patch.Set(legacy).Count!=0 || patch.SetMissing(legacy).Count!=0 ||
                    patch.MergeLegacy(legacy,"crm").Count!=0 || patch.Keys().Contains(retired))
                    throw new Exception("obsolete send permission restored");
                var a=AiKeys.TranslateConfigPrefix+"a.test";
                var b=AiKeys.TranslateConfigPrefix+"b.test";
                legacy[a]=new JsonObject { ["lang"]="en" };
                legacy[b]=new JsonObject { ["lang"]="fr" };
                var updates=patch.Set(legacy);
                if (updates.Count!=2 || updates.ContainsKey(retired) || !await patch.ConfirmSaved())
                    throw new Exception("failed to isolate retired preference");
                patch.Set(new JsonObject { [a]=new JsonObject { ["lang"]="es" } });
                var current=patch.Get(true,null);
                if ((string)current[b]["lang"]!="fr" || (string)current[a]["lang"]!="es" || current.ContainsKey(retired))
                    throw new Exception("lost per-site language settings");
                Console.WriteLine("PASS leases, queue, CDP timeout, LAN lifecycle, 429, recovery, accounts, IPC and retired send flags");
            }
            finally
            {
                PatchStore.Delete(key);
                (config,appLock,Js.UiSched)=prior;
                Directory.Delete(root,true);
            }
        }
    }
}
