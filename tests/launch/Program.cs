using System.IO.Compression;
using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    static void CheckCacheRouting()
    {
        const string key="fixture:cache", site="https://site0.test";
        var received=new List<int>();
        Cdp client=null;
        client=new Cdp(raw=>{
            var command=JsonNode.Parse(raw);
            received.Add((int)J.N0(command["params"],"contextId"));
            client.Receive(J.Stringify(new{id=(int)command["id"],result=new{}}));
        });
        var owner=new Tab{key=key,type="chrome",pipe=client};
        var pages=Enumerable.Range(0,50).Select(i=>new PatchPage{
            cdp=client,sid="cache"+i,ctx=i+1,chat=true,origin=$"https://site{i%5}.test"
        }).ToArray();
        pending.Add(owner);
        patchPages.AddRange(pages);
        try {
            var changes=new JsonObject{["gm:translate:chat-tr-bubble-cache:"+site]=new JsonObject()};
            void Verify(IEnumerable<int> expected,string environment=key) {
                received.Clear();
                broadcastStorage(environment,changes);
                if(!received.Order().SequenceEqual(expected.Order()))throw new Exception("storage delivery outside expected scope");
            }
            var target=Enumerable.Range(0,10).Select(i=>i*5+1);
            Verify(Array.Empty<int>(),key+"-other");
            Verify(target);
            changes["bt:cache:epoch:"+site]=new JsonObject();
            Verify(target);
            pages[1].origin=PAGE_HOST;
            pages[2].ctx=53;
            Verify(target.Append(2).Append(53));
            changes["bt:cache:epoch:https://site1.test"]=new JsonObject();
            Verify(pages.Select(p=>p.ctx));
            changes.Remove("bt:cache:epoch:https://site1.test");
            changes["commander:keys"]=new JsonObject();
            Verify(pages.Select(p=>p.ctx));
            Console.WriteLine("cache routing: 10/50 same-site, 50/50 shared, 0/50 different environment");
        } finally {
            foreach(var page in pages)patchPages.Remove(page);
            pending.Remove(owner);
            client.Close();
        }
    }

    static async Task CheckSendEditorReasons()
    {
        const string privateText="不能写入日志的正文";
        const string tag="28d8b817-18a5-4416-9386-05f154000001";
        object value=null;
        bool timeout=false, error=false, unsafeExpression=false;
        bool visibleOnly=false;
        int editorContext=0;
        Cdp connection=null;
        connection=new Cdp(raw=>{
            var request=JsonNode.Parse(raw);
            var expr=J.S(request["params"],"expression");
            editorContext=(int)J.N0(request["params"],"contextId");
            unsafeExpression |= expr.Contains(privateText) || !expr.Contains("('"+tag+"','"+(visibleOnly?"visible":"host")+"')");
            if(timeout)return;
            int id=(int)request["id"];
            connection.Receive(error ? J.Stringify(new{id,error=new {message=privateText}}) :
                J.Stringify(new{id,result=new{result=new{value}}}));
        });
        var page=new PatchPage{cdp=connection,sid="editor-check"};
        async Task Expect(object result,string code)
        {
            value=result;
            if(await SendEditorFailure(page,tag,privateText,false,visibleOnly)!=code || unsafeExpression)
                throw new Exception("unsafe or incorrect editor diagnostic");
        }
        try {
            await Expect(privateText,null);
            if(editorContext!=0)throw new Exception("browser verification left the default world");
            visibleOnly=true;
            await Expect(privateText,null);
            await Expect("Changed before removal","mismatch");
            await Expect(null,"read-error");
            visibleOnly=false;
            page.ctx=41;
            var worlds=new (int id,bool main,string frame,bool electron)[]{
                (42,false,"other",true),(41,false,"chat",false),(1,true,"chat",false),
                (2,false,"chat",true),(40,false,"chat",false)
            };
            page.signalEditorContext=SdEditorWorld(worlds,page.ctx);
            await Expect(privateText,null);
            if(editorContext!=2 || SdEditorWorld(worlds.Append((3,false,"chat",true)),page.ctx)!=0 ||
                SdEditorWorld(worlds,99)!=0)throw new Exception("Signal editor world selection");
            page.ctx=43;
            await Expect(privateText,null);
            if(editorContext!=0)throw new Exception("Signal editor context survived reload");
            await Expect("Very, very good.","mismatch");
            foreach(var reason in new[]{"unavailable","hidden-node","node-type","wrong-root","ambiguous","mismatch"})
                await Expect(new{reason},reason);
            // A probe failure by itself is not evidence that the DOM was checked.
            foreach(var reason in new[]{"depth","siblings","cycle","fiber","no-model","read-error"})
                await Expect(new{reason},"read-error");
            await Expect(new{reason="depth\n"+privateText},"read-error");
            await Expect(new{reason=new {text=privateText}},"read-error");
            await Expect(null,"read-error");
            error=true;
            await Expect(null,"cdp-error");
            timeout=true;
            await Expect(null,"timeout");
        } finally { connection.Close(); }
        Console.WriteLine("PASS editor failure codes, timeout and private body isolation");
    }

    static async Task CheckWaRepair()
    {
        var prior=(config,activeId,activeSlot);
        config=new Config();
        var tab=new Tab{id=23456,type="chrome",name="fixture"};
        tabs.Add(tab);
        activeId=tab.id;
        try {
            foreach(var mode in new[]{"diagnostic","clearing","same-origin","target","session","intent","wrong-origin","no-loader","stable"}){
                tab.navActive="page";
                string origin=mode=="wrong-origin"?"https://example.org":"https://web.whatsapp.com";
                string loader=mode=="no-loader"?"":"a";
                int cleared=0,reloaded=0;
                string reloadLoader=null;
                tab.pipe=new Cdp(raw=>{
                    var msg=JsonNode.Parse(raw);
                    if(J.S(msg,"sessionId")!="s")throw new Exception("wrong repair session");
                    var args=msg["params"];
                    object result=new{};
                    switch(J.S(msg,"method")){
                        case "Page.getFrameTree":
                            result=new{frameTree=new{frame=new{url=origin+"/",securityOrigin=origin,loaderId=loader}}};
                            break;
                        case "Runtime.evaluate":
                            if(J.S(args,"expression")=="location.origin")result=new{result=new{value=origin}};
                            else {
                                if(mode=="diagnostic"){origin="https://example.org";loader="b";}
                                if(mode=="same-origin")loader="b";
                                if(mode=="target")tab.navActive="other";
                                if(mode=="session")tab.pipe.pageTarget.Remove("s");
                                if(mode=="intent")tab.navIntent++;
                                result=new{result=new{value=""}};
                            }
                            break;
                        case "Storage.clearDataForOrigin":
                            if(J.S(args,"origin")!="https://web.whatsapp.com" || J.S(args,"storageTypes")!="service_workers,cache_storage")
                                throw new Exception("unexpected storage scope");
                            cleared++;
                            if(mode=="clearing"){origin="https://example.org";loader="b";}
                            break;
                        case "Page.reload":
                            if(!J.IsTrue(args["ignoreCache"]))throw new Exception("repair must bypass cache");
                            reloaded++;
                            reloadLoader=J.S(args,"loaderId");
                            break;
                        default: throw new Exception("unexpected repair command");
                    }
                    tab.pipe.Receive(J.Stringify(new{id=(int)msg["id"],result}));
                });
                tab.pipe.pageTarget["s"]="page";
                try {
                    var ok=(bool)await navAction("repairWa",J.Node(new{tabId=tab.id,target="page"}));
                    if(ok!=(mode=="stable") || cleared!=(mode is "stable" or "clearing"?1:0) ||
                       reloaded!=(mode=="stable"?1:0) || ok&&reloadLoader!="a")
                        throw new Exception($"repair {mode}: clear={cleared}, reload={reloaded}, ok={ok}");
                } finally {tab.pipe.Close();}
            }
        } finally {tabs.Remove(tab);(config,activeId,activeSlot)=prior;}
        Console.WriteLine("PASS WhatsApp repair stays bound to the selected document");
    }

    static async Task CheckReloadSession()
    {
        foreach(var mode in new[]{"active","switch","rejected","other"}){
            bool selected=true;
            int attempts=0,attachments=0;
            Cdp pipe=null;
            pipe=new Cdp(raw=>{
                var command=JsonNode.Parse(raw);
                int id=(int)command["id"];
                if(J.S(command,"method")=="Target.attachToTarget"){
                    if(J.S(command["params"],"targetId")!="page")throw new Exception("wrong target");
                    if(++attachments==2 && mode=="switch")selected=false;
                    pipe.Receive(J.Stringify(new{id,result=new{sessionId="s"+attachments}}));
                    return;
                }
                if(J.S(command,"method")!="Page.reload" || J.S(command,"sessionId")!="s"+(++attempts) ||
                    !J.IsTrue(command["params"]["ignoreCache"]))throw new Exception("invalid refresh");
                if(attempts==1 || mode=="rejected")
                    pipe.Receive(J.Stringify(new{id,error=new{code=-32000,message=mode=="other"?"Page busy":"Not attached to an active page"}}));
                else pipe.Receive(J.Stringify(new{id,result=new{}}));
            });
            try{
                bool ok=await ReloadSelected(pipe,"page",true,()=>selected);
                if(mode is "other" or "rejected" || ok!=selected)throw new Exception("unexpected reload");
            }catch(Cdp.ProtocolError) when(mode=="other"){}
            catch(InvalidOperationException) when(mode=="rejected"){}
            finally{pipe.Close();}
            if(attempts!=(mode is "switch" or "other"?1:2))throw new Exception("duplicate reload");
        }
        Console.WriteLine("PASS stale navigation session, bounded refresh and target switch");
    }

    static void CheckRedirectResume()
    {
        const string sid = "redirect-session", requestId = "interception-job-302";
        var paused = J.Node(new {
            requestId, request = new { url = "https://web.whatsapp.com/login/" },
            resourceType = "Document", responseStatusCode = 302, responseStatusText = "Found",
            responseHeaders = new[] { new { name = "Location", value = "/login/qr" } }
        });
        foreach (bool unsupported in new[] { false, true })
        {
            var calls = new List<JsonNode>();
            Cdp transport = null;
            transport = new Cdp(raw => {
                var command = JsonNode.Parse(raw);
                calls.Add(command);
                int id = (int)command["id"];
                transport.Receive(unsupported && calls.Count == 1
                    ? J.Stringify(new { id, error = new { code = -32601, message = "Method not found" } })
                    : J.Stringify(new { id, result = new { } }));
            });
            patchPageRequest(transport, sid, paused);
            if (calls.Count != (unsupported ? 2 : 1) || J.S(calls[0], "method") != "Fetch.continueResponse" ||
                unsupported && J.S(calls[1], "method") != "Fetch.continueRequest" ||
                calls.Any(c => J.S(c, "sessionId") != sid || !JsonNode.DeepEquals(c["params"], J.Node(new { requestId }))))
                throw new Exception("302 must preserve Location and resume at the response stage");
        }
        foreach(var phrase in new[]{null,""," ","OK"}){
            var success=paused.DeepClone();
            success["responseStatusCode"]=200;
            success["responseStatusText"]=phrase;
            success["responseHeaders"]=new JsonArray(new JsonObject{["name"]="Content-Type",["value"]="text/html"});
            var calls=new List<JsonNode>();
            Cdp client=null;
            client=new Cdp(raw=>{
                var command=JsonNode.Parse(raw);
                calls.Add(command);
                client.Receive(J.Stringify(new{id=(int)command["id"],result=new{}}));
            });
            var page=new PatchPage{cdp=client,sid=sid};
            patchPages.Add(page);
            try{patchPageRequest(client,sid,success);}
            finally{patchPages.Remove(page);client.Close();}
            var sent=calls.Single();
            var args=sent["params"].AsObject();
            if(J.S(sent,"method")!="Fetch.continueResponse" || (int)args["responseCode"]!=200 ||
               (phrase=="OK" ? J.S(args,"responsePhrase")!="OK" : args.ContainsKey("responsePhrase")) ||
               !J.Stringify(args["responseHeaders"]).Contains("publickey-credentials-get=()"))
                throw new Exception("invalid intercepted response");
        }
        Console.WriteLine("PASS managed document without HTTP reason phrase");
        var rejected = new List<string>();
        Cdp broken = null;
        broken = new Cdp(raw => {
            var command = JsonNode.Parse(raw);
            rejected.Add(J.S(command, "method"));
            broken.Receive(J.Stringify(new { id = (int)command["id"], error = new { code = -32602, message = "Invalid params" } }));
        });
        patchPageRequest(broken, sid, paused);
        if (!rejected.SequenceEqual(new[] { "Fetch.continueResponse", "Fetch.failRequest" }))
            throw new Exception("response errors must not bypass the response policy");
        // A managed 200 carries a policy change. A protocol rejection must
        // never silently resume it with the original headers.
        var managed=paused.DeepClone();
        managed["responseStatusCode"]=200;
        managed["responseStatusText"]="";
        managed["responseHeaders"]=new JsonArray();
        var commands=new List<JsonNode>();
        Cdp failed=null;
        failed=new Cdp(raw=>{
            var cmd=JsonNode.Parse(raw);
            commands.Add(cmd);
            int id=(int)cmd["id"];
            failed.Receive(commands.Count==1
                ? J.Stringify(new{id,error=new{code=-32602,message="Invalid params"}})
                : J.Stringify(new{id,result=new{}}));
        });
        var managedPage=new PatchPage{cdp=failed,sid=sid};
        patchPages.Add(managedPage);
        try { patchPageRequest(failed,sid,managed); }
        finally { patchPages.Remove(managedPage); failed.Close(); }
        if(commands.Count!=2 || J.S(commands[0],"method")!="Fetch.continueResponse" ||
           !J.Stringify(commands[0]["params"]).Contains("publickey-credentials-get=()") ||
           J.S(commands[1],"method")!="Fetch.failRequest" ||
           J.S(commands[1]["params"],"errorReason")!="Failed" ||
           commands.Any(cmd=>J.S(cmd,"sessionId")!=sid || J.S(cmd["params"],"requestId")!=requestId))
            throw new Exception("unexpected managed document rejection handling");
        Console.WriteLine("PASS 302 response resume and legacy Chromium fallback");
    }

    static async Task CheckBrowserRecovery()
    {
        var saved=config;
        config=new Config { ownBar=false };
        try {
            using var window=new Control();
            foreach(var type in new[]{"ads","bit"}){
                var record=new Tab { navRetryUrl="invalid endpoint" };
                var tab=new Tab { type=type,key=type+":test",launchRecord=record,hwnd=window.Handle,windowPid=(uint)Environment.ProcessId };
                tabs.Add(tab);
                try {
                    if(type=="bit"){ tab.cdp=new Cdp(_=>{});tab.cdp.Close(); }
                    if(navWanted(tab)||!tab.OwnsWindow)throw new Exception("browser recovery fixture");
                    await inspectPatch(tab);
                    if(tab.navFailures!=1)throw new Exception("native bar prevented "+type+" connection recovery");
                    await inspectPatch(tab);
                    if(tab.navFailures!=1)throw new Exception("connection retry ignored backoff");
                    tab.navRetryAt=0;tab.windowPid=0;
                    await inspectPatch(tab);
                    if(tab.navFailures!=1)throw new Exception("connection retry lost window ownership");
                } finally { tabs.Remove(tab); }
            }
        } finally { config=saved; }
        Console.WriteLine("PASS browser recovery without custom navigation bar");
    }

    static async Task CheckGreenRecovery()
    {
        const string sid="switch-test",key="chrome:switch-test";
        var saved=config;
        config=new Config();
        try
        {
            void FailWrite(JsonObject change)
            {
                string before = config.Serialize();
                try { SaveGreenMode(change, () => throw new IOException("disk full fixture")); }
                catch (IOException)
                {
                    if (config.Serialize() != before || greenFor(key))
                        throw new Exception("failed mode write changed protection on next open");
                    return;
                }
                throw new Exception("mode write failure swallowed");
            }
            FailWrite(new JsonObject { ["global"] = true });
            FailWrite(new JsonObject { ["key"] = key, ["value"] = true });
            config.extra["greenMode"] = true;
            config.extra["greenOverrides"] = new JsonObject { [key] = false };
            FailWrite(new JsonObject { ["global"] = true });
            FailWrite(new JsonObject { ["key"] = key, ["value"] = null });
            string stored = null;
            SaveGreenMode(new JsonObject { ["key"] = key, ["value"] = true }, () => stored = config.Serialize());
            if (!greenFor(key) || stored != config.Serialize()) throw new Exception("green retry did not commit");
            Console.WriteLine("PASS green mode persistence failure retained protection and retry succeeded");
        }
        finally { config = saved; }
        config=new Config();
        var registrations=new HashSet<string>{"iso","main"};
        int reloads=0;
        string fail="Page.reload";
        Task reverse=null;
        bool flip=false,missingId=false;
        Cdp c=null;
        c=new Cdp(raw=>{
            var msg=JsonNode.Parse(raw);
            int id=(int)msg["id"];
            var method=J.S(msg,"method");
            if(method=="Page.reload")reloads++;
            if(fail==method){
                fail=null;
                c.Receive(J.Stringify(new{id,error=new{code=-32000,message="fixture rejection"}}));
                return;
            }
            var identifier=Guid.NewGuid().ToString();
            if(method=="Page.removeScriptToEvaluateOnNewDocument"){
                if(!registrations.Remove(J.S(msg["params"],"identifier")))throw new Exception("stale script identifier");
                if(flip){
                    flip=false;config.extra["greenMode"]=false;
                    reverse=applyGreen(null);
                }
            }
            if(method=="Page.addScriptToEvaluateOnNewDocument"){
                registrations.Add(identifier);
                if(missingId)identifier=null;
            }
            c.Receive(J.Stringify(new{id,result=new{identifier}}));
        });
        var owner=new Tab{key=key,type="chrome",pipe=c};
        var page=new PatchPage{cdp=c,sid=sid,isoId="iso",mainId="main"};
        c.pages.Add(sid);pending.Add(owner);patchPages.Add(page);injectBeforeMigration.Add(key);
        try {
            config.extra["greenMode"]=true;
            await applyGreen(null);
            if(await inspectPatch(owner)!="partial")throw new Exception("rejected green refresh reported ready");
            await applyGreen(null,"chrome:another");
            if(reloads!=1)throw new Exception("unrelated confirmation retried a failed refresh");
            await applyGreen(null);
            if(!page.green||reloads!=2||registrations.Count!=2)throw new Exception("rejected green refresh was never retried");
            config.extra["greenMode"]=false;
            fail="Page.addScriptToEvaluateOnNewDocument";
            await applyGreen(null);
            if(await inspectPatch(owner)!="partial")throw new Exception("partial registration reported ready");
            await applyGreen(null);
            if(page.green||reloads!=3||registrations.Count!=2)throw new Exception("partial registration not repaired");
            config.extra["greenMode"]=true;
            flip=true;
            await applyGreen(null);
            await reverse;
            if(page.green||reloads!=4||registrations.Count!=2)throw new Exception("superseded mode retained");
            page.ctx=42;
            page.chat=true;
            if(!DraftSessionReady(page,42,key))throw new Exception("recovered fixture not ready");
            missingId=true;
            config.extra["greenMode"]=true;
            await applyGreen(null);
            config.extra["greenMode"]=false;
            await applyGreen(null);
            if(DraftSessionReady(page,42,key)||reloads!=4||registrations.Count!=2||await inspectPatch(owner)!="partial")
                throw new Exception("uncertain registration accepted or duplicated");
        } finally {
            injectBeforeMigration.Remove(key);patchPages.Remove(page);pending.Remove(owner);c.Close();config=saved;
        }
        Console.WriteLine("PASS green mode rejection, partial registration and reversal");
    }

    static async Task CheckDestroyedTargetState()
    {
        var saved=config;
        config=new Config{downloadFolder=Path.GetTempPath()};
        Cdp client=null;
        client=new Cdp(raw=>{
            var request=J.Parse(raw);
            string sessionId="nav-"+J.S(request["params"],"targetId");
            client.Receive(J.Stringify(new{id=(int)request["id"],result=new{sessionId}}));
        });
        const string live="repair-live";
        try {
            await followTheme(client,"fixture",true);
            var at=Now;
            injectRepairs[live]=at;
            guardMisses[live]=1;
            var current=navSession(client,live);
            client.checkedGeminiPins.Add(live);
            client.pages.Add("old-session");
            client.pageTarget["old-session"]=live;
            client.Receive(J.Stringify(new{method="Target.detachedFromTarget",@params=new{sessionId="old-session",targetId=live}}));
            int repairs=injectRepairs.Count, misses=guardMisses.Count;
            for(int i=0;i<256;i++){
                string targetId="repair-closed-"+i;
                if(await navSession(client,targetId)!="nav-"+targetId)
                    throw new Exception("Missing navigation session");
                client.checkedGeminiPins.Add(targetId);
                injectRepairs[targetId]=at;
                guardMisses[targetId]=2;
                client.Receive(J.Stringify(new{method="Target.targetDestroyed",@params=new{targetId}}));
            }
            if(injectRepairs.Count!=repairs||guardMisses.Count!=misses)
                throw new Exception("destroyed targets retained repair state");
            if(injectRepairs[live]!=at||guardMisses[live]!=1)
                throw new Exception("session detach reset the live target cooldown");
            Console.WriteLine($"Target churn: {client.navSess.Count} sessions and {client.checkedGeminiPins.Count} pin checks after 256 closures, one target still live");
            if(client.navSess.Count!=1 || navSession(client,live)!=current || !client.checkedGeminiPins.SetEquals([live]))
                throw new Exception("Destroyed targets retained navigation state or evicted the live session");
        } finally {
            client.Close();config=saved;injectRepairs.Remove(live);guardMisses.Remove(live);
        }
        Console.WriteLine("PASS destroyed target cleanup and live session cooldown");
    }

    static async Task CheckManualRecheck()
    {
        var tab = new Tab { type = "chrome" };
        var first = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var states = new List<string>();
        int calls = 0;
        var monitor = new PatchMonitor(_ => ++calls == 1 ? first.Task : Task.FromResult("enabled"),
            t => t == tab, (_, status, _) => states.Add(status));
        monitor.RecheckSoon(tab, 0);
        var pending = monitor.tick([tab]);
        monitor.RecheckSoon(tab, 0);
        first.SetResult("ready");
        await pending;
        await monitor.tick([tab]);
        if (calls != 2 || !states.SequenceEqual(["enabled"]))
            throw new Exception("manual recheck lost to the previous inspection");
        Console.WriteLine("PASS manual recheck ignores pending status and runs on next tick");

        var queue = Enumerable.Range(0, 50).Select(_ => new Tab { type = "chrome" }).ToList();
        var inspected = new List<Tab>();
        var foreground = queue[^1];
        var crowded = new PatchMonitor(t => { inspected.Add(t); return Task.FromResult("ready"); },
            queue.Contains, (_, _, _) => { }, shown: t => t == foreground);
        foreach (var t in queue) crowded.RecheckSoon(t, 0);
        await crowded.tick(queue);
        if (!inspected.SequenceEqual(new[] { foreground, queue[0], queue[1] }))
            throw new Exception("Visible patch probe queued behind background pages or exceeded the batch limit");
        Console.WriteLine("PASS visible page checked in first batch of 50 due windows");
    }

    static async Task CheckInjectionRepair()
    {
        if (DraftDecision("Hello","en")!="ok" || DraftDecision("Hello中文","en")!="block" ||
            DraftDecision("原文","ja")!="block" || DraftDecision("明日です","ja")!="review" ||
            DraftDecision("原文","yue")!="review" || DraftDecision("你好","zh-CN")!="review" ||
            DraftDecision("𠀀","es")!="block" || DraftDecision("","en")!="block" ||
            FinalDraftDecision("中文","zh-CN","send")!="block" || FinalDraftDecision("中文","en","confirmed")!="block" ||
            FinalDraftDecision("中文","zh-CN","confirmed")!="review" || FinalDraftDecision("中文","yue","confirmed")!="block" ||
            FinalDraftDecision("中文","ja","send")!="block" || FinalDraftDecision("中文","yue","send")!="review" ||
            FinalDraftDecision("Hello","en","send")!="ok" || FinalDraftDecision("Hello原文","en","send")!="block" ||
            FinalDraftDecision(new string('a',12000),"en","send")!="ok" || FinalDraftDecision(new string('a',12001),"en","send")!="block" ||
            FinalDraftDecision("中文","en","inspect")!="match" || FinalDraftDecision("","en","inspect")!="match" ||
            FinalDraftDecision("中文","en","send")!="block" || FinalDraftDecision(new string('a',12001),"en","inspect")!="block" ||
            FinalDraftDecision("","en","media")!="ok" || FinalDraftDecision("","en","send")!="block" ||
            FinalDraftDecision("中文","en","media")!="block" || FinalDraftDecision("hello","en","media")!="block" ||
            FinalDraftDecision("Hello","en","voice")!="ok" || FinalDraftDecision("中文","yue","voice")!="block" ||
            FinalDraftDecision("hello","en","")!="block")
            throw new Exception("host draft decision");
        var headers=ChatPolicy(JsonNode.Parse("""[{"name":"permissions-policy","value":"camera=(self), publickey-credentials-get=*, microphone=()"},{"name":"Set-Cookie","value":"a=1"},{"name":"Set-Cookie","value":"b=2"}]""").AsArray());
        if (headers.Count!=3 || J.S(headers[2],"value")!="camera=(self), microphone=(), publickey-credentials-get=(), publickey-credentials-create=()" ||
            J.Stringify(FetchPatterns(true)).Contains("Response") || !J.Stringify(FetchPatterns(false)).Contains("web.whatsapp.com"))
            throw new Exception("chat permissions or green mode");
        const string sid="shared-session";
        var prior=(injectIsolated,injectMain);
        var scheduler=Js.UiSched;
        Js.UiSched=TaskScheduler.Default;
        int runs=0;
        Cdp c=null;
        var switching=new List<string>();
        JsonNode earlyRegistration=null;
        bool rejectLock=false,changeScope=false;
        int covered=0, readerRefusals=0;
        c=new Cdp(raw=>{
            var msg=JsonNode.Parse(raw);
            var method=J.S(msg,"method");
            if(method=="Page.getFrameTree"){
                c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{frameTree=new{frame=new{id="top",url="https://web.whatsapp.com/"}}}}));
                return;
            }
            if(method=="Page.createIsolatedWorld"){
                if(J.S(msg["params"],"worldName")!=WORLD || J.S(msg["params"],"frameId")!="top")
                    throw new Exception("wrong fallback world");
                if(changeScope)config.extra["greenMode"]=true;
                c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{executionContextId=87}}));
                return;
            }
            if(method.StartsWith("Page.")||method=="Fetch.enable"){
                switching.Add(method);
                if(method=="Page.addScriptToEvaluateOnNewDocument")earlyRegistration=msg["params"];
                if(rejectLock && method=="Page.addScriptToEvaluateOnNewDocument"){
                    c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{}}));
                    return;
                }
                c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{identifier=Guid.NewGuid().ToString()}}));
                return;
            }
            var expr=J.S(msg["params"],"expression");
            if(method=="Runtime.evaluate" && expr=="("+ReadSendEditor+")" && J.IsFalse(msg["params"]["returnByValue"])){
                // A browser that declines remote handles must keep its active
                // session and use the normal one-shot checks.
                readerRefusals++;
                c.Receive(J.Stringify(new{id=(int)msg["id"],error=new{code=-32000,message="unsupported handle"}}));
                return;
            }
            if(expr==inputLockSource.Value && J.N0(msg["params"],"contextId")==87){
                covered++;
                c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{result=new{type="undefined"}}}));
                return;
            }
            object value=expr switch {
                "typeof __btPump"=>"function",
                GUARD_PING_JS=>runs>0,
                "fixture-main"=>++runs,
                _=>throw new Exception("unexpected isolated reinjection")
            };
            c.Receive(J.Stringify(new{id=(int)msg["id"],result=new{result=new{value}}}));
        });
        var other=new Cdp(_=>{});
        try
        {
            CheckRedirectResume();
            await CheckReloadSession();
            await CheckManualRecheck();
            await CheckWaRepair();
            // CDP requests need the scheduler owned by this fixture, even with an inline reply.
            CheckCacheRouting();
            await CheckSendEditorReasons();
            await CheckEditorReader();
            injectIsolated="fixture-isolated";injectMain="fixture-main";
            await CheckGreenRecovery();
            await CheckBrowserRecovery();
            await CheckDestroyedTargetState();
            c.pages.Add(sid);other.pages.Add(sid);
            retryInjection(c,sid,"first");retryInjection(other,sid,"second");
            if (injectRetries[(c,sid)]!=1 || injectRetries[(other,sid)]!=1)throw new Exception("session collision");
            var page=new PatchPage{cdp=c,sid=sid};
            await EnsureDocumentScripts(page,42,true);
            await EnsureDocumentScripts(page,42,true);
            if (runs!=1)throw new Exception("main world not repaired exactly once");
            const string key="chrome:send-guard";
            var owner=new Tab{key=key,pipe=c};
            var saved=config;
            config=new Config();
            pending.Add(owner);
            patchPages.Add(page);
            try {
                foreach(var profile in new[]{key,"ads:demo","bit:demo"})
                    if(!QuietBrowserOptions(profile).Contains("--disable-notifications"))throw new Exception("duplicate native notifications");
                config.ordinaryChrome.Add(key);
                if(QuietBrowserOptions(key).Contains("--disable-notifications"))throw new Exception("ordinary notifications");
                config.ordinaryChrome.Clear();
                await registerInputLock(c,sid,key);
                await registerInputLock(c,sid,key);
                if(covered!=2 || !switching.SequenceEqual(new[]{"Page.enable","Page.addScriptToEvaluateOnNewDocument"}) ||
                    J.S(earlyRegistration,"worldName")!=WORLD ||
                    !J.IsTrue(earlyRegistration["runImmediately"]) ||
                    !J.S(earlyRegistration,"source").Contains("__btEarlySendLock"))
                    throw new Exception("standalone input lock not registered exactly once");
                await removeInputLock(c,sid,false);
                if(switching.Count!=3 || switching.Last()!="Page.removeScriptToEvaluateOnNewDocument")
                    throw new Exception("startup lock recovery must not reload the document");
                rejectLock=true;
                await registerInputLock(c,sid,key);
                if(covered!=3)throw new Exception("rejected registration left the live document unlocked");
                rejectLock=false;
                await registerInputLock(c,sid,key);
                if(covered!=4 || switching.Count(m=>m=="Page.addScriptToEvaluateOnNewDocument")!=3)
                    throw new Exception("failed lock registration not retried");
                changeScope=true;
                await registerInputLock(c,sid,key);
                if(covered!=4)throw new Exception("late input lock crossed a green-mode change");
                await removeInputLock(c,sid,true);
                if(switching.Last()!="Page.reload")throw new Exception("live lock not cleared on green mode");
                Console.WriteLine("PASS current document lock, registration retry and green-mode handoff");
                switching.Clear();
                config.extra["greenMode"]=true;
                await registerInputLock(c,sid,key);
                if(switching.Count!=0)throw new Exception("green mode installed an input lock");
                if(QuietBrowserOptions(key).Contains("--disable-notifications"))throw new Exception("green notifications");
                page.isoId="iso";page.mainId="main";
                await applyGreen(null);
                if(!page.green||!switching.SequenceEqual(new[]{"Page.removeScriptToEvaluateOnNewDocument","Page.removeScriptToEvaluateOnNewDocument","Page.addScriptToEvaluateOnNewDocument","Page.addScriptToEvaluateOnNewDocument","Fetch.enable","Page.reload"}))
                    throw new Exception("green reload before script switch");
                page.green=false;
                config.extra.Remove("greenMode");
                var hello=J.Node(new { op="hello",data=new { url="https://web.whatsapp.com" } });
                page.ctx=42;
                if(DraftSessionReady(page,42,key))throw new Exception("missing handshake");
                await handlePatchMessage(page,42,hello);
                if(!DraftSessionReady(page,42,key))throw new Exception("active session");
                var old=page.Lifetime;
                page.ctx=0;
                page.ctx=43;
                await handlePatchMessage(page,42,hello);
                if(!old.IsCancellationRequested || page.chat || DraftSessionReady(page,43,key))
                    throw new Exception("stale hello after reconnect");
                await handlePatchMessage(page,43,hello);
                if(!DraftSessionReady(page,43,key))throw new Exception("replayed handshake");
                if(readerRefusals!=2 || page.editorReader!=null || c.Closed)
                    throw new Exception("unsupported handles or stale hello changed session");
                c.pages.Remove(sid);
                if(DraftSessionReady(page,43,key))throw new Exception("detached session");
                sdLinks[key]=page;
                if(!DraftSessionReady(page,43,key))throw new Exception("desktop session");
                page.green=true;
                if(DraftSessionReady(page,43,key))throw new Exception("green session");
            } finally {
                sdLinks.Remove(key);
                patchPages.Remove(page);
                pending.Remove(owner);
                config=saved;
            }
            foreach(var host in new[]{"usc1.badoo.com","badoo.com","www.badoo.com","euw4.badoo.com"})
                if(!CHAT_URL.IsMatch($"https://{host}/pt-BR/messages/42") || CHAT_URL.IsMatch($"https://{host}/messages/?q=1") ||
                   CHAT_URL.IsMatch($"https://{host}/messages/"))throw new Exception("Badoo chat detection");
            foreach(var (url,expected) in new[]{
                ("https://eu-1.chat.example.test/messages/42",true),
                ("https://example.test/messages/42",false),
                ("http://uk.example.test/messages/42",false),
                ("https://uk.example.test/other/messages/42",false),
                ("https://uk.example.test.invalid/messages/42",false),
                ("https://other.test/messages/uk.example.test/messages/42",false),
                ("https://uk.badoo.com/messages/42",false)})
                if(MatchesChatDocument(new Uri(url),"*.example.test/messages/*")!=expected)
                    throw new Exception("regional document path or domain mismatch");
            foreach(var (url,expected) in new[]{
                ("https://uk.badoo.com/messages/42",true),("https://evilbadoo.com/messages/42",false),
                ("https://web.telegram.org/a/42",true),("https://web.telegram.org/else",false)})
                if(ChatDocuments.Any(pattern=>MatchesChatDocument(new Uri(url),pattern))!=expected)
                    throw new Exception("unexpected document scope");
            foreach(var resource in new[]{0,-1,5})
                try { GuardClient.ReadAsset("",resource); throw new Exception("invalid resource"); }
                catch(ArgumentOutOfRangeException) { }
            Console.WriteLine("PASS independent CDP sessions, main world recovery, Badoo inbox and resource bounds");
        }
        finally
        {
            injectRetries.Remove((c,sid));injectRetries.Remove((other,sid));
            c.Close();other.Close();
            (injectIsolated,injectMain)=prior;Js.UiSched=scheduler;
        }
    }

    static async Task CheckBackupGuard()
    {
        bool nested = false;
        try
        {
            await WithBackupGuard(async () => {
                if (!BackupProtected) throw new Exception("missing backup guard");
                registerIpcMaint();
                var manual = J.Node(await Bridge.Invoke("backupNow", new A(null)));
                if (!J.IsFalse(manual?["ok"]) || !J.S(manual,"error").Contains("备份"))
                    throw new Exception("Manual backup overlapped restore");
                await WithBackupGuard(() => { nested = true; return Task.FromResult<object>(null); });
                var update=J.Node(await ConfirmRelease("595"));
                if (J.S(update,"phase")!="error" || !J.S(update,"error").Contains("备份") || installingRelease)
                    throw new Exception("backup failed to block update");
                await shutdown();
                if (quitting || nested) throw new Exception("guard bypassed");
                throw new IOException("simulated import failure");
            });
        }
        catch (IOException) { }
        if (BackupProtected) throw new Exception("backup guard stuck");
        await WithBackupGuard(() => { pendingRestore = "test"; return Task.FromResult<object>(null); });
        if (!BackupProtected) throw new Exception("unguarded restart gap");
        pendingRestore = "";
        Console.WriteLine("PASS backup guard, nested import, failed import and pending restore");
    }

    static async Task CheckReleaseTransfer(JsonNode release)
    {
        var pending=new TaskCompletionSource<object>();
        int calls=0;
        Task<object> Query(){calls++;return pending.Task;}
        var first=SharedReleaseCheck(Query);
        if(first!=SharedReleaseCheck(Query)||calls!=1)throw new Exception("duplicate release check");
        pending.SetResult(true);
        if(!Equals(await SharedReleaseCheck(()=>Task.FromResult<object>(42)),42))throw new Exception("stale release check");
        Console.WriteLine("PASS shared release check and refresh");
        var bytes=new byte[123];bytes[1]=23;
        var asset=release["assets"][0];
        if(VerifiedAsset(release)!=null)throw new Exception("missing digest");
        asset["digest"]="sha256:"+Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
        var offer=VerifiedAsset(release)??throw new Exception("digest rejected");
        using var output=new FileStream(Path.GetTempFileName(),FileMode.Open,FileAccess.ReadWrite,FileShare.None,
            4096,FileOptions.DeleteOnClose | FileOptions.Asynchronous);
        long last=0;
        async Task Transfer(byte[] body, CancellationToken ct=default)
        {
            using var response=new HttpResponseMessage { Content=new ByteArrayContent(body) };
            await FastDownloader.CopyBody(response,output.SafeFileHandle,0,offer.Size,n=>last+=n,ct,offer.Size);
        }
        await Transfer(bytes);
        if(last!=123)throw new Exception("no progress");
        output.Position=0;await VerifyRelease(output,offer,default);
        bytes[1]++;
        try{await VerifyRelease(new MemoryStream(bytes),offer,default);throw new Exception("hash mismatch accepted");}
        catch(InvalidDataException){}
        foreach(var size in new[]{122,124}){
            try{await Transfer(new byte[size]);throw new Exception("bad size accepted");}
            catch(InvalidDataException){}
        }
        try{await Transfer(bytes,new CancellationToken(true));throw new Exception("cancel ignored");}
        catch(OperationCanceledException){}
        string original=@"C:\中文 路径\Commander";
        var args=SetupCommand("update.exe",original).ArgumentList;
        if(!args.Contains("/DIR="+original)||!args.Contains("/BTUPDATE")||!args.Contains("/SILENT")||!args.Contains("/NORESTART"))
            throw new Exception("setup arguments");
        var file="setup-511-"+new string('a',32)+".exe";
        if(!OwnedUpdate(file,511)||OwnedUpdate("my-setup.exe",511)||OwnedUpdate(file+".bak",511))throw new Exception("cleanup scope");
        Console.WriteLine("PASS update progress, cancellation, hash, size, arguments and cleanup scope");
    }
    static void CheckSharedReplies()
    {
        var file=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N")+".dat");
        try{
            var lib=new SharedReplies(file);
            JsonObject Data(params string[] names)=>new JsonObject{
                ["terms"]=new JsonArray(),["phrases"]=new JsonArray(names.Select(n=>(JsonNode)new JsonObject{["id"]=n,["title"]=n,["body"]="body"+n}).ToArray())};
            JsonObject Load(string key,JsonObject legacy)=>lib.Exchange(key,new JsonObject{["legacy"]=legacy},out _);
            JsonObject Write(string key,JsonObject old,JsonObject next)=>lib.Exchange(key,new JsonObject{["before"]=old.DeepClone(),["next"]=next},out _);
            var first=Load("desktop",Data("a"));
            var same=Data("a","b");same["phrases"][0]["id"]="copy";
            var second=Load("web",same);
            if(second["phrases"].AsArray().Count!=2)throw new Exception("duplicate migration");
            Write("desktop",first,Data());
            var edit=Data("a","b","c");edit["phrases"][1]["pinned"]=true;
            edit["terms"].AsArray().Add(new JsonObject{["id"]="t",["language"]="en",["source"]="一",["target"]="one"});
            Write("web",second,edit);
            lib=new SharedReplies(file);
            var check=Load("desktop",Data("a"));
            if(check["phrases"].AsArray().Count!=2||!J.IsTrue(check["phrases"][0]["pinned"])||J.S(check["terms"][0],"target")!="one"||
               check["phrases"].AsArray().Any(r=>J.S(r,"id")=="a"))throw new Exception("stale reply restored");
            JsonObject Offline(string source, bool remove)
            {
                var old=Data("b");
                old["phrases"][0]["body"]="offline version";
                var edited=remove?Data():old.DeepClone().AsObject();
                if(!remove)edited["phrases"][0]["body"]="offline edit";
                return lib.Exchange(source,new JsonObject{["legacy"]=old.DeepClone(),["before"]=old,["next"]=edited},out _);
            }
            var migrated=Offline("new-workspace",false)["phrases"].AsArray();
            if(migrated.Count!=3 || migrated.Count(x=>J.S(x,"id")=="b" && J.S(x,"body")=="bodyb")!=1 ||
               migrated.Count(x=>J.S(x,"id")!="b" && J.S(x,"body")=="offline edit")!=1)
                throw new Exception("First offline edit overwrote a shared reply with a colliding ID");
            if(!JsonNode.DeepEquals(migrated,Offline("new-workspace",false)["phrases"]))
                throw new Exception("Lost first receipt led to a duplicate or an overwrite");
            if(!JsonNode.DeepEquals(migrated,Offline("another-workspace",true)["phrases"]))
                throw new Exception("First offline deletion affected an unrelated shared reply");
            lib=new SharedReplies(file);
            if(!JsonNode.DeepEquals(migrated,Load("new-workspace",Data("b"))["phrases"]))
                throw new Exception("Restart reimported a migrated reply");
            Console.WriteLine("PASS shared replies migration, ID collisions, duplicate, concurrent delete, pin, terms, restart");
        }finally{File.Delete(file);File.Delete(file+".bak");}
    }

    static void CheckFollowupLimits()
    {
        var dir=Directory.CreateTempSubdirectory("signal-followup-");
        try {
            var store=new SignalBridge.ContactStore(dir.FullName);
            const string id="287b5d8d-4647-4387-a67f-b14e395cf200";
            var web=store.Read(id);
            web["fields"]["notes"]="";
            var local=J.Node(new{job=new string('x',2001),notes=new string('y',3000),city="B"});
            JsonObject Payload()=>SdWebBody(SdShared(SdMergeContact(local,null,web)),web["revision"],web["fields"]["notes"]);
            var oversized=Payload();
            if(SdFollowupProblem(oversized,out var blocked)?.Contains("职业")!=true || blocked!=null ||
               J.S(local,"job").Length!=2001 || J.S(oversized["fields"],"job").Length!=2001)
                throw new Exception("overlong field must remain intact and explain why sync paused");
            try {store.Write(id,oversized);throw new Exception("bridge accepted overlong field");}
            catch(SignalBridge.BridgeHttpException e) when(e.Message=="资料字段过长或格式无效"){}
            local["job"]=new string('z',2000);
            var corrected=Payload();
            corrected["records"].AsArray().Add(J.Node(new{id="a",time=1,content=new string('c',100000)}));
            if(SdFollowupProblem(corrected,out var body)!=null || J.S(J.Parse(body)["fields"],"notes").Length!=3000)
                throw new Exception("valid field or separately stored note rejected");
            store.Write(id,J.Parse(body));
            var saved=store.Read(id);
            if(J.N0(saved,"revision")!=1 || J.S(saved["fields"],"city")!="B" || J.S(saved["fields"],"job").Length!=2000)
                throw new Exception("sync failed to resume after correction");
            corrected["records"][0]["content"]=new string('c',100001);
            if(SdFollowupProblem(corrected,out _)?.Contains("100000")!=true)throw new Exception("overlong record");
            corrected["records"][0]["content"]="ok";
            corrected["records"][0]["id"]=new string('i',101);
            if(SdFollowupProblem(corrected,out _)?.Contains("编号")!=true)throw new Exception("overlong record id");
            corrected["records"]=new JsonArray(Enumerable.Range(0,10001).Select(i=>J.Node(new{id=i.ToString(),time=i,content="ok"})).ToArray());
            if(SdFollowupProblem(corrected,out _)?.Contains("10000")!=true)throw new Exception("record count limit");
            corrected["records"]=new JsonArray();
            corrected["baseNote"]=new string('n',SignalBridge.BridgeFollowup.BodyLimit);
            if(SdFollowupProblem(corrected,out _)?.Contains("容量")!=true)throw new Exception("sync size limit");
            string largeNote=new string('字',700000)+"😊";
            saved["fields"]["notes"]=largeNote;
            var before=SdShared(saved["fields"]);
            var edited=before.DeepClone();
            edited["job"]="new";
            var merged=SdShared(SdMergeContact(edited,before,saved));
            var fieldsOnly=SdWebBody(merged,saved["revision"],saved["fields"]["notes"]);
            if(fieldsOnly["fields"]["notes"]!=null || fieldsOnly["baseNote"]!=null ||
               SdFollowupProblem(fieldsOnly,out var small)!=null || J.Str(merged,"notes")!=largeNote ||
               J.Str(store.Write(id,J.Parse(small))["fields"],"job")!="new")
                throw new Exception("unchanged large note blocked unrelated update");
            merged["notes"]="";
            var clearNote=SdWebBody(merged,saved["revision"],saved["fields"]["notes"]);
            if(J.Str(clearNote["fields"],"notes")!="" || J.Str(clearNote,"baseNote")!=largeNote ||
               SdFollowupProblem(clearNote,out _)!=null)throw new Exception("explicit clear lost note baseline");
        } finally {dir.Delete(true);}
        Console.WriteLine("PASS Signal follow-up limits, local retention and corrected bridge write");
    }

    static void CheckFollowupSources()
    {
        var dir=Directory.CreateTempSubdirectory("signal-followup-sources-");
        try {
            var store=new SignalBridge.ContactStore(dir.FullName);
            const string id="287b5d8d-4647-4387-a67f-b14e395cf200";
            var seed=store.Read(id);
            seed["records"].AsArray().Add(J.Node(new{id="r",time=1,content="first"}));
            store.Write(id,seed);
            var web=store.Read(id);
            web["fields"]["notes"]="";
            var good=SdShared(SdMergeContact(null,null,web));
            if(good["records"].AsArray().Count!=1)throw new Exception("first sync failed to import bridge record");

            var damaged=good.DeepClone();
            damaged["records"]=new JsonArray((JsonNode)null);
            JsonObject merged=null;
            try {merged=SdShared(SdMergeContact(damaged,good,web));}
            catch(InvalidDataException) {}
            if(merged!=null){
                if(!crmEq(merged,good)){
                    var outgoing=SdWebBody(merged,web["revision"],web["fields"]["notes"]);
                    if(SdFollowupProblem(outgoing,out var body)!=null)throw new Exception("unexpected outbound validation");
                    store.Write(id,J.Parse(body));
                }
                throw new Exception("Invalid local row accepted, bridge record count after sync: "+store.Read(id)["records"].AsArray().Count);
            }
            void Reject(JsonNode local,JsonNode baseline,JsonObject remote)
            {
                var originals=(local?.ToJsonString(),baseline?.ToJsonString(),remote.ToJsonString());
                try {SdMergeContact(local,baseline,remote);throw new Exception("accepted damaged follow-up source");}
                catch(InvalidDataException) {}
                if(originals!=(local?.ToJsonString(),baseline?.ToJsonString(),remote.ToJsonString()))
                    throw new Exception("failed merge mutated input");
            }
            var duplicate=good.DeepClone();
            duplicate["records"].AsArray().Add(J.Node(new{id="r",time=2,content="second"}));
            Reject(duplicate,null,web);
            Reject(good,damaged,web);
            var brokenWeb=web.DeepClone().AsObject();
            brokenWeb["records"]=duplicate["records"].DeepClone();
            Reject(good,good,brokenWeb);
            Reject(JsonNode.Parse("""{"records":null}"""),good,web);
            Reject(new JsonObject(),good,web);
            const string key="signal:"+id,baseKey="sd:followup:v1:"+key;
            var snapshot=new JsonObject();
            if(SdFollowupSource(snapshot,key,baseKey)!=(null,null))throw new Exception("missing first-sync keys");
            void RejectSnapshot()
            {
                try {SdFollowupSource(snapshot,key,baseKey);throw new Exception("invalid snapshot treated as missing");}
                catch(InvalidDataException) {}
            }
            snapshot[CRM_DATA_KEY]=null;
            RejectSnapshot();
            snapshot[CRM_DATA_KEY]=new JsonObject{[key]=null};
            RejectSnapshot();
            snapshot[CRM_DATA_KEY]=new JsonObject();
            snapshot[baseKey]=new JsonObject{["shared"]=null};
            RejectSnapshot();
            snapshot[baseKey]["shared"]=good.DeepClone();
            var (absent,previous)=SdFollowupSource(snapshot,key,baseKey);
            if(absent!=null||!crmEq(previous,good))throw new Exception("missing contact no longer distinguished from bad data");
            if(!JsonNode.DeepEquals(store.Read(id)["records"],seed["records"]))throw new Exception("damaged source deleted bridge record");
            damaged["records"]=new JsonArray();
            var cleared=SdShared(SdMergeContact(damaged,good,web));
            store.Write(id,SdWebBody(cleared,web["revision"],web["fields"]["notes"]));
            if(store.Read(id)["records"].AsArray().Count!=0)
                throw new Exception("explicit deletion no longer works");
        } finally {dir.Delete(true);}
        Console.WriteLine("PASS Signal follow-up rejects damaged rows, duplicate IDs and bad baselines, permits explicit deletion");
    }

    static async Task CheckTranscriptPages()
    {
        CheckFollowupSources();
        CheckFollowupLimits();
        JsonNode Page(string id,bool older=true)=>new JsonObject{["oldest"]=id,["older"]=older};
        var pages=new Queue<JsonNode>(new[]{Page("a"),Page("b"),Page("b",false)});
        var result=await SdOlderPages(Page("a"),_=>Task.FromResult(pages.Dequeue()),_=>Task.CompletedTask);
        if(pages.Count!=0||result.Any())throw new Exception("transient history stall");
        int loads=0, position=100;
        JsonNode Load(){
            var page=Page(position.ToString(),position!=0);
            page["messages"]=new JsonArray(Enumerable.Range(position,101-position).Select(i=>(JsonNode)new JsonObject{["id"]=i.ToString(),["timestamp"]=i}).ToArray());
            return page;
        }
        var all=await SdOlderPages(Load(),_=>{loads++;position-=5;return Task.FromResult(Load());},_=>Task.CompletedTask);
        var ids=SdVisible(all).Select(m=>J.S(m,"id"));
        if(loads!=20||!ids.SequenceEqual(Enumerable.Range(0,101).Select(i=>i.ToString())))throw new Exception("automatic history paging");
        JsonObject Row(int i)=>new(){["id"]=i.ToString(),["timestamp"]=i};
        JsonNode Window(int start,bool older){
            var page=Page(start.ToString(),older);
            page["messages"]=new JsonArray(Enumerable.Range(start,100).Reverse().Select(Row).ToArray());
            return page;
        }
        var recent=Window(101,true);
        var early=Window(1,false);
        var partial=Page("151");
        partial["messages"]=new JsonArray(Enumerable.Range(151,49).Select(Row).ToArray());
        var sliding=await SdOlderPages(recent,limit=>limit==200?Task.FromResult(early):throw new Exception("history limit"),
            _=>Task.CompletedTask,newest:()=>Task.FromResult(partial));
        if(!SdVisible(sliding).Select(m=>J.S(m,"id")).SequenceEqual(Enumerable.Range(1,200).Select(i=>i.ToString())))
            throw new Exception("sliding window lost or reordered messages");

        var refresh=Window(102,true);
        refresh["messages"][0]["text"]="new";
        refresh["messages"][1]["text"]="edited";
        refresh["messages"][2]["deletedForEveryone"]=true;
        refresh["messages"][3]["expiresAt"]=1;
        refresh["messages"][4]["isViewOnce"]=true;
        early["removedIds"]=new JsonArray("196");
        var attempts=0;
        var merged=await SdOlderPages(recent,limit=>{
            if(limit!=200+100*attempts)throw new Exception("non-increasing limit");
            if(++attempts==1){
                var stalled=Page("101");
                stalled["messages"]=new JsonArray(Row(0));
                return Task.FromResult(stalled);
            }
            return Task.FromResult(attempts==6?early:recent);
        },ms=>ms<=3200?Task.CompletedTask:throw new Exception("backoff"),newest:()=>Task.FromResult(refresh));
        var visible=SdVisible(merged).ToArray();
        if(!visible.Select(m=>J.S(m,"id")).SequenceEqual(Enumerable.Range(0,196).Concat(new[]{200,201}).Select(i=>i.ToString()))||
            J.S(visible[^2],"text")!="edited"||J.S(visible[^1],"text")!="new")
            throw new Exception("history refresh or removal");
        foreach(var kind in new[]{"cycle","missing","stuck"}){
            int reads=0;
            Task<JsonNode> Read(int limit){
                if(++reads>6)throw new Exception("unbounded retry");
                return Task.FromResult(Page(kind=="missing"?"":kind=="cycle"&&reads==1?"b":"a"));
            }
            try{await SdOlderPages(Page("a"),Read,_=>Task.CompletedTask);}
            catch(InvalidDataException){continue;}
            throw new Exception("incomplete history accepted "+kind);
        }
        Console.WriteLine("PASS Signal history retries and incomplete export protection");
    }
    static void CheckShutdownLaunchGuard()
    {
        bool prior=quitting;
        try
        {
            quitting=true;
            if(!openBit("fixture","test").IsCompletedSuccessfully || !openAds("fixture","test").IsCompletedSuccessfully ||
               bitOpening.ContainsKey("fixture") || adsOpening.ContainsKey("fixture"))
                throw new Exception("Accepted browser launch during shutdown");
            closeTab(null).GetAwaiter().GetResult();
            Console.WriteLine("PASS shutdown rejects Bit/Ads launches and tolerates missing tab");
        }
        finally { quitting=prior; }
    }

    static int ResizeSurfaceTest()
    {
        Js.Init();
        int result=1;
        Js.Post(async ()=>{
            try{
                using var form=new MainForm(800,560,true){ShowInTaskbar=false,StartPosition=FormStartPosition.Manual,Left=-16000,Top=-16000};
                W.ShowWindow(form.Handle,W.SW.SHOWNA);
                var env=await Microsoft.Web.WebView2.Core.CoreWebView2Environment.CreateAsync(null,
                    Path.Combine(Path.GetTempPath(),"bc-resize-web-"+Guid.NewGuid().ToString("N")));
                await form.Web.EnsureCoreWebView2Async(env);
                var loaded=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                form.Web.NavigationCompleted+=(_,e)=>loaded.TrySetResult(e.IsSuccess);
                form.Web.NavigateToString("""<!doctype html><body><script>chrome.webview.addEventListener('message',e=>{if(e.data.ev==='resizing')document.documentElement.classList.toggle('bt-resizing',e.data.v)})</script>""");
                if(!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(10)))throw new Exception("WebView navigation");
                using var source=new Bitmap(720,1080);
                using(var g=Graphics.FromImage(source)){
                    g.Clear(Color.SteelBlue);
                    g.FillRectangle(Brushes.Orange,0,0,720,540);
                }
                using var stream=new MemoryStream();
                source.Save(stream,System.Drawing.Imaging.ImageFormat.Jpeg);
                using var frame=new Bitmap(1280,920);
                using var canvas=Graphics.FromImage(frame);
                foreach(bool wall in new[]{false,true})
                foreach(bool dark in new[]{true,false}){
                    form.SetSurfaceTheme(dark);
                    await form.CacheBackdrop(wall?Convert.ToBase64String(stream.ToArray()):"",50);
                    if(form.BackColor.ToArgb()!=form.Web.DefaultBackgroundColor.ToArgb())throw new Exception("theme mismatch");
                    form.SetResizing(true);
                    const string active="document.documentElement.classList.contains('bt-resizing')";
                    if(await form.ExecJs(active)!="true")throw new Exception("resize begin");
                    var samples=new List<double>();
                    for(int i=0;i<96;i++){
                        int dx=40*Math.Abs(i%24-12);
                        long start=System.Diagnostics.Stopwatch.GetTimestamp();
                        form.Size=new Size(700+dx,480+(i<48?0:dx/2));
                        if(form.Web.Bounds!=form.ClientRectangle)throw new Exception("stale WebView bounds");
                        var rect=form.ClientRectangle;
                        form.PaintSurface(canvas,rect);
                        samples.Add(System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds);
                        var a=frame.GetPixel(rect.Right-3,2);
                        var b=frame.GetPixel(rect.Right-3,rect.Bottom-3);
                        if(wall ? a.R<200||b.B<120 : a.ToArgb()!=form.BackColor.ToArgb()||b.ToArgb()!=form.BackColor.ToArgb())
                            throw new Exception("unpainted edge");
                        if(i%8==0)await Task.Delay(1);
                    }
                    form.SetResizing(false);
                    if(await form.ExecJs(active)!="false")throw new Exception("resize end");
                    samples.Sort();
                    Console.WriteLine($"PASS resize dark={dark} wallpaper={wall} samples={samples.Count} native P95={samples[91]:F2}ms");
                }
                CheckSignalRestore();
                result=0;
            }catch(Exception ex){Console.Error.WriteLine(ex);}
            finally{Application.ExitThread();}
        });
        Application.Run();
        return result;
    }

    static void CheckNotificationPictographs()
    {
        var fallback = Convert.FromBase64String(Core.ComposerFont.Value);
        if (fallback.Length < 48 || !fallback.AsSpan(0,4).SequenceEqual("wOF2"u8) ||
            System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(fallback.AsSpan(8)) != fallback.Length)
            throw new Exception("missing or truncated composer font");
        using var font = BrandTheme.UiFont(10);
        using var format = new StringFormat(StringFormatFlags.LineLimit) {Trimming=StringTrimming.EllipsisCharacter};
        var fontBytes = NotificationText.Icons.Font.GetAwaiter().GetResult();
        var index = NotificationText.Icons.Index;
        if (fontBytes == null || index.Count != 3963 || index.Values.Any(g=>g.Length<8 || g.Offset<0 ||
                g.Offset>fontBytes.Length-g.Length || !fontBytes.AsSpan(g.Offset,8).SequenceEqual(new byte[]{137,80,78,71,13,10,26,10})))
            throw new Exception("incomplete Unicode 18 notification assets");
        if (NotificationText.Icons.ReadFont(Path.Combine(AppContext.BaseDirectory,"absent-bridge.zip")) != null)
            throw new Exception("missing bridge must keep system rendering");
        // A same-size replacement must not be decoded with stale glyph offsets.
        string altered = Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N")+".zip");
        try {
            using (var archive=ZipFile.Open(altered,ZipArchiveMode.Create))
            using (var data=archive.CreateEntry("signalwebapp-main/public/fonts/NotoColorEmoji.ttf").Open()) {
                data.WriteByte((byte)(fontBytes[0]^1));
                data.Write(fontBytes,1,fontBytes.Length-1);
            }
            if (NotificationText.Icons.ReadFont(altered)!=null)
                throw new Exception("unverified replacement font passed verification");
        } finally { File.Delete(altered); }
        foreach (string key in index.Keys) {
            // The index strips VS16. Symbols such as © or ↗ must remain ordinary text without it.
            string sample = key.Length == 1 ? key + "\uFE0F" : key;
            using var label = new NotificationText(sample);
            if (label.Layout != "〇" || label.Original != sample)
                throw new Exception("unrecognized notification emoji " + key);
        }
        using var plainSymbols = new NotificationText("© ↗");
        if (plainSymbols.Layout != plainSymbols.Original) throw new Exception("plain text symbols became emoji");
        var seen = new HashSet<string>();
        foreach (string glyph in new[]{"🥹","😁","😄","🫠","👩‍💻","🇩🇪","👍🏽","1️⃣","❤️","❤‍🔥","👨‍👩‍👧‍👦"})
        {
            using var label = new NotificationText(glyph);
            if (label.Layout.Length != 1 || label.Original != glyph)
                throw new Exception("notification did not keep one cell per complete emoji");
            using var image = new Bitmap(100, 60);
            image.SetResolution(144,144);
            using var g = Graphics.FromImage(image);
            label.Draw(g,font,Brushes.Black,new Rectangle(0,0,100,60),format);
            using var bytes = new MemoryStream();
            image.Save(bytes,System.Drawing.Imaging.ImageFormat.Png);
            if (!seen.Add(Convert.ToBase64String(bytes.ToArray())))
                throw new Exception("two emoji rendered as the same missing glyph");
        }
        using var longText = new NotificationText(string.Concat(Enumerable.Repeat("🥹😁😄",18)));
        using var wrapped = new Bitmap(520, 180);
        wrapped.SetResolution(144,144);
        using var canvas = Graphics.FromImage(wrapped);
        longText.Draw(canvas,font,Brushes.Black,new Rectangle(0,0,520,180),format);
        if (!Enumerable.Range(0,520).Any(x=>Enumerable.Range(40,120).Any(y=>wrapped.GetPixel(x,y).A>0)))
            throw new Exception("emoji run did not wrap into the next line");
        Console.WriteLine("PASS notification emoji, joined sequences, flags, keycaps and 54-glyph wrapping");
    }
    static void CheckNativeTypography()
    {
        if (typeof(GuardClient).Assembly.GetType("BeyondShell.ActivationForm") != null)
            throw new Exception("retired activation form still present");
        // 无需创建 WebView 或查询实际托盘。只画未显示的控件。
        using var owner = new Form();
        using var mini = new GoogleTranslateWindow(owner);
        if (!mini.Controls.OfType<Button>().Single(b => b.Text.Contains("正在打开")).UseCompatibleTextRendering)
            throw new Exception("translation status text renderer");
        using var badge = new SignalPanel.AccountTrayBadge(0, "12") { ClientSize = new Size(28, 18) };
        foreach (var control in new Control[] { mini, badge })
        {
            // 首次创建 HWND 可能按显示器 DPI 更新客户区，先等尺寸确定再分配位图。
            _ = control.Handle;
            using var shot = new Bitmap(control.Width, control.Height);
            control.DrawToBitmap(shot, control.ClientRectangle);
            var box = control == mini ? new Rectangle(mini.Padding.Top, 2, mini.Width / 3, mini.Padding.Top - 4)
                : badge.ClientRectangle;
            if (!new Rectangle(Point.Empty, shot.Size).Contains(box))
                throw new Exception($"text region moved during rendering: {control.GetType().Name} {shot.Size} {box}");
            int midtones = 0;
            for (int y = box.Top; y < box.Bottom; y++)
                for (int x = box.Left; x < box.Right; x++)
                {
                    var c = shot.GetPixel(x, y);
                    if (c.R > c.B + 12) throw new Exception("subpixel color fringe in " + control.GetType().Name);
                    if (c.R is > 85 and < 190) midtones++;
                }
            if (midtones < 4) throw new Exception("missing smooth text in " + control.GetType().Name);
        }
        Console.WriteLine("PASS Google title and Signal tray text");
    }

    sealed partial class WarnCard
    {
        static void CheckTextRendering()
        {
            var previous=BrandTheme.Mode;
            try {
                foreach(var mode in new[]{"light","dark"}) {
                    BrandTheme.Mode=mode;
                    using var card=new WarnCard { Text="出海指挥舱 · 操作提示", Detail="内存只剩 2.9 GB，请保存工作。\nSignal & 工作区 939 MB" };
                    card.ClientSize=new Size(card.S(440),card.S(150));
                    using var sample=new Bitmap(card.Width,card.Height);
                    using var g=Graphics.FromImage(sample);
                    g.Clear(BrandTheme.P.Top);
                    using var paint=new PaintEventArgs(g,card.ClientRectangle);
                    card.OnPaint(paint);
                    // Compare with a local render, independent of Windows fonts and display scaling on the runner.
                    using var reference=new Bitmap(card.Width,card.Height);
                    using var expected=Graphics.FromImage(reference);
                    expected.Clear(BrandTheme.P.Top);
                    expected.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                    using var body=BrandTheme.UiFont(10);
                    var box=new Rectangle(card.S(14),card.S(69),card.Width-card.S(28),card.Height-card.S(80));
                    using var ink=new SolidBrush(BrandTheme.P.Text);
                    using var format=new StringFormat(StringFormatFlags.LineLimit){Trimming=StringTrimming.EllipsisCharacter};
                    expected.DrawString(card.Detail,body,ink,box,format);
                    for(int y=box.Top;y<box.Bottom;y++)
                        for(int x=box.Left;x<box.Right;x++)
                            if(reference.GetPixel(x,y)!=sample.GetPixel(x,y))
                                throw new Exception("multiline notice layout or smoothing differs: "+mode);
                }
            } finally { BrandTheme.Mode=previous; }
            Console.WriteLine("PASS multiline notification typography in light and dark");
        }

        public static void CheckRouting()
        {
            CheckTextRendering();
            var action=NoticeRoute.Action;
            var silent=NoticeRoute.Silent;
            if(RouteNotice("warn",true,false,false,false,true,false)!=action ||
               RouteNotice("warn",true,true,false,false,true,false)!=silent ||
               RouteNotice("warn",true,false,true,false,true,false)!=silent ||
               RouteNotice("warn",false,false,false,true,true,false)!=silent ||
               RouteNotice("warn",true,false,false,false,false,false)!=NoticeRoute.Status ||
               RouteNotice("warn",false,false,false,false,true,true)!=NoticeRoute.Status ||
               RouteNotice("warn",false,false,false,false,true,false)!=NoticeRoute.Warning ||
               new[]{"info","ok"}.Any(k=>RouteNotice(k,false,false,false,false,true,false)!=NoticeRoute.Status))
                throw new Exception("incorrect notice routing");
            using var card=new WarnCard();
            current=card;
            try{
                card.SetBoundsNoActivate(-16000,-16000,420,144);
                var before=W.GetForegroundWindow();
                card.ShowNoActivate();
                if(!card.ShowWithoutActivation || (W.ExStyle(card.Handle)&0x08000088)!=0x08000088 ||
                   !card.IsShown || W.GetForegroundWindow()!=before)throw new Exception("warning activation");
                var message=Message.Create(card.Handle,(int)W.WM_MOUSEACTIVATE,0,0);
                card.WndProc(ref message);
                if(message.Result!=3)throw new Exception("mouse activation");
                card.lastTick=100;
                card.OnMouseEnter(EventArgs.Empty);
                card.Advance(8200);
                if(card.IsDisposed)throw new Exception("hover expired");
                card.OnMouseLeave(EventArgs.Empty);
                card.Advance(15199);
                if(card.IsDisposed)throw new Exception("early warning expiry");
                card.Advance(15200);
                if(!card.IsDisposed||current!=null)throw new Exception("warning did not expire");
                using var manual=new WarnCard();
                current=manual;
                manual.OnMouseClick(new MouseEventArgs(MouseButtons.Left,1,manual.Width-12,12,0));
                if(!manual.IsDisposed||current!=null)throw new Exception("close button");
                using var exit=new WarnCard();
                current=exit;
                Dismiss();
                if(!exit.IsDisposed||current!=null)throw new Exception("warning cleanup");
            }finally{Dismiss();}
            Console.WriteLine("PASS notice tiers, non-activation, hover, expiry, close and cleanup");
        }
    }

    static void CheckForegroundHandoff()
    {
        static Form Window() => new Form { StartPosition = FormStartPosition.Manual, Left = -16000, Top = -16000 };
        static bool Above(nint upper, nint lower)
        {
            for (int i = 0; i < 1024 && upper != 0; i++)
            {
                upper = W.GetWindow(upper, 2 /* GW_HWNDNEXT */);
                if (upper == lower) return true;
            }
            return false;
        }
        var saved = hostHwnd;
        using var outside = Window();
        using var host = Window();
        try
        {
            outside.Show();
            host.Show();
            hostHwnd = host.Handle;
            int focusChanges = 0;
            outside.Activated += (_, _) => focusChanges++;
            outside.Deactivate += (_, _) => focusChanges++;
            foreach (var action in new[] { "hide", "dock", "lower", "park", "drag", "signal" })
            foreach (bool switched in new[] { false, true })
            {
                using var page = Window();
                outside.Activate();
                host.Activate();
                page.Show(host);
                var tab = new Tab { hwnd = page.Handle, windowPid = (uint)Environment.ProcessId,
                    type = "capture", lifted = action != "dock", mode = action == "dock" ? "dock" : "child" };
                // Let pending activation messages settle before testing the transition.
                var initial = switched ? outside.Handle : page.Handle;
                Application.DoEvents();
                W.SetForegroundWindow(initial);
                for (int i = 0; i < 50 && W.GetForegroundWindow() != initial; i++)
                {
                    Thread.Sleep(10);
                    Application.DoEvents();
                }
                if (W.GetForegroundWindow() != initial ||
                    W.GetWindow(tab.hwnd, W.GW_OWNER) != hostHwnd ||
                    (!switched && !Above(hostHwnd, outside.Handle)))
                    throw new Exception($"Foreground fixture failed for {action}, switched={switched}");
                focusChanges = 0;
                switch (action)
                {
                    case "lower":
                        if (!changeLift(tab, false)) throw new Exception("Lower failed");
                        break;
                    case "signal":
                        tab.type = SdType;
                        tab.key = "foreground-test";
                        if (!SdHideBackground(tab, null)) throw new Exception("Signal hide failed");
                        break;
                    case "park": parkTab(tab); break;
                    case "drag": HideGestureSurface(tab); break;
                    default: showTab(tab, false); break;
                }
                Application.DoEvents();
                if (focusChanges != 0 || W.GetForegroundWindow() != (switched ? outside.Handle : hostHwnd) ||
                    (!switched && !Above(hostHwnd, outside.Handle)) ||
                    (action != "lower" && W.IsWindowVisible(tab.hwnd)))
                    throw new Exception($"Foreground changed unexpectedly for {action}, switched={switched}");
            }
            using var owner=new MainForm(640,480,true){StartPosition=FormStartPosition.Manual,Location=new Point(-16000,-16000)};
            owner.Show();
            hostHwnd=owner.Handle;
            using var browser=Window();
            browser.Owner=owner;
            using var popup=new MenuWindow(owner);
            menuWin=popup;
            BindMenuDismiss(popup);
            foreach(var target in new Form[]{owner,browser,outside}){
                outside.Activate();
                owner.Activate();
                if(target==browser)browser.Show();
                menuDone=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
                menuAt = (-16000, -16000);
                menuRequest++;
                handleMenuReply(popup, new JsonObject { ["k"] = "pick", ["request"] = menuRequest - 1, ["id"] = "old" });
                if (menuDone == null) throw new Exception("Previous item selected after menu switch");
                popup.Show();
                popup.Activate();
                Application.DoEvents();
                if(W.GetForegroundWindow()!=popup.Handle)throw new Exception("Menu activation fixture");
                focusChanges=0;
                W.SetForegroundWindow(target.Handle);
                Application.DoEvents();
                handleMenuReply(popup, new JsonObject { ["k"] = "size", ["request"] = menuRequest, ["w"] = 80, ["h"] = 80 });
                if(popup.Visible||W.GetForegroundWindow()!=target.Handle||
                   target!=outside&&(focusChanges!=0||!Above(owner.Handle,outside.Handle)))
                    throw new Exception($"Menu dismissal changed foreground for {target==owner}/{target==browser} outside changes={focusChanges}, popup={popup.Visible}, foreground={W.GetForegroundWindow()==target.Handle}, z={Above(owner.Handle,outside.Handle)}");
            }
            menuWin=null;
            Console.WriteLine("PASS foreground handoff and external focus preservation");
        }
        finally { hostHwnd = saved; }
    }

    static void CheckSignalRestore()
    {
        using var host=new Form{ShowInTaskbar=false,StartPosition=FormStartPosition.Manual,Left=-16000,Top=-16000};
        using var client=new Panel{Dock=DockStyle.Fill};
        using var background=new Panel{Dock=DockStyle.Fill};
        host.Controls.Add(client);host.Controls.Add(background);
        var tab=new Tab{type=SdType,mode="child",hwnd=client.Handle,windowPid=(uint)Environment.ProcessId};
        W.ShowWindow(host.Handle,W.SW.SHOWNA);
        for(int i=0;i<10;i++){
            W.ShowWindow(host.Handle,W.SW.SHOWMINNOACTIVE);
            W.ShowWindow(host.Handle,W.SW.SHOWNOACTIVATE);
            win32.raise(background.Handle);
            if(!W.IsWindowVisible(tab.hwnd)||W.GetWindow(host.Handle,GW_CHILD)!=background.Handle)throw new Exception("Signal restore fixture");
            tab.parked=true;
            RestoreSignalSurface(tab,host.Handle);
            if(W.GetWindow(host.Handle,GW_CHILD)!=background.Handle)throw new Exception("parked Signal raised");
            tab.parked=false;
            RestoreSignalSurface(tab,host.Handle);
            if(W.GetWindow(host.Handle,GW_CHILD)!=tab.hwnd)throw new Exception("Signal obscured after restore");
        }
        Console.WriteLine("PASS Signal taskbar restore with covering sibling x10");
        var region=W.CreateRectRgn(0,0,0,0);
        try{
            tab.wantShown=true;
            for(int i=0;i<10;i++){
                int width=client.Width,height=client.Height;
                if(!topClip(tab,width,height,0))throw new Exception("Signal initial clip");
                if(W.SetWindowRgn(tab.hwnd,W.CreateRectRgn(0,0,0,0),true)==0)throw new Exception("Signal mask fixture");
                win32.raise(background.Handle);
                RestoreThemeClip(tab,width,height);
                RestoreSignalSurface(tab,host.Handle);
                if(W.GetWindowRgn(tab.hwnd,region)<=1 || W.GetWindow(host.Handle,GW_CHILD)!=tab.hwnd)
                    throw new Exception("Signal still clipped or covered after theme presentation");
                tab.settled=true;
                HideGestureSurface(tab);
                host.Left+=5;
                win32.raise(background.Handle);
                RestoreSignalSurface(tab,host.Handle);
                if(!tab.gestureHidden||tab.wantShown!=true||!W.IsWindowVisible(tab.hwnd)||
                   W.GetWindowRgn(tab.hwnd,region)!=1||W.GetWindow(host.Handle,GW_CHILD)!=background.Handle)
                    throw new Exception("Signal drag should mask without hiding or raising");
                EndGestureSurface(tab);
                if(tab.gestureHidden||tab.settled||tab.clipKey!=""||client.Width!=width||client.Height!=height)
                    throw new Exception("Signal move retained stale placement");
                if(!topClip(tab,width,height,0)||W.GetWindowRgn(tab.hwnd,region)<=1)
                    throw new Exception("Signal still masked after equal-size move");
                RestoreSignalSurface(tab,host.Handle);
                if(W.GetWindow(host.Handle,GW_CHILD)!=tab.hwnd)throw new Exception("Signal behind wallpaper after drag");
            }
        }finally{W.DeleteObject(region);}
        Console.WriteLine("PASS Signal drag mask, same-size reclip and sibling restore x10");
    }
    static void CheckTranscriptZip()
    {
        var shortFile=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N")+".zip");
        try{
            var sample=Enumerable.Range(0,4000).Select(i=>(JsonNode)new JsonObject{["text"]="id-"+i}).ToArray();
            SdZip(shortFile,sample,"chars:50000","short");
            using var archive=ZipFile.OpenRead(shortFile);
            var chunks=archive.Entries.Select(entry=>{
                using var input=new StreamReader(entry.Open());
                var all=input.ReadToEnd();
                if(all.Length>50000)throw new Exception("short volume exceeded limit");
                return all.Split("\r\n\r\n",2)[1];
            });
            if(string.Join("\r\n\r\n",chunks)!=string.Join("\r\n\r\n",sample.Select(SdLine)))throw new Exception("short message mismatch");
        }finally{File.Delete(shortFile);}
        var dates=new[]{new DateTime(2026,1,31,12,0,0),new DateTime(2026,2,1,12,0,0),new DateTime(2026,2,2,12,0,0)};
        var rows=dates.Select((day,i)=>(JsonNode)new JsonObject{
            ["text"]="message-"+i+(i==1?new string('界',200010):""),
            ["timestamp"]=new DateTimeOffset(day).ToUnixTimeMilliseconds(),
            ["direction"]=i==1?"outgoing":"incoming",["authorTitle"]="Alex"
        }).ToArray();
        using var output=new StringWriter();
        SdWriteText(output,rows,"fixture",default);
        if(output.ToString()!=$"Signal · fixture · {rows.Length} 条（不含附件内容）\r\n\r\n"+string.Join("\r\n\r\n",rows.Select(SdLine)))
            throw new Exception("TXT export changed messages");
        try{SdWriteText(TextWriter.Null,rows,"fixture",new CancellationToken(true));throw new Exception("TXT cancellation ignored");}
        catch(OperationCanceledException){}
        Console.WriteLine("PASS streamed TXT and cancellation");
        foreach(var mode in new[]{"day","month","week","chars:50000","chars:100000","chars:200000"}){
            var file=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N")+".zip");
            try{
                SdZip(file,rows,mode,"fixture");
                using var zip=ZipFile.OpenRead(file);
                if(zip.Entries.Count!=(mode is "month" or "week"?2:3))throw new Exception("volume count "+mode);
                var bodies=zip.Entries.Select(entry=>{
                    using var r=new StreamReader(entry.Open());
                    r.ReadLine();r.ReadLine();return r.ReadToEnd();
                }).ToArray();
                if(string.Join("\r\n\r\n",bodies)!=string.Join("\r\n\r\n",rows.Select(SdLine)))throw new Exception("split changed messages "+mode);
                if(mode=="week"&&!bodies[0].Contains("message-1"))throw new Exception("week start");
            }finally{File.Delete(file);}
        }
        Console.WriteLine("PASS desktop ZIP volumes");
    }
    static void CheckSignalOrder()
    {
        var cfg=new Config();
        cfg.groups.Add(new Group{id="chat",name="聊天"});
        const string key="signalDesktop:Account4";
        var ws=new List<SideWs>{
            new(){key="chrome:1",type="chrome",group="chat"},
            new(){key="bit:2",type="bit",group="chat"},
            new(){key=key,type="signalDesktop",group="chat"},
            new(){key="signalDesktop:Account2",type="signalDesktop"}
        };
        var path=Path.Combine(Path.GetTempPath(),Guid.NewGuid()+".json");
        try{
            foreach(var move in new[]{("g:chat","bit:2"),("g:chat","chrome:1"),("signalDesktop","signalDesktop:Account2")}){
                var r=SidebarOrder.Move(cfg.groups,cfg.sidebarOrder,ws,move.Item1,key,move.Item2,"before");
                cfg.sidebarOrder=r.order;ws[2].group=r.newGroup;
                if(r.newGroup!=null)cfg.groupOf[key]=r.newGroup;else cfg.groupOf.Remove(key);
                File.WriteAllText(path,cfg.Serialize());
                cfg=Config.Load(path);
                var order=cfg.sidebarOrder[move.Item1];
                if(order.IndexOf(key)<0||order.IndexOf(key)+1!=order.IndexOf(move.Item2)||
                    cfg.groupOf.GetValueOrDefault(key)!=r.newGroup)throw new Exception("Signal order lost");
            }
        }finally{File.Delete(path);}
        Console.WriteLine("PASS Signal mixed and standalone sidebar persistence");
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern nint SendMessageW(nint hwnd,uint msg,nint wparam,nint lparam);
    static void CheckLiveIcon(MainForm win)
    {
        var iconDir=Directory.CreateTempSubdirectory("commander-icon-");
        try{
            string leaf="icon-"+new string('A',64)+".ico";
            var marker=Path.Combine(iconDir.FullName,"window-icon.txt");
            var original=Path.Combine(iconDir.FullName,"default.ico");
            using(var file=File.Create(original))SystemIcons.Application.Save(file);
            using(var file=File.Create(Path.Combine(iconDir.FullName,leaf)))SystemIcons.Information.Save(file);
            win.RefreshWindowIcon(iconDir.FullName,original);
            var old=win.Icon;
            File.WriteAllText(marker,leaf);
            win.RefreshWindowIcon(iconDir.FullName,original);
            var custom=win.Icon;
            if(custom==null||custom==old||SendMessageW(win.Handle,0x7f,1,0)!=custom.Handle)throw new Exception("icon update missed");
            File.WriteAllText(marker,"default");
            win.RefreshWindowIcon(iconDir.FullName,original);
            if(win.Icon==custom||win.Icon==null||SendMessageW(win.Handle,0x7f,1,0)!=win.Icon.Handle)throw new Exception("icon reset missed");
            using var unopened=new MainForm(640,480,false);
            unopened.RefreshWindowIcon(iconDir.FullName,original);
            var owned=unopened.Icon;
            if(owned==null || owned.Handle==IntPtr.Zero)throw new Exception("missing unopened window icon");
            unopened.Dispose();
            try {
                if(owned.Handle!=IntPtr.Zero)throw new Exception("owned icon kept alive after direct dispose");
            } catch(ObjectDisposedException) { }
            Console.WriteLine("PASS live window icon and reset without activation");
            Console.WriteLine("PASS unopened window icon released on direct dispose");
        }finally{win.RefreshWindowIcon();iconDir.Delete(true);}
    }

    static async Task CheckStorageReceipts()
    {
        var previous=Js.UiSched;
        Js.UiSched=TaskScheduler.Default;
        const string key="receipt-fixture";
        try{
            int attempts=0;
            Cdp c=null;
            c=new Cdp(raw=>{
                int id=JsonNode.Parse(raw)["id"].GetValue<int>();
                attempts++;
                if(attempts==3)sdLinks[key].ctx++;
                c.Receive(J.Stringify(new{id,result=new{result=new{value=attempts==2}}}));
            });
            sdLinks.Add(key,new PatchPage{ctx=1,cdp=c,sid="fixture"});
            var change=new JsonObject{[AiKeys.TranslateConfigPrefix+"a.test"]=new JsonObject{["newValue"]=new JsonObject{["lang"]="en"}}};
            if(!await DeliverSettings(key,change)||attempts!=2)throw new Exception("missing page retry");
            if(await DeliverSettings(key,change)||attempts!=3)throw new Exception("stale context retry");
            var now=DateTime.UtcNow;
            var name="upload-"+new string('a',32)+".png";
            if(!ExpiredScratch(name,now.AddDays(-3),now)||ExpiredScratch(name,now,now)||
                ExpiredScratch("icon-"+new string('a',64)+".ico",now.AddDays(-7),now)||ExpiredScratch("my.tmp",now.AddDays(-3),now))
                throw new Exception("scratch scope");
            if(PatchTransport.DescribeError(System.Net.Http.HttpRequestError.ProxyTunnelError)==PatchTransport.DescribeError(System.Net.Http.HttpRequestError.NameResolutionError))
                throw new Exception("ambiguous transport error");
            Console.WriteLine("PASS page confirmations, stale contexts, file scope and network classes");
        }finally{sdLinks.Remove(key);Js.UiSched=previous;}
    }

    static void CheckSafety()
    {
        foreach (var rate in new[] { 8000, 11025, 12000, 15999, 16000, 22050, 44100, 48000, 96000, 768000 })
        {
            using var capture = new LoopbackRecorder();
            for (int i=0; i<rate; i++) capture.Push(i < rate / 2 ? 0.5f : -0.5f, rate);
            var wav = capture.Wav();
            if (capture.Seconds != 1 || wav.Length != 32044 || BitConverter.ToInt32(wav,24) != 16000 ||
                BitConverter.ToInt32(wav,40) != 32000 || BitConverter.ToInt16(wav,44) != 16384 ||
                BitConverter.ToInt16(wav,wav.Length-2) != -16384)
                throw new Exception("unexpected WAV duration or signal at " + rate);
        }
        Console.WriteLine("PASS 8 to 768 kHz synthetic input preserves WAV duration and signal");
        using (var capture = new LoopbackRecorder())
        {
            // 自动停止按整包判断，最后一包可能横跨转写服务的时长上限。
            const int rate = 8000;
            for (int i = 0; i < rate * LoopbackRecorder.MaxSeconds + 80; i++) capture.Push(0.5f, rate);
            var wav = capture.Wav();
            SignalBridge.BridgeSpeech.CheckWave(wav);
            if (capture.Seconds != LoopbackRecorder.MaxSeconds || wav.Length != 44 + 600 * 32000 ||
                BitConverter.ToInt32(wav, 40) != wav.Length - 44 || BitConverter.ToInt16(wav, wav.Length - 2) != 16384)
                throw new Exception("unexpected WAV at the recording limit");
            Console.WriteLine("PASS final audio packet fits transcription limit");
        }
        listenRec = new LoopbackRecorder();
        listenState = "recording";
        listenFinish("stopped");
        if (listenRec != null || listenState != "error" || string.IsNullOrEmpty(listenError))
            throw new Exception("empty recording left the recorder active");
        listenOp("listenCancel").GetAwaiter().GetResult();
        if (listenState != "idle") throw new Exception("cancel failed to reset recording");
        if (!AppLock.Valid("123456") || AppLock.Valid("123456\n") || AppLock.Valid("１２３４５６"))
            throw new Exception("PIN must be six ASCII digits");
        string root = AppContext.BaseDirectory;
        if (PatchPagePath(root, "sub/../background/test.js") != null ||
            PatchPagePath(root, @"sub\..\BACKGROUND\test.js") != null ||
            PatchPagePath(root, "sub/../home.html") == null)
            throw new Exception("patch page boundary");
        var vault = new SignalBridge.TranslationVault("");
        var input = new JsonObject { ["cache"] = new JsonObject {
            ["kind"]="bubble", ["isViewOnce"]=false, ["disappearing"]=false, ["room"]="r", ["messageId"]="m" } };
        var zh = vault.Identify(input, "zh-CN", "hello");
        var en = vault.Identify(input, "en", "hello");
        if (zh == null || en == null || zh == en || zh != vault.Identify(input, " ", "hello") || en != vault.Identify(input, " en ", "hello"))
            throw new Exception("bubble language isolation");

        string file = Path.GetTempFileName();
        try
        {
            File.WriteAllBytes(file, Maint.writeZip([("a", new byte[] { 1 }), ("目录/b", new byte[] { 2 })]));
            using var zip = ZipFile.OpenRead(file);
            if (zip.Entries.Count != 2 || zip.GetEntry("目录/b") == null) throw new Exception("Diagnostic ZIP entries missing");
            foreach(var entry in zip.Entries) {
                using var stream=entry.Open();
                if(stream.ReadByte()!=(entry.Name=="a"?1:2) || stream.ReadByte()!=-1) throw new Exception("Diagnostic ZIP data mismatch");
            }
        }
        finally { File.Delete(file); }
    }

    static void CheckNavIconCache()
    {
        var icons = new NavIconCache();
        const string url = "https://tabs.invalid/a";
        string host = NavIconCache.Host(url);
        if (icons.NeedsIcon(NavIconCache.Host("about:blank"), 0) || !icons.NeedsIcon(host, 0))
            throw new Exception("navbar icon origin");
        icons.Remember(host, "", 10);
        if (icons.NeedsIcon(host, 600009) || !icons.NeedsIcon(host, 600010))
            throw new Exception("navbar icon retry window");
        icons.Remember(host, "icon", 600011);
        if (icons.ForUrl("https://tabs.invalid/b") != "icon" || icons.ForUrl("https://tabs.invalid:8443/b") != "" ||
            icons.NeedsIcon(host, 1200011) || new NavIconCache().ForUrl(url) != "")
            throw new Exception("navbar icon isolation");
        for (int i = 0; i < 200; ++i) icons.Remember($"host{i}.invalid", "value", 600012);
        if (icons.ForUrl(url) != "" || icons.ForUrl("https://host0.invalid") != "value")
            throw new Exception("navbar icon eviction");
        icons.Remember("later.invalid", "new", 2400013);
        if (icons.ForUrl("https://host199.invalid") != "" || icons.ForUrl("https://later.invalid") != "new")
            throw new Exception("navbar icon expiry");
    }

    static void CheckDownloadList(MainForm owner)
    {
        CheckNavIconCache();
        CheckDownloadBubble();
        var dir=Directory.CreateTempSubdirectory("download-list-");
        var conn=new Cdp(_=>{}){downloadFolder=dir.FullName};
        var tab=new Tab {id=12,pipe=conn,type="chrome"};
        var oldId=activeId;
        tabs.Add(tab);
        activeId=tab.id;
        try {
            string Begin() {
                string guid=Guid.NewGuid().ToString();
                DownloadEvent(conn,"Browser.downloadWillBegin",J.Node(new {guid,suggestedFilename="fixture.txt"})).GetAwaiter().GetResult();
                return guid;
            }
            void Progress(string guid,string state) {
                var pending=DownloadEvent(conn,"Browser.downloadProgress",J.Node(new {guid,state,receivedBytes=4,totalBytes=8}));
                long limit=Environment.TickCount64+4000;
                while(!pending.IsCompleted){
                    Application.DoEvents();
                    if(Environment.TickCount64>=limit)throw new Exception("download stalled");
                    Thread.Sleep(1);
                }
                pending.GetAwaiter().GetResult();
                Application.DoEvents();
                if(!W.IsWindowEnabled(owner.Handle)||owner.OwnedForms.OfType<BrandDialog>().Any())
                    throw new Exception("download completion must not open a prompt or disable the main window");
            }
            var first=Begin();
            var second=Begin();
            File.WriteAllText(Path.Combine(dir.FullName,first),"one");
            File.WriteAllText(Path.Combine(dir.FullName,second),"two");
            Progress(second,"inProgress");
            var status=DownloadRows(conn)[0];
            if(J.S(status,"state")!="inProgress" || J.N0(status,"received")!=4 || J.N0(status,"total")!=8)
                throw new Exception("download progress");
            Progress(first,"completed");
            Progress(second,"completed");
            Progress(second,"completed");
            var rows=DownloadRows(conn).AsArray();
            if(rows.Count!=2||J.S(rows[0],"name")!="fixture (1).txt"||J.S(rows[1],"name")!="fixture.txt"||
                rows.Any(r=>J.S(r,"state")!="completed")||!conn.newDownload||conn.downloads.Count!=0||
                rows.ToJsonString().Contains(dir.Name)||File.ReadAllText(conn.recentDownloads[0].Path)!="two")
                throw new Exception("download completion, names, duplicate or disclosure");
            var other=new Cdp(_=>{});
            if(!CanShowDownloads(conn)||CanShowDownloads(other)||DownloadRows(other).AsArray().Count!=0)
                throw new Exception("download scope");
            using var popup=new MenuWindow(owner);
            menuWin=popup;
            var pendingMenu=showMenuAt(null,-16000,-16000,"light",conn);
            if(!W.IsWindowEnabled(owner.Handle)||menuDone==null||downloadMenu!=conn)
                throw new Exception("opening list must leave owner enabled");
            overlay=true;
            handleMenuReply(popup,J.Node(new {k="pick",request=menuRequest,id=first}));
            if(!pendingMenu.IsCompleted||pendingMenu.Result!=null||menuDone!=null||downloadMenu!=null)
                throw new Exception("locked menu may not reveal files");
            overlay=false;
            menuWin=null;
            if(!CanShowDownloads(conn)||DownloadRows(conn).AsArray().Count!=2)
                throw new Exception("missing files after unlock");
            var selected=conn.recentDownloads[0];
            if(selected.Id!=second || DownloadFiles.DownloadLocation(selected.Path).Arguments!="/select,\""+Path.Combine(dir.FullName,"fixture (1).txt")+"\""
                || downloadMenu!=null || menuDone!=null || !W.IsWindowEnabled(owner.Handle))
                throw new Exception("manual selection must use the final filename only");
            File.Move(selected.Path,Path.Combine(dir.FullName,"moved.txt"));
            try { DownloadFiles.DownloadLocation(selected.Path);throw new Exception("missing item opened an unrelated path"); }
            catch(FileNotFoundException) {}
            string live=Begin();
            for(int i=0;i<32;i++)Progress(Begin(),"canceled");
            if(conn.recentDownloads.Count!=31||conn.downloads.Count!=1||conn.downloads[live].State!="inProgress")
                throw new Exception("history must be bounded without losing active downloads");
            Console.WriteLine("PASS nonmodal download list, progress, same name, scope, lock, resume, cancel and retention");
        } finally {
            overlay=false; menuWin=null; finishMenu(null);
            tabs.Remove(tab);activeId=oldId;dir.Delete(true);
        }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if(Thread.CurrentThread.GetApartmentState()!=ApartmentState.STA)throw new Exception("WebView2 requires an STA entry point");
        if(args is ["--snapshots"]){CheckStorageSnapshots();return 0;}
        if(args is ["--shared-replies"]){CheckSharedReplies();return 0;}
        if(args is ["--transport"]){Task.Run(TransportChecks.Run).GetAwaiter().GetResult();return 0;}
        if(args is ["--transcript"]){CheckTranscriptPages().GetAwaiter().GetResult(); CheckTranscriptZip();return 0;}
        if(args is ["--foreground"]) { CheckForegroundHandoff(); return 0; }
        if(args is ["--google-mini"] or ["--google-mini","--offscreen"] or ["--google-window"]) {
            try { CheckGoogleMini(args[0]=="--google-window", args.Length==2); return 0; }
            catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        }
        if(args is ["--send-guard"]){CheckInjectionRepair().GetAwaiter().GetResult();return 0;}
        if(args is ["--model-fixture", var root]){CheckModelLifecycle(root).GetAwaiter().GetResult();return 0;}
        if(args is ["--model-lifecycle"]){RunModelFixture();return 0;}
        if(args is ["--window-ready"]){RunModelFixture();CheckWindowReady().GetAwaiter().GetResult();return 0;}
        if(args is ["--config-recovery"]){CheckConfigRecovery();IdleConfigSaver.CheckResponsive();return 0;}
        if(args is ["--chrome-recovery"]){CheckChromeRecovery().GetAwaiter().GetResult();return 0;}
        if(args is ["--client-fixture", var clientToken, ..])
        {
            using var done = EventWaitHandle.OpenExisting(clientToken);
            return done.WaitOne(15000) ? 0 : 1;
        }
        if(args is ["--exit-fixture"])return 0;
        if(args is ["--browser-profiles"]){CheckBrowserProfiles().GetAwaiter().GetResult();return 0;}
        if(args is ["--workspace-files"]){CheckStorage();return 0;}
        if(args is ["--resize-surface"])return ResizeSurfaceTest();
        if (args is ["--check-shared-route", var busy, var blocked])
        {
            var queue = new SignalBridge.TranslationQueue();
            if (queue.Remaining(blocked).ms is <= 0 or > 60000) return 2;
            using var cancel = new CancellationTokenSource(350);
            try { using var slot = queue.Enter(busy, false, cancel.Token).GetAwaiter().GetResult(); return 3; }
            catch (OperationCanceledException) { return 0; }
        }
        if(args is ["--notice-tiers"]){
            Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
            CheckNativeTypography();
            CheckNotificationPictographs();
            WarnCard.CheckRouting();
            // Outgoing warnings belong to their source bubble (sites-bubbles.cjs).
            // No second, cross-window notification collector should remain.
            const System.Reflection.BindingFlags flags = System.Reflection.BindingFlags.Static |
                System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.NonPublic;
            if (typeof(Core).GetField("TR_KIND", flags) != null || typeof(Core).GetField("trHealth", flags) != null)
                throw new Exception("Retired translation health collector still registered");
            Js.Init();
            using var owner=new MainForm(800,560,false){ShowInTaskbar=false,StartPosition=FormStartPosition.Manual,Left=-16000,Top=-16000};
            mainWin=owner;
            owner.Show();
            CheckDownloadList(owner);
            int shown=0;
            using var close=new System.Windows.Forms.Timer{Interval=50};
            close.Tick+=(_,_)=>{
                var dialog=Application.OpenForms.OfType<BrandDialog>().FirstOrDefault();
                if(dialog!=null){shown++;dialog.DialogResult=DialogResult.OK;}
            };
            close.Start();
            alertAction("静默","跳过",true);
            alertAction("手动打开失败","测试");
            alertAction("手动打开失败","重复");
            Application.DoEvents();
            mainWin=null;
            if(shown!=1||lastAction!="手动打开失败")throw new Exception("manual alert or duplicate suppression");
            Console.WriteLine("PASS BrandDialog manual only, no duplicate");
            return 0;
        }
        CheckSafety();
        Task.Run(CheckFinalHardening).GetAwaiter().GetResult();
        if (args.Contains("--hardening")) return 0;
        if(args.Contains("--icon-only")){using var win=new MainForm(960,640,false);_ = win.Handle;CheckLiveIcon(win);return 0;}
        // 比特登录夹具会先创建隐藏窗体。WinForms 的 DPI 和异常模式必须在第一个句柄之前确定。
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        if (!args.Contains("--layout"))
        {
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        }
        DesktopShortcut.CheckMigration();
        CheckHotPaths();
        var startupContext = SynchronizationContext.Current;
        CheckBrowserProfiles().GetAwaiter().GetResult();
        if (!ReferenceEquals(startupContext, SynchronizationContext.Current))
            throw new InvalidOperationException("Browser fixtures left a new synchronization context before native startup");
        Console.WriteLine("PASS hidden browser fixtures preserve the startup thread context");
        CheckInjectionRepair().GetAwaiter().GetResult();
        CheckStorageReceipts().GetAwaiter().GetResult();
        var mixer = new LoopbackRecorder.SpeechMix(48000);
        if (mixer.Mix(0,0,0,0,2)!=0 || mixer.Mix(.5f,.5f,0,0,1)!=.5f ||
            mixer.Mix(0,.5f,-.5f,0,2)!=0 || mixer.Mix(.75f,.5f,.25f,0,2)!=.375f ||
            mixer.Mix(.25f,0,0,.25f,6,true)<.16f) throw new Exception("speech downmix");
        for(int i=0;i<1500;i++) mixer.Mix(0,.5f,-.5f,0,2);
        if(mixer.Mix(0,.5f,-.5f,0,2)<.49f) throw new Exception("phase cancellation");
        for(int i=0;i<1000;i++) mixer.Mix(.75f,.5f,.25f,0,2);
        if(mixer.Mix(.75f,.5f,.25f,0,2)!=.375f) throw new Exception("phase recovery");
        if(!Core.MissingSpeechDependency("0xC0000135") || Core.MissingSpeechDependency("0xC000007B"))
            throw new Exception("speech dependency classification");
        Console.WriteLine("PASS mono, stereo, silence, inverted stereo and surround speech");
        CheckSignalOrder();
        var badge = new Tab { unread = 4, signalCounts = new(){[7703]=2} };
        if (AcceptUnread(badge,0,new(),100) || AcceptUnread(badge,0,new(),200) ||
            AcceptUnread(badge,4,new(){[7703]=2},300) || AcceptUnread(badge,0,new(),1500) ||
            badge.unread != 4 || badge.signalCounts[7703]!=2 ||
            !AcceptUnread(badge,0,new(),2600) || badge.unread != 0 ||
            !AcceptUnread(badge,5,new(){[7703]=3},2800) ||
            AcceptUnread(badge,5,new(){[7704]=3},3000) ||
            !AcceptUnread(badge,5,new(){[7704]=3},4100) || badge.signalCounts.ContainsKey(7703))
            throw new Exception("Unread snapshot confirmation");
        Console.WriteLine("PASS transient unread drops, confirmed clear and Signal count changes");
        var requested = new JsonObject { ["a"] = null, ["b"] = new JsonObject() };
        foreach (var invalid in new JsonNode[] { null, new JsonObject(), JsonNode.Parse("""{"skipped":["other"]}""") })
        {
            try { CrmAcknowledgedSkips(invalid, requested); throw new Exception("unconfirmed write accepted"); }
            catch (InvalidDataException) { }
        }
        if (!CrmAcknowledgedSkips(JsonNode.Parse("""{"skipped":["a"]}"""), requested).SetEquals(new[]{"a"}))
            throw new Exception("CRM conflict ignored");
        if(LatestInstallerUrl!="https://github.com/ericmueller266-tech/beyond-commander-releases/releases/latest/download/BeyondCommander-Setup.exe" ||
           LatestInstallerUrl==InstallerUrl(511))throw new Exception("manual download must target the latest public installer");
        var asset=new JsonObject{["name"]="BeyondCommander-Setup.exe",["state"]="uploaded",["size"]=123,["browser_download_url"]=InstallerUrl(511)};
        var release=new JsonObject{["tag_name"]="build-511",["assets"]=new JsonArray(asset),["draft"]=false,["prerelease"]=false};
        if(PublishedBuild(release)!=511)throw new Exception("official installer not recognized");
        if (Taskbar.Label(0)!="" || Taskbar.Label(1)!="1" || Taskbar.Label(99)!="99" || Taskbar.Label(100)!="99+")
            throw new Exception("taskbar count");
        foreach (int n in new[]{1,99,100})
        {
            using var artwork=Taskbar.Badge(n);
            if (artwork.GetPixel(0,0).A!=0 || !Enumerable.Range(0,4096).Any(i=>artwork.GetPixel(i%64,i/64).G>220))
                throw new Exception("taskbar artwork");
        }
        Console.WriteLine("PASS native unread overlay 0/1/99/99+");
        Task.Run(TransportChecks.Run).GetAwaiter().GetResult();
        CheckBackupGuard().GetAwaiter().GetResult();
        CheckReleaseTransfer(release).GetAwaiter().GetResult();
        foreach(var flag in new[]{"draft","prerelease"}){
            release[flag]=true;
            if(PublishedBuild(release)!=0)throw new Exception("unpublished build offered");
            release[flag]=false;
        }
        asset["state"]="starter";
        if(PublishedBuild(release)!=0)throw new Exception("incomplete installer offered");
        asset["state"]="uploaded";asset["browser_download_url"]=InstallerUrl(510);
        if(PublishedBuild(release)!=0)throw new Exception("incorrect installer offered");
        Console.WriteLine("PASS public installer validation");
        if(!AiModels.ProviderError(401,Array.Empty<byte>()).Contains("认证失败")||
           !AiModels.ProviderError(429,"""{"error":{"code":"insufficient_quota"}}"""u8.ToArray()).Contains("额度不足")||
           !AiModels.ProviderError(429,Array.Empty<byte>()).Contains("限流"))throw new Exception("provider error classification");
        var work=Directory.CreateTempSubdirectory("downloads-").FullName;
        try{
            var files=Enumerable.Range(1,4).AsParallel().Select(i=>{
                var id=Guid.NewGuid().ToString("D");
                File.WriteAllText(Path.Combine(work,id),i.ToString());
                return DownloadFiles.FinishDownload(work,id,"同名 文件.txt");
            }).ToArray();
            if(files.Distinct().Count()!=4||files.Select(File.ReadAllText).Distinct().Count()!=4)throw new Exception("download collision");
            foreach(var completed in files){
                var locate=DownloadFiles.DownloadLocation(completed);
                if(locate.UseShellExecute || Path.GetFileName(locate.FileName)!="explorer.exe" ||
                   locate.Arguments!="/select,\""+completed+"\"")throw new Exception("must select the final file without running it");
            }
            try{DownloadFiles.DownloadLocation(Path.Combine(work,"missing"));throw new Exception("selected missing file");}
            catch(FileNotFoundException){}
            try{DownloadFiles.FinishDownload(work,Guid.NewGuid().ToString("D"),@"..\bad.txt");throw new Exception("download path escaped");}
            catch(InvalidDataException){}
            var path=Path.Combine(work,"config.json");
            File.WriteAllText(path,new Config{downloadFolder=work}.Serialize());
            var saved=Config.Load(path);
            if(saved.downloadFolder!=work)throw new Exception("download folder lost");
            var previous=JsonNode.Parse(saved.Serialize());
            previous["downloadAccel"]=true;
            File.WriteAllText(path,previous.ToJsonString());
            var migrated=Config.Load(path);
            if(migrated.downloadFolder!=work || migrated.Serialize().Contains("downloadAccel"))
                throw new Exception("retired acceleration setting still persisted");
        }finally{Directory.Delete(work,true);}
        Console.WriteLine("PASS concurrent same-name downloads and saved folder");
        var pin=new Pin{id="p",target="tab",url="https://gemini.google.com/app",lastUrl="https://accounts.google.com/signin?continue=test"};
        if(PinnedTabs.StartUrl(pin)!=pin.url)throw new Exception("stale sign-in restored");
        pin.lastUrl=pin.url+"/previous";
        foreach(var redirect in new[]{"https://accounts.google.com/AccountChooser","https://gemini.google.com/oauth?code=test&state=sample"}){
            PinnedTabs.Compose(new(){pin},new(){new JsonObject{["id"]="tab",["url"]=redirect}},()=>{});
            if(PinnedTabs.StartUrl(pin)!=pin.url+"/previous")throw new Exception("sign-in overwrote last page");
        }
        if(EstimateBrowserBand(96)!=86||EstimateBrowserBand(144)!=129||EstimateBrowserBand(192)!=172||
            !PinnedTabs.TransientLogin(pin.url,"https://gemini.google.com/logout")||
            PinnedTabs.TransientLogin(pin.url,"https://gemini.google.com/app/a-login-note"))throw new Exception("DPI or pin redirect");
        Console.WriteLine("PASS transient authentication targets do not replace pinned addresses");
        string tag=$"https://github.com/{PublicRepo}/releases/tag/build-571";
        if(ReleaseTag(new Uri(tag))!=571||ReleaseTag(new Uri(tag+"?tag=5"))!=0||ReleaseTag(new Uri(tag.Replace("github.com","example.com")))!=0)
            throw new Exception("untrusted release tag");
        if(!Path.IsPathFullyQualified(DownloadFiles.WindowsDownloads()))throw new Exception("Downloads path missing");
        var resumed=new SdLaunchIntent(1,true,false);
        resumed.Select(2);resumed.Select(4);
        if(resumed.Background||resumed.Quiet||resumed.Epoch!=4)throw new Exception("Signal click lost");
        var startup=new SdLaunchIntent(4,false,true);
        if(!startup.Quiet||startup.Background)throw new Exception("Signal auto-start focus");
        startup.Select(5);
        if(startup.Quiet||startup.Epoch!=5)throw new Exception("Signal startup click lost");
        JsonNode Probe(Exception error)=>startup.ReadTargets(()=>error==null?Task.FromResult<JsonNode>(new JsonArray()):Task.FromException<JsonNode>(error)).GetAwaiter().GetResult();
        for(int cycle=0;cycle<2;cycle++){
            if(Probe(new TaskCanceledException())!=null||Probe(new HttpRequestException())!=null||
                Probe(new System.Text.Json.JsonException())!=null||Probe(null) is not JsonArray)
                throw new Exception("Signal startup did not recover from transient failure");
        }
        for(int i=0;i<3;i++)Probe(new HttpRequestException());
        try{Probe(new HttpRequestException());throw new Exception("Signal startup retries not bounded");}
        catch(Exception e) when(e.InnerException is HttpRequestException){}
        try{Probe(new InvalidDataException());throw new Exception("Signal invalid response accepted");}
        catch(InvalidDataException){}
        Console.WriteLine("PASS Signal background launch selection");
        const string snapshot="""{"version":1,"revision":0,"items":[]}""";
        foreach(var response in new[]{snapshot,"{\"ok\":true,\"value\":"+snapshot+"}"})
            if(ParseSignalLibrary(200,response)["items"] is not JsonArray)throw new Exception("Signal library response");
        foreach(var bad in new[]{"{}","{\"ok\":false}","{\"version\":1,\"revision\":0}"}){
            bool rejected=false;try{ParseSignalLibrary(200,bad);}catch{rejected=true;}
            if(!rejected)throw new Exception("invalid library accepted");
        }
        Console.WriteLine("PASS Signal library direct and wrapped responses");
        const string profile=@"D:\Signal Profiles\A";
        foreach(var arg in new[]{"--user-data-dir=\""+profile+"\"","\"--user-data-dir="+profile+"\"","--user-data-dir \""+profile+"\""}) {
            if(!SdMatchesProfile("Signal.exe "+arg,profile)||SdMatchesProfile("Signal.exe "+arg,profile+"1")||
               SdMatchesProfile("Signal.exe "+arg+" "+arg,profile))throw new Exception("Signal profile match");
        }
        if(args.Contains("--signal-start-only"))return 0;
        CheckTranscriptPages().GetAwaiter().GetResult();
        CheckTranscriptZip();
        if(args.Contains("--transcript-only"))return 0;
        CheckSharedReplies();
        var desktop=new Tab{type=SdType,signalWebPort=7703,unread=SdTitleCount("Signal (2)")};
        var web=new Tab{unread=5,signalCounts=new(){[7703]=2}};
        if(desktop.unread!=2 || SdTitleCount("Signal")!=0 || SdTitleCount("(3) Signal")!=3 ||
            UniqueUnread(new[]{desktop,web})!=5 || UniqueUnread(new[]{desktop})!=2)
            throw new Exception("Signal unread count mismatch");
        desktop.signalWebPort=7704;
        if(UniqueUnread(new[]{desktop,web})!=7)throw new Exception("Separate accounts merged");
        var local=J.Parse("""{"name":"Alice","notes":"keep","records":[{"id":"d","time":2,"content":"desktop"}]}""");
        var webContact=J.Parse("""{"revision":3,"fields":{"city":"NY"},"records":[{"id":"w","time":1,"content":"web"}]}""").AsObject();
        var combined=SdMergeContact(local,null,webContact);
        var payload=SdWebBody(SdShared(combined),webContact["revision"],JsonValue.Create(""));
        if(J.Str(combined,"city")!="NY"||J.Str(combined,"notes")!="keep"||J.Str(payload["fields"],"name")!="Alice"||J.Str(payload["fields"],"notes")!="keep"||
           J.Items(payload["records"]).Count()!=2||!crmEq(SdMergeContact(combined,SdShared(combined),payload),combined))
            throw new Exception("Follow-up merge must preserve both sources and converge");
        webContact["fields"]["notes"]="other";
        var conflict=SdMergeContact(local,null,webContact);
        if(J.Str(conflict,"notes")!="other" || !J.Items(conflict["records"]).Any(r=>J.Str(r,"content").Contains("keep")))
            throw new Exception("Follow-up note conflict lost a version");
        if (args.Contains("--files")) { WarnCard.CheckRouting(); CheckShutdownLaunchGuard(); CheckSignalRestore(); CheckStorage(); return 0; }
        if (Path.GetFileNameWithoutExtension(Environment.ProcessPath) != "LaunchSmoke" ||
            !File.Exists(Path.Combine(AppContext.BaseDirectory,"resources","app","ui","index.html")))
            throw new InvalidOperationException("Run from a staged LaunchSmoke build with UI assets.");
        if (args.Contains("--layout")) return LayoutTest();
        Environment.SetEnvironmentVariable("LOCALAPPDATA", Path.Combine(AppContext.BaseDirectory, "test-profile"));
        Application.ThreadException += (_, e) => {
            Console.Error.WriteLine(e.Exception);
            Application.ExitThread();
        };
        Js.Init();
        initConfig(); initAppLock(); registerIpc();
        int result = 1;
        Js.Post(async () => {
            try {
                Console.WriteLine("Starting isolated native host");
                mainWin = new MainForm(960,640,false);
                hostHwnd = mainWin.Handle;
                Console.WriteLine("Created native window");
                CheckLiveIcon(mainWin);
                mainWin.Web.CoreWebView2InitializationCompleted += (_, e) => {
                    Console.WriteLine("WebView2 initialized: "+e.IsSuccess);
                    if (!e.IsSuccess) return;
                    var web = mainWin.Web.CoreWebView2;
                    web.NavigationCompleted += (_, n) => Console.WriteLine($"Navigation {n.IsSuccess}, HTTP {n.HttpStatusCode}");
                    web.WebMessageReceived += (_, m) => {
                        var channel = JsonNode.Parse(m.WebMessageAsJson)?["c"]?.ToString();
                        if (channel is "state" or "__uiReady") Console.WriteLine("UI sent "+channel);
                    };
                };
                await mainWin.InitWebAsync("");
                Console.WriteLine("First render received");
                await CheckPage();
                await mainWin.RecreateWebAsync("");
                Console.WriteLine("Second render received");
                await CheckPage();
                if (tabs.Count != 0) throw new Exception("Unexpected workspace");
                if(args.Length==2 && args[0]=="--signal-preview")await PreviewSignal(uint.Parse(args[1]));
                Console.WriteLine("PASS native WebView2 first render, IPC and recreation");
                result = 0;
            } catch (Exception e) { Console.Error.WriteLine(e); }
            finally {
                quitting = true;
                mainWin?.Dispose();
                Application.ExitThread();
            }
        });
        Application.Run();
        return result;
    }

    static async Task PreviewSignal(uint pid)
    {
        if(Environment.GetEnvironmentVariable("GITHUB_ACTIONS")!="true"||pid==0||
           !string.Equals(W.ProcessImage(pid),Environment.GetEnvironmentVariable("CLIENT"),StringComparison.OrdinalIgnoreCase)||
           !W.CommandLineOf(pid).Contains("test-signal-0"))throw new Exception("Expected disposable Signal client");
        for(int i=0;i<32;i++){
            if(await mainWin.ExecJs("(()=>{const b=Array.from(document.querySelectorAll('button')).find(n=>n.textContent.trim()==='跳过引导');if(!b)return false;b.click();return true;})()")=="true")break;
            await sleep(150);
        }
        await sleep(700);
        initWindowGroup();
        mainWin.Bounds=new Rectangle(0,0,1280,800);
        await sleep(900);
        await mainWin.ExecJs("document.querySelector('#btnSettings').click()");
        for(int i=0;i<30;i++){
            if(await mainWin.ExecJs("Array.from(document.querySelectorAll('.setrow')).some(n=>n.textContent.includes('壁纸主题')&&n.querySelector('input[type=file]'))")=="true")break;
            await sleep(150);
        }
        var wallpaper=Convert.ToBase64String(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,"resources","app","ui","alpine.jpg")));
        await mainWin.ExecJs("(()=>{const picker=Array.from(document.querySelectorAll('.setrow')).find(n=>n.textContent.includes('壁纸主题')).querySelector('input[type=file]');const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob('"+wallpaper+"'),c=>c.charCodeAt(0))],'alpine.jpg',{type:'image/jpeg'}));picker.files=dt.files;picker.dispatchEvent(new Event('change',{bubbles:true}));})()");
        for(int i=0;i<50;i++){
            if(await mainWin.ExecJs("document.documentElement.hasAttribute('data-wallpaper')")=="true")break;
            await sleep(150);
        }
        if(await mainWin.ExecJs("document.documentElement.hasAttribute('data-wallpaper')")!="true")throw new Exception("Wallpaper import failed");
        await mainWin.ExecJs("Array.from(document.querySelectorAll('#modalRoot button')).findLast(n=>n.textContent.trim()==='完成')?.click()");
        await sleep(1500);
        if(overlay)throw new Exception("Settings still visible");
        using(var home=new Bitmap(mainWin.Width,mainWin.Height)){
            using(var g=Graphics.FromImage(home))g.CopyFromScreen(mainWin.Left,mainWin.Top,0,0,home.Size);
            using var jpg=new MemoryStream();
            home.Save(jpg,System.Drawing.Imaging.ImageFormat.Jpeg);
            var data=Convert.ToBase64String(jpg.ToArray());
            for(int i=0;i<data.Length;i+=2048)Console.WriteLine("HOMESHOT "+data.Substring(i,Math.Min(2048,data.Length-i)));
        }
        var orig=win32.mainWindowOf(pid,true);
        var hwnd=await SdRestoreWindow(Environment.GetEnvironmentVariable("CLIENT"),
            Path.Combine(Environment.GetEnvironmentVariable("RUNNER_TEMP"),"test-signal-0"),pid,()=>!quitting);
        if(hwnd==0 || !W.IsWindowVisible(hwnd) || W.IsIconic(hwnd))throw new Exception("Tray restore failed");
        W.ShowWindow(hwnd,W.SW.HIDE);
        hwnd=await SdRestoreWindow(Environment.GetEnvironmentVariable("CLIENT"),
            Path.Combine(Environment.GetEnvironmentVariable("RUNNER_TEMP"),"test-signal-0"),pid,()=>!quitting);
        Console.WriteLine($"Frame orig {orig} current {hwnd} style={W.Style(hwnd):X} top={measureTopH(new Tab{hwnd=hwnd})}");
        if(hwnd==0)throw new Exception("Signal window missing");
        var testKey=SdPrefix+"Account1-0123456789ABCDEF";
        if(!SdValidShortcut(testKey)||SdValidShortcut(testKey+" --bad"))throw new Exception("Signal link validation");
        var tmp=Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tmp);
        var shortcut=DesktopShortcut.Create(tmp,"临时账号",Paths.EXE,null,testKey);
        if(!File.Exists(shortcut)||!System.Text.Encoding.Unicode.GetString(File.ReadAllBytes(shortcut)).Contains(testKey)
            &&!System.Text.Encoding.Unicode.GetString(File.ReadAllBytes(shortcut).Skip(1).ToArray()).Contains(testKey))throw new Exception("Signal link target");
        File.Delete(shortcut);Directory.Delete(tmp);
        var sample=JsonNode.Parse("""{"messages":[{"id":"1","authorTitle":"Alex","text":"Hi"},{"id":"1"},{"id":"2","direction":"outgoing","text":"Hello"},{"id":"3","isViewOnce":true},{"id":"4","expiresAt":1},{"id":"5","deletedForEveryone":true}]}""");
        var transcript=SdVisible(sample).Select(SdLine).ToArray();
        if(transcript.Length!=2||!transcript[0].StartsWith("Alex · ")||!transcript[1].StartsWith("我 · "))throw new Exception("Signal history filter");
        var key=SdPrefix+"Account1-preview";
        config.extra["signalDesktopProfiles"]=new JsonObject{[key]="Account1"};
        try{addTab(new Tab{key=key,type=SdType,name="信号桌面端 · Account1",pid=pid},hwnd);}
        catch{Console.WriteLine($"Frame failed: style={W.Style(hwnd):X} parent={W.GetParent(hwnd)} host={hostHwnd}");throw;}
        var tab=tabs.Single(t=>t.key==key);
        try{
            await sleep(1400);
            await sleep(3100);
            int wakes=0;
            tab.signalWake=()=>{
                wakes++;
                SdWake(Environment.GetEnvironmentVariable("CLIENT"),Path.Combine(Environment.GetEnvironmentVariable("RUNNER_TEMP"),"test-signal-0"));
                return Task.CompletedTask;
            };
            W.ShowWindow(hwnd,W.SW.HIDE);
            await SdRecoverTray(tab);
            await sleep(1100);
            if(wakes!=1||!W.IsWindowVisible(hwnd)||W.IsIconic(hwnd)||W.GetParent(hwnd)!=hostHwnd)throw new Exception("Active tray recovery failed");
            select(null,true);
            await sleep(650);
            if(SdRouteTray(tab)||!tab.signalTrayArmed)throw new Exception("Unexpected selection on hide");
            W.ShowWindow(hwnd,W.SW.SHOWNA);
            var region=W.CreateRectRgn(0,0,0,0);
            try{if(W.GetWindowRgn(hwnd,region)!=1)throw new Exception("Background tray surface not masked");}
            finally{W.DeleteObject(region);}
            if(!SdRouteTray(tab)||activeTab()!=tab)throw new Exception("Tray did not select account");
            await sleep(1600);
            var h=measureTopH(tab);
            Console.WriteLine($"Frame initial native top {h}, overlay={overlay}, deferred={tab.deferred}");
            if(h>0){tab.topH=h;tab.clipKey="";scheduleLayout();}
            await sleep(1600);
            Console.WriteLine($"Frame {tab.clipKey} parent={W.GetParent(hwnd)==hostHwnd} shown={W.IsWindowVisible(hwnd)}");
            var target=targetRect(tab)??throw new Exception("Missing Signal target");
            var bounds=embedFrame(tab,target);
            int radius=R(hostRect.radius*mainWin.ScaleFactor*mainWin.ZoomFactor);
            if(radius<1||!SignalClipMatches(hwnd,tab.inL,topInset(tab),bounds.w-tab.inR,bounds.h-tab.inB,radius))
                throw new Exception("Incorrect Signal region after resize");
            var origin=new W.POINT();
            W.ClientToScreen(hostHwnd,ref origin);
            var viewport=physicalRect();
            if(!W.GetWindowRect(hwnd,out var actual)||
                Math.Abs(actual.top+topInset(tab)-origin.y-viewport.y)>1||
                Math.Abs(actual.bottom-tab.inB-origin.y-viewport.y-viewport.h)>1)
                throw new Exception("Signal visible region must fill host without gap or title overlap");
            using var shot=new Bitmap(mainWin.Width,mainWin.Height);
            using(var g=Graphics.FromImage(shot)){
                g.CopyFromScreen(mainWin.Left,mainWin.Top,0,0,shot.Size);
            }
            shot.Save("signal-preview.jpg",System.Drawing.Imaging.ImageFormat.Jpeg);
            if(!hasRgn(hwnd)||!W.IsWindowVisible(hwnd)||W.GetParent(hwnd)!=hostHwnd)throw new Exception("Expected visible docked Signal");
        }finally{await SdRelease(tab,true);}
        await sleep(900);
        if(SdRouteTray(tab)||W.GetParent(hwnd)==hostHwnd)throw new Exception("Released account was reclaimed");
        Console.WriteLine($"Released native parent={W.GetParent(hwnd)} visible={W.IsWindowVisible(hwnd)}");
    }

    static int LayoutTest()
    {
        Environment.SetEnvironmentVariable("LOCALAPPDATA", Path.Combine(AppContext.BaseDirectory,"layout-profile"));
        Js.Init();
        initConfig(); initAppLock(); registerIpc();
        var result = 1;
        Js.Post(async () => {
            try {
                await createWindow();
                mainWin.WindowState = FormWindowState.Normal;
                var wa = Screen.FromControl(mainWin).WorkingArea;
                var bounds = new Rectangle(wa.Left + 17, wa.Top + 23, Math.Min(800,wa.Width-35),Math.Min(610,wa.Height-45));
                mainWin.Bounds = bounds;
                OnExitSizeMove();
                await navSaver.Flush();
                await mainWin.ExecJs("setSideW(155); setRail(true)");
                mainWin.Hide(); mainWin.Dispose(); mainWin=null;
                initConfig();
                await createWindow();
                if (mainWin.Bounds != bounds) throw new Exception($"Expected {bounds}, got {mainWin.Bounds}");
                if (await mainWin.ExecJs("document.body.classList.contains('rail') && document.documentElement.style.getPropertyValue('--side-w') === '155px'")!="true")
                    throw new Exception("Left sidebar was not restored");
                mainWin.SetDisplayName("测试工作台"); mainWin.SetTitleUnread(3);
                if(mainWin.Text!="(3) 测试工作台")throw new Exception("Unread title lost name");
                if(!workspaceTray.Hide() || !workspaceTray.Restore())throw new Exception("Tray lifecycle failed");
                Console.WriteLine("PASS reconstructed native main window bounds, 155px sidebar, rail mode, custom title and tray restore");
                if(File.Exists(Path.Combine(HY_DIR,"runtime","llama-server.exe"))){
                    if(await portOpen(HY_PORT))throw new Exception("Fixture port is busy");
                    await hyStart();
                    for(int i=0;i<40 && hy.child!=null;i++)await sleep(50);
                    var recorded=File.ReadAllText(Path.Combine(HY_DIR,"server.log"));
                    if(hy.child!=null || hy.running || !recorded.Contains("hy exit 23"))throw new Exception("Silent exit lost: "+hy.error);
                    Console.WriteLine("PASS silent model process exit 23 recorded");
                }
                result=0;
            } catch (Exception e) { Console.Error.WriteLine(e); }
            finally {quitting=true;workspaceTray.Dispose();mainWin?.Dispose();Application.ExitThread();}
        });
        Application.Run();
        return result;
    }
    static async Task CheckPage()
    {
        if (!mainWin.UiReady || !mainWin.Visible) throw new Exception("Home is not ready or visible");
        if (await mainWin.ExecJs("!!document.querySelector('#btnSettings') && typeof window.bt.state === 'function'") != "true")
            throw new Exception("Missing settings or IPC");
        // 重建 WebView 后也必须检查两端，隐藏按钮不能替代注销宿主接口。
        var retired = new[] { "healthSnapshot", "healthClear", "healthMark", "healthFix",
            "aiScanChannels", "aiScanCollect", "aiScanAsk", "configurePet", "generatePetPortrait",
            "generatePetAction", "openPetGallery", "petNoticeAt", "petModels" };
        var retained = new[] { "setComfort", "setBgSaver", "aiKeys", "repairChatInput", "diagExport" };
        if (retired.Any(Bridge.Has) || !retained.All(Bridge.Has))
            throw new Exception("Unexpected host commands after feature retirement");
        var check = J.Stringify(retired) + ".every(k=>!(k in window.bt)) && " +
            J.Stringify(retained) + ".every(k=>typeof window.bt[k]==='function')";
        if (await mainWin.ExecJs(check) != "true")
            throw new Exception("Workspace bridge differs from registered commands");
        Console.WriteLine("PASS retired commands absent and shared controls available on native home");
    }
    static void CheckBackupRetention()
    {
        var root = Directory.CreateTempSubdirectory("beyond-retention-").FullName;
        try {
            var day = new DateTime(2026,1,1,12,34,56);
            DurableFile.WriteText(Path.Combine(root,"config.json"),"{}");
            DurableFile.WriteText(Path.Combine(root,"patch-data","test.json"),"fixture");
            string daily = Path.Combine(root,"backups","daily");
            var first = Maint.dailyBackup(root,now:day);
            var manual = Maint.dailyBackup(root,manual:true,now:day);
            var second = Maint.dailyBackup(root,manual:true,now:day);
            string prefix = Path.GetFileName(first.dir);
            string[] outside = {
                Path.Combine(daily,prefix+"_notes.txt"),
                Path.Combine(daily,prefix+"_archive","config.json"),
                Path.Combine(daily,prefix+"_101010","notes.txt"),
                Path.Combine(daily,prefix+"_101011","patch-data","notes.txt"),
                Path.Combine(daily,"2099-01-01_extra","config.json")
            };
            foreach (string path in outside) DurableFile.WriteText(path,"keep");
            DurableFile.WriteText(Path.Combine(daily,prefix+"_101011","config.json"),"{}");
            for (int i=1; i<7; i++) Maint.dailyBackup(root,now:day.AddDays(i));
            if (!Directory.Exists(first.dir)) throw new Exception("Unrelated items displaced a backup");
            Maint.dailyBackup(root,now:day.AddDays(7));
            if (outside.Any(path => !File.Exists(path) || File.ReadAllText(path)!="keep"))
                throw new Exception("Backup rotation touched unrelated files");
            if (new[]{first,manual,second}.Any(copy=>Directory.Exists(copy.dir)))
                throw new Exception("Expired daily or manual backups remain");
            if (Maint.listBackups(root).Any(x=>x.name.EndsWith("_archive") || x.name.EndsWith("_extra")))
                throw new Exception("Non-backup directories offered for restore");
            var protectedCopy = Maint.dailyBackup(root,manual:true,now:day.AddDays(1));
            Maint.dailyBackup(root,now:day.AddDays(8),preserveDay:Path.GetFileName(protectedCopy.dir)[..10]);
            if (!File.Exists(Path.Combine(protectedCopy.dir,"config.json"))) throw new Exception("Restore source day expired");
            Console.WriteLine("PASS daily backup retention and unrelated file preservation");
        } finally { Directory.Delete(root,true); }
    }
    static void CheckBackupJunctions()
    {
        var root = Directory.CreateTempSubdirectory("beyond-backup-links-").FullName;
        try {
            foreach (bool linkParent in new[] { true, false }) {
                var live = Path.Combine(root, linkParent ? "a" : "b");
                var target = Path.Combine(root, linkParent ? "outside-a" : "outside-b");
                var daily = linkParent ? Path.Combine(target, "daily") : target;
                var link = Path.Combine(live, linkParent ? "backups" : @"backups\daily");
                Directory.CreateDirectory(Path.GetDirectoryName(link));
                DurableFile.WriteText(Path.Combine(live, "config.json"), "{}");
                var old = Path.Combine(daily, "2026-01-01", "config.json");
                DurableFile.WriteText(old, "keep");
                // NTFS 目录联接可由普通用户创建，不需要开发者模式。
                var psi = new System.Diagnostics.ProcessStartInfo("powershell.exe") {
                    UseShellExecute = false, CreateNoWindow = true,
                    ArgumentList = { "-NoProfile", "-NonInteractive", "-Command",
                        "New-Item -ItemType Junction -Path $env:BT_TEST_LINK -Target $env:BT_TEST_TARGET -ErrorAction Stop | Out-Null" }
                };
                psi.Environment["BT_TEST_LINK"] = link;
                psi.Environment["BT_TEST_TARGET"] = target;
                using var creator = System.Diagnostics.Process.Start(psi);
                creator.WaitForExit();
                if (creator.ExitCode != 0 || (File.GetAttributes(link) & FileAttributes.ReparsePoint) == 0)
                    throw new Exception("Cannot create backup junction fixture");
                try {
                    try {
                        Maint.dailyBackup(live, now: new DateTime(2026, 1, 2), keep: 1);
                        throw new Exception("Backup followed junction");
                    } catch (IOException) { }
                    if (File.ReadAllText(old) != "keep" || Directory.GetFileSystemEntries(daily).Length != 1 ||
                        Maint.listBackups(live).Count != 0)
                        throw new Exception("External backup modified or listed");
                } finally { Directory.Delete(link); }
            }
            Console.WriteLine("PASS backup rotation rejects redirected backup roots");
        } finally { Directory.Delete(root, true); }
    }
    static void CheckBackupOwnership()
    {
        var root = Directory.CreateTempSubdirectory("beyond-ownership-").FullName;
        try {
            string daily = Path.Combine(root,"backups","daily");
            string valid = Path.Combine(daily,"2026-01-01_101010_0001");
            string configPath = Path.Combine(root,"config.json");
            string good = """{"lastActive":"chrome:expected"}""";
            string extra = """{"lastActive":"chrome:archive"}""";
            DurableFile.WriteText(Path.Combine(valid,"config.json"),good);
            DurableFile.WriteText(configPath,"{");
            DurableFile.WriteText(configPath+".bak","{");
            for (int i=0;i<33;i++)
                DurableFile.WriteText(Path.Combine(daily,"2026-01-02_archive"+i,"config.json"),extra);
            DurableFile.WriteText(Path.Combine(daily,"2026-02-30","config.json"),extra);
            DurableFile.WriteText(Path.Combine(daily,"2026-03-01","config.json"),extra);
            DurableFile.WriteText(Path.Combine(daily,"2026-03-01","notes.txt"),"keep");
            string crm = Path.Combine(valid,"crm-hub.json.bak");
            DurableFile.WriteText(crm,good);
            var patch = Directory.CreateDirectory(Path.Combine(daily,"2026-01-01","patch-data")).FullName;
            var json = Path.Combine(patch,"ok.json");
            File.WriteAllText(json,good,System.Text.Encoding.UTF8);
            var untouched = new Dictionary<string,byte[]> {
                [Path.Combine(daily,"2026-01-02_archive0","crm-hub.json")] = System.Text.Encoding.UTF8.GetBytes(extra),
                [Path.Combine(daily,"2026-03-01","crm-hub.json")] = System.Text.Encoding.UTF8.GetBytes(extra),
                [Path.Combine(patch,"wrong.json")] = [123,34,97,34,58,34,255,34,125],
                [Path.Combine(patch,"broken.json")] = [123],
                [Path.Combine(patch,"utf16.json")] = System.Text.Encoding.Unicode.GetBytes(extra),
                [Path.Combine(patch,"protected.json")] = SecureFile.Protect(good)
            };
            foreach (var (path,bytes) in untouched) File.WriteAllBytes(path,bytes);
            if (Maint.encryptLegacyBackups(root)!=2 || Maint.encryptLegacyBackups(root)!=0)
                throw new Exception("Unexpected migration count");
            foreach (var path in new[]{json,crm})
                if (SecureFile.Decode(File.ReadAllBytes(path),out bool plain)!=good || plain)
                    throw new Exception("Legacy backup content changed");
            foreach (var (path,bytes) in untouched)
                if (!File.ReadAllBytes(path).SequenceEqual(bytes)) throw new Exception("Unrelated or invalid file rewritten");
            if (Config.Load(configPath).lastActive!="chrome:expected" || File.ReadAllText(configPath)!=good)
                throw new Exception("Restored unrelated archive instead of a valid snapshot");
            Console.WriteLine("PASS legacy backup migration, encoding, unrelated archives and automatic config recovery");
        } finally { Directory.Delete(root,true); }
    }
    static void CheckWorkspaceFiles()
    {
        string root=Directory.CreateTempSubdirectory("workspace-files-").FullName;
        try
        {
            string profiles=Path.Combine(root,"profiles");
            Directory.CreateDirectory(Path.Combine(profiles,"Team-02"));
            File.WriteAllText(Path.Combine(profiles,"Team-02","keep.txt"),"untouched");
            foreach (var bad in new[]{new[]{"A","a"},new[]{"A","../B"},new[]{"A","CON"},Enumerable.Range(1,101).Select(i=>"A"+i).ToArray()})
            {
                try { ChromeProfiles.CreateBatch(profiles,profiles,bad); throw new Exception("Invalid preview accepted"); }
                catch(ArgumentException) {}
            }
            if (ChromeProfiles.List(profiles).Count!=0) throw new Exception("Invalid preview created profiles");
            var batch=ChromeProfiles.CreateBatch(profiles,profiles,new[]{"Team-01","Team-02","Team-03"});
            if (!batch.Created.SequenceEqual(new[]{"Team-01","Team-03"}) || !batch.Skipped.SequenceEqual(new[]{"Team-02"}) ||
                !batch.Created.All(n=>ChromeProfiles.Identify(profiles,n)) || ChromeProfiles.Identify(profiles,"Team-02") ||
                File.ReadAllText(Path.Combine(profiles,"Team-02","keep.txt"))!="untouched")
                throw new Exception("Batch ownership or preview mismatch");
            var config=Path.Combine(root,"config.json");
            DurableFile.WriteText(config,"{}");
            DurableFile.Write(Path.Combine(root,"crm-hub.json"),SecureFile.Protect("""{"contacts":{}}"""));
            DurableFile.Write(Path.Combine(root,"patch-data","private.json"),SecureFile.Protect("{}"));
            var backup=Maint.dailyBackup(root);
            var name=Path.GetFileName(backup.dir);
            var report=Maint.CheckBackup(root,name);
            if (!report.ok || report.count!=3 || report.groups.Length!=3 || Maint.CheckBackup(root,"../profiles").ok)
                throw new Exception("Backup summary incorrect");
            DurableFile.WriteText(config,"""{"live":true}""");
            var patch=Path.Combine(backup.dir,"patch-data","private.json");
            DurableFile.WriteText(patch,"{");
            var broken=Maint.CheckBackup(root,name);
            if (broken.ok || broken.error.Contains("private") || !broken.error.Contains("窗口翻译资料"))
                throw new Exception("Backup diagnostic incorrect");
            try { Maint.restoreBackup(root,name);throw new Exception("Restored damaged backup"); }
            catch(InvalidDataException) {}
            if (!File.ReadAllText(config).Contains("live")) throw new Exception("Live config changed before validation");
            DurableFile.WriteText(patch,"{}");
            DurableFile.WriteText(Path.Combine(backup.dir,"lock.json"),"{}");
            if (Maint.CheckBackup(root,name).ok) throw new Exception("Invalid lock file accepted");
            Console.WriteLine("PASS numbered profiles, protected backup preview and refusal before live writes");
        }
        finally { Directory.Delete(root,true); }
    }
    static void CheckConfigRecovery()
    {
        var root = Directory.CreateTempSubdirectory("config-recovery-").FullName;
        try
        {
            var path = Path.Combine(root, "config.json");
            const string backupName = "2026-01-01";
            var snapshot = Path.Combine(root, "backups", "daily", backupName, "config.json");
            const string good = """{"profileNotes":{"A":"备注"},"future":{"settings":[null,{"text":"📁"}]}}""";
            DurableFile.WriteText(snapshot, good);
            DurableFile.WriteText(path + ".bak", """{"groups":{}}""");
            byte[][] damaged = [
                """{"groups":[],"groups":[]}"""u8.ToArray(),
                """{"notes":{"a":"one","a":"two"}}"""u8.ToArray(),
                """{"extra":[{"k":true,"k":false}]}"""u8.ToArray(),
                """{"notes":{"a":"\uD800"}}"""u8.ToArray(),
                [123,34,110,111,116,101,115,34,58,123,34,97,34,58,34,255,34,125,125],
                """{"notes":[]}"""u8.ToArray(),
                """{"profileNotes":[]}"""u8.ToArray(),
                """{"bgModes":[]}"""u8.ToArray(),
                """{"pinnedTabs":[]}"""u8.ToArray()
            ];
            foreach (byte[] bytes in damaged)
            {
                File.WriteAllBytes(path, bytes);
                var cfg = Config.Load(path);
                if (cfg.notes.GetValueOrDefault("chrome:a") != "备注" ||
                    J.Str(J.At(cfg.extra, "future", "settings", 1, "text")) != "📁" ||
                    !JsonNode.DeepEquals(JsonNode.Parse(File.ReadAllText(path)), JsonNode.Parse(good)) ||
                    !Directory.EnumerateFiles(root, "config.json.unreadable-*").Any(f => File.ReadAllBytes(f).SequenceEqual(bytes)))
                    throw new Exception("Failed to recover legacy settings and preserve corrupt input");
                File.WriteAllBytes(snapshot, bytes);
                if (Maint.CheckBackup(root, backupName).ok) throw new Exception("Unreadable settings passed restore preview");
                try { Maint.restoreBackup(root, backupName); throw new Exception("Restored bad settings"); }
                catch (InvalidDataException) { }
                if (!JsonNode.DeepEquals(JsonNode.Parse(File.ReadAllText(path)), JsonNode.Parse(good)))
                    throw new Exception("Changed live settings before restore validation");
                File.WriteAllBytes(path, bytes);
                try { Config.Load(path); throw new Exception("Invalid config replaced without a valid backup"); }
                catch (InvalidDataException) { }
                if (!File.ReadAllBytes(path).SequenceEqual(bytes)) throw new Exception("Changed unreadable config");
                DurableFile.WriteText(snapshot, good);
            }
            var exported = Path.Combine(root, "settings.json");
            var source = new Config { bgSaver = false, bgModes = new() { ["chrome:a"] = "keep", ["bit:b"] = "deep" } };
            WriteSettingsBackup(exported, source);
            var incoming = ReadSettingsBackup(exported);
            var target = new Config { bgSaver = true, bgModes = new() { ["ads:c"] = "keep" } };
            ImportBackgroundSettings(target, incoming);
            if (target.bgSaver != false || target.bgModes["chrome:a"] != "keep" ||
                target.bgModes["bit:b"] != "deep" || target.bgModes["ads:c"] != "keep")
                throw new Exception("Power modes not preserved across settings export and merge");
            ImportBackgroundSettings(target, new JsonObject());
            if (target.bgSaver != false || target.bgModes.Count != 3)
                throw new Exception("Legacy backup cleared power modes");
            ImportBackgroundSettings(target, J.Parse("""{"bgSaver":true,"bgModes":{"chrome:a":"auto","bit:b":"unknown"}}""").AsObject());
            if (target.bgSaver != true || target.bgModes.ContainsKey("chrome:a") || target.bgModes["bit:b"] != "deep")
                throw new Exception("Imported power modes accepted invalid overrides");
            DurableFile.WriteText(exported, """{"kind":"settings-backup","config":{"aliases":{"chrome:a":"changed"},"notes":{"k":"one","k":"two"}}}""");
            try { ReadSettingsBackup(exported); throw new Exception("Malformed manual backup accepted for merge"); }
            catch (InvalidDataException) { }

            const string crmGood = """{"contacts":{"synthetic":{"notes":"📁"}}}""";
            const string crmBad = """{"contacts":{"synthetic":{"notes":"one","notes":"two"}}}""";
            var crm = Path.Combine(root, "crm-hub.json");
            var crmCopy = Path.Combine(Path.GetDirectoryName(snapshot), "crm-hub.json");
            DurableFile.WriteText(crm, crmBad);
            DurableFile.WriteText(crm + ".bak", crmGood);
            using (File.Open(crm, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
            {
                try { ReadCrmHub(crm, out _); throw new Exception("Locked contact data mistaken for corruption"); }
                catch (IOException) { }
            }
            if (File.ReadAllText(crm) != crmBad || Directory.EnumerateFiles(root, "crm-hub.json.broken-*").Any())
                throw new Exception("Locked contact file was modified");
            var hub = ReadCrmHub(crm, out bool dirty);
            if (!dirty || hub["bases"] is not JsonObject || J.Str(J.At(hub, "contacts", "synthetic", "notes")) != "📁" ||
                !Directory.EnumerateFiles(root, "crm-hub.json.broken-*").Any(f => File.ReadAllText(f) == crmBad))
                throw new Exception("Failed to recover legacy contacts from backup");
            DurableFile.WriteText(crmCopy, crmGood);
            if (!Maint.CheckBackup(root, backupName).ok) throw new Exception("Valid legacy contacts refused");
            foreach (string broken in new[]{
                """{"contacts":{"synthetic":null}}""",
                """{"contacts":{"synthetic":{"records":[null]}}}""",
                """{"contacts":{"synthetic":{"records":[{"id":"one","content":"a"},{"id":"one","content":"b"}]}}}""",
                """{"contacts":{"synthetic":{"records":[{"content":"old","time":1},{"id":"1:3:old","content":"new"}]}}}""",
                """{"contacts":{"synthetic":{"records":[{"id":"constructor","content":"old"}]}}}""",
                """{"contacts":{"synthetic":{"records":"broken"}}}"""
            })
            {
                DurableFile.WriteText(crmCopy, broken);
                if (Maint.CheckBackup(root, backupName).ok) throw new Exception("Bad CRM row accepted by restore preview");
                DurableFile.WriteText(crm, broken);
                var recovered = ReadCrmHub(crm, out bool pendingSave);
                if (!pendingSave || J.Str(J.At(recovered, "contacts", "synthetic", "notes")) != "📁" ||
                    !Directory.EnumerateFiles(root, "crm-hub.json.broken-*").Any(f => File.ReadAllText(f) == broken))
                    throw new Exception("Damaged CRM row displaced intact backup");
            }
            var legacy = JsonNode.Parse("""{"customer":{"records":[{"content":"old","time":1},{"content":"later","time":2}]}}""");
            ValidateCrmTable(legacy);
            var legacyRows = crmNorm(legacy["customer"])["records"].AsArray();
            if (legacyRows.Count != 2 || J.Str(legacyRows[1]["id"]) != "1:3:old") throw new Exception("Legacy record ID changed");
            var intact = JsonNode.Parse(crmGood)["contacts"].AsObject();
            var shared = intact.DeepClone().AsObject();
            var empty = CrmBrowserTable(new JsonObject(), out bool missing);
            if (!missing || crmMergeBrowser(shared, intact, empty, missing) || !crmEq(shared, intact))
                throw new Exception("Missing browser table interpreted as a deletion");
            foreach (var bad in new JsonNode[] { null, false, new JsonArray(),
                JsonNode.Parse("""{"a":{"records":[null]}}"""), JsonNode.Parse("""{"a":null}""") })
            {
                try { CrmBrowserTable(new JsonObject { [CRM_DATA_KEY] = bad }, out _); throw new Exception("Corrupt browser table accepted"); }
                catch (InvalidDataException) { }
            }
            var cleared = CrmBrowserTable(new JsonObject { [CRM_DATA_KEY] = new JsonObject() }, out missing);
            if (missing || !crmMergeBrowser(shared, intact, cleared, missing) || shared.Count != 0)
                throw new Exception("Explicit customer deletion ignored");
            Console.WriteLine("PASS absent, damaged and explicitly empty CRM snapshots, backup preflight and intact fallback");
            DurableFile.WriteText(crmCopy, crmBad);
            if (Maint.CheckBackup(root, backupName).ok) throw new Exception("Duplicate contact fields accepted");
            try { Maint.restoreBackup(root, backupName); throw new Exception("Restored bad contacts"); }
            catch (InvalidDataException) { }
            if (File.Exists(crm) || File.ReadAllText(crm + ".bak") != crmGood)
                throw new Exception("Changed contact files before restore validation");
            Console.WriteLine("PASS malformed settings and contacts, legacy snapshot recovery, backup preview and restore refusal");
        }
        finally { Directory.Delete(root, true); }
    }
    static void CheckStorage()
    {
        CheckStorageSnapshots();
        CheckConfigRecovery();
        CheckWorkspaceFiles();
        CheckBackupRetention();
        CheckBackupJunctions();
        CheckBackupOwnership();
        var root = Directory.CreateTempSubdirectory("beyond-storage-").FullName;
        try {
            var config = Path.Combine(root,"config.json");
            DurableFile.WriteText(config,"{}");
            var data = Path.Combine(root,"patch-data","test.json");
            const string fixture = """{"value":"fixture"}""";
            DurableFile.WriteText(data,fixture);
            using (var held = new FileStream(data,FileMode.Open,FileAccess.ReadWrite,FileShare.None)) {
                try { Maint.dailyBackup(root); throw new Exception("Expected locked file error"); }
                catch (IOException) { }
                if (Maint.listBackups(root).Count != 0) throw new Exception("Incomplete backup was visible");
            }
            var copy = Maint.dailyBackup(root);
            if (copy.files != 2 || !Maint.dailyBackup(root).skipped) throw new Exception("Backup retry failed");
            DurableFile.WriteText(data,"""{"value":"new"}""");
            Maint.restoreBackup(root,Path.GetFileName(copy.dir));
            if (File.ReadAllText(data) != fixture) throw new Exception("Restore failed");
            var writers = Enumerable.Range(1,16).Select(i => Task.Run(() => DurableFile.WriteText(config,new string((char)('A'+i),10000)))).ToArray();
            Task.WaitAll(writers);
            var saved = File.ReadAllText(config);
            if (saved.Length != 10000 || saved.Any(c => c != saved[0])) throw new Exception("Partial concurrent write");
            DurableFile.WriteText(config,"{}");
            const string note = "privatecustomertext";
            File.WriteAllText(Path.Combine(root,"commander.log"),"2026-12-06 12:03:04 user mark "+note);
            var unsafeMeta = new JsonObject {
                ["versions"] = new JsonObject { ["shell"] = note },
                ["health"] = new JsonArray(new JsonObject { ["kind"]="mark", ["level"]="warn", ["first"]=note, ["last"]=note })
            };
            using var zip = new ZipArchive(new MemoryStream(Maint.diagnosticZip(root,unsafeMeta)));
            if (zip.GetEntry("体检记录.json") != null || zip.GetEntry("显卡驱动重置.txt") != null)
                throw new Exception("Retired diagnostics included in the support archive");
            using var versionReader = new StreamReader(zip.GetEntry("版本.json").Open());
            string installed = JsonNode.Parse(versionReader.ReadToEnd())["commander"].GetValue<string>();
            if (string.IsNullOrEmpty(installed) || installed.Contains('+')) throw new Exception("Missing assembly build");
            foreach (var entry in zip.Entries)
            {
                using var content = new StreamReader(entry.Open());
                if (content.ReadToEnd().Contains(note)) throw new Exception("Unsafe diagnostic metadata");
            }
            if (DiagnosticPrivacy.Panel("draft: "+note).Contains(note) || DiagnosticPrivacy.Summary(note).Contains(note))
                throw new Exception("Unsafe diagnostic sink");
            using var reader = new StreamReader(zip.GetEntry("commander.log").Open());
            var report = reader.ReadToEnd();
            if (!report.Contains("user mark") || report.Contains(note)) throw new Exception("Diagnostic redaction failed");
            Console.WriteLine("PASS concurrent saves, interrupted backup, retry, restore, and diagnostic privacy");
        } finally { Directory.Delete(root,true); }
    }
}
