using System.Reflection;
using System.Text.Json.Nodes;
var cdp=Assembly.Load("BeyondShell").GetType("BeyondShell.Cdp",true)!;
var chatUrl=(System.Text.RegularExpressions.Regex)cdp.Assembly.GetType("BeyondShell.Core",true)!
    .GetField("CHAT_URL",BindingFlags.NonPublic|BindingFlags.Static)!.GetValue(null)!;
var docs=(string[])cdp.Assembly.GetType("BeyondShell.Core",true)!
    .GetField("ChatDocuments",BindingFlags.NonPublic|BindingFlags.Static)!.GetValue(null)!;
using(var registry=cdp.Assembly.GetManifestResourceStream("Beyond.ChatAdapters")!)
{
    var matches=JsonNode.Parse(registry)!.AsArray().SelectMany(x=>x!["matches"]!.AsArray())
        .Select(x=>x!.GetValue<string>());
    if(!docs.Select(x=>"https://"+x).SequenceEqual(matches)) throw new Exception("CDP document patterns differ");
}
foreach(string route in new[]{"web.whatsapp.com/","www.messenger.com/t/1","www.facebook.com/messages/1",
    "www.instagram.com/direct/","instagram.com/direct/","voice.google.com/","www.textnow.com/messaging",
    "web.snapchat.com/","www.snapchat.com/web","www.pof.com/","pof.com/"})
    if(!chatUrl.IsMatch("https://"+route)||chatUrl.IsMatch("http://"+route))
        throw new Exception("Chat health URL mismatch: "+route);
foreach(string route in new[]{"www.facebook.com/","instagram.com/profile/","www.textnow.com/login",
    "www.snapchat.com/","web.whatsapp.com.example.org/"})
    if(chatUrl.IsMatch("https://"+route)) throw new Exception("Unexpected chat health URL: "+route);
foreach(var host in new[]{"usc1.badoo.com","euw4.badoo.com","www.badoo.com","badoo.com","eu-1.chat.badoo.com"})
    if(!chatUrl.IsMatch($"https://{host}/pt-BR/messages/42")||!chatUrl.IsMatch($"https://{host}/messages/42")||
       chatUrl.IsMatch($"https://{host}/profile/42")||chatUrl.IsMatch($"https://{host}/login"))
        throw new Exception("Badoo route mismatch");
foreach(var host in new[]{"evilbadoo.com","badoo.com.evil.com","-us.badoo.com","a..badoo.com"})
    if(chatUrl.IsMatch($"https://{host}/messages/42"))throw new Exception("Invalid Badoo host");
Console.WriteLine("PASS Badoo regional host and chat URL boundaries");
var guard=cdp.Assembly.GetType("BeyondShell.GuardClient",true)!;
if(guard.GetMethod("VerifyAsset",BindingFlags.NonPublic|BindingFlags.Static)!=null ||
    guard.GetMethod("ReadAsset",BindingFlags.NonPublic|BindingFlags.Static)==null ||
    cdp.Assembly.GetType("BeyondShell.License")!=null || cdp.Assembly.GetType("BeyondShell.LicenseGate")!=null)
    throw new Exception("Ordinary builds must load assets without native or activation dependencies");
Console.WriteLine("PASS ordinary build keeps independent asset loading");
var client=Activator.CreateInstance(cdp,(Action<string>)(_=>{}));
var quotaType=cdp.Assembly.GetType("BeyondShell.AiBalance",true)!;
object Quota(string method,params object[] args)=>quotaType.GetMethod(method,BindingFlags.Static|BindingFlags.NonPublic)!.Invoke(null,args)!;
string ParseQuota(string provider,string json)=> (string)Quota("Parse",new JsonObject{["provider"]=provider,["quotaField"]="data.0.balance",["quotaUnit"]="次"},JsonNode.Parse(json)!);
if(ParseQuota("deepseek","""{"balance_infos":[{"total_balance":"0.00","currency":"CNY"},{"total_balance":"2.1","currency":"USD"}]}""")!="账户余额 0 CNY · 2.1 USD" ||
   ParseQuota("openrouter","""{"data":{"limit_remaining":null}}""")!="密钥未设限额，账户余额未知" ||
   ParseQuota("openrouter","""{"data":{"limit_remaining":0}}""")!="密钥剩余 0 Credits" ||
   ParseQuota("venice","""{"data":{"balances":{"USD":10.1,"DIEM":5}}}""")!="账户余额 10.1 USD · 5 DIEM" ||
   ParseQuota("custom","""{"data":[{"balance":"16"}]}""")!="剩余 16 次")throw new Exception("Quota parser");
foreach(string url in new[]{"//other.invalid","https://other.invalid","/../x","/x?key=1","/x#abc","/a%2Fb","/user/balance"}){
    var endpoint=Quota("Endpoint",new JsonObject{["provider"]="custom",["baseUrl"]="https://example.invalid/v1",["quotaPath"]=url});
    if(url=="/user/balance"?endpoint?.ToString()!="https://example.invalid/user/balance":endpoint!=null)throw new Exception("Quota endpoint");
}
try{ParseQuota("custom","{}");throw new Exception("Missing balance shown as valid");}catch(TargetInvocationException ex)when(ex.InnerException is FormatException){}
Console.WriteLine("PASS quotas: zero, unset limit, mixed units, invalid fields, same origin");
var modelType=cdp.Assembly.GetType("BeyondShell.AiModels",true)!;
string[] Models(string service,string json)=>(string[])modelType.GetMethod("Parse",BindingFlags.Static|BindingFlags.NonPublic)!.Invoke(null,new object[]{service,JsonNode.Parse(json)!})!;
if(!Models("deepseek","""{"data":[{"id":"text-v1"},{"id":"text-v1"},{"id":"https://bad"},{"id":"embed-v1"},{"id":"off","active":false}]}""").SequenceEqual(new[]{"text-v1"})||
   !Models("gemini","""{"models":[{"name":"models/gemini-test","supportedGenerationMethods":["generateContent"]},{"name":"models/other","supportedGenerationMethods":["embedContent"]}]}""").SequenceEqual(new[]{"gemini-test"})||
   !Models("together","""[{"id":"vendor/name","type":"chat"},{"id":"other","type":"image"}]""").SequenceEqual(new[]{"vendor/name"}))
    throw new Exception("Unexpected model list");
Console.WriteLine("PASS text model list validation and filtering");
int callbacks=0;
cdp.GetField("onClose")!.SetValue(client,(Action)(()=>callbacks++));
for(int i=0;i<3;i++)cdp.GetMethod("Close")!.Invoke(client,null);
if(callbacks!=1)throw new Exception("Repeated connection cleanup");
Console.WriteLine("PASS connection cleanup runs once");
var storeType=cdp.Assembly.GetType("BeyondShell.PatchStore",true)!;
string fixture="test-"+Guid.NewGuid().ToString("N");
var store=storeType.GetMethod("For")!.Invoke(null,new object[]{fixture})!;
var writing=storeType.GetField("writing",BindingFlags.NonPublic|BindingFlags.Instance)!;
bool Flush(int ms)=>(bool)storeType.GetMethod("FlushAll")!.Invoke(null,new object[]{ms})!;
var delayed=new TaskCompletionSource<bool>();
writing.SetValue(store,delayed.Task);
if(Flush(10))throw new Exception("Pending write allowed restore");
delayed.SetResult(true);
if(!Flush(2000))throw new Exception("Completed write blocked restore");
var failed=new TaskCompletionSource<bool>();
writing.SetValue(store,failed.Task);
var finish=Task.Run(()=>{Thread.Sleep(80);failed.SetResult(false);});
if(Flush(2000))throw new Exception("Failed write allowed restore");
finish.Wait();
writing.SetValue(store,Task.FromResult(true));
if(!Flush(2000))throw new Exception("Successful retry blocked restore");
Console.WriteLine("PASS restore gate: timeout, error and successful completion");
var type=Assembly.Load("BeyondShell").GetType("BeyondShell.AiKeys",true)!;
// Loopback-only SOCKS fixture. No external connections, no real provider credentials.
using(var server=new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback,0))
{
    server.Start();
    using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(12));
    var ct=timeout.Token;
    var fixtureRoute=new JsonObject{["provider"]="openai",["id"]="fixture-a",["key"]="dummy",["proxyHost"]="127.0.0.1",
        ["proxyPort"]=((System.Net.IPEndPoint)server.LocalEndpoint).Port.ToString()};
    var method=type.GetMethod("ChannelProxy",BindingFlags.Static|BindingFlags.NonPublic)!;
    HttpClient Create()=>(HttpClient)method.Invoke(null,new object[]{fixtureRoute})!;
    async Task Serve(int count)
    {
        using var socket=await server.AcceptTcpClientAsync(ct);
        using var stream=socket.GetStream();
        async Task<byte[]> Read(int n){var data=new byte[n];await stream.ReadExactlyAsync(data,ct);return data;}
        var hello=await Read(2);
        await Read(hello[1]);
        await stream.WriteAsync(new byte[]{5,0},ct);
        var connect=await Read(4);
        int length=connect[3] switch {1=>4,4=>16,3=>(await Read(1))[0],_=>throw new Exception("SOCKS address")};
        await Read(length+2);
        await stream.WriteAsync(new byte[]{5,0,0,1,127,0,0,1,0,1},ct);
        using var lines=new StreamReader(stream);
        for(int i=0;i<count;i++)
        {
            while(true){
                var line=await lines.ReadLineAsync(ct)??throw new Exception("Connection closed early");
                if(line=="")break;
                if(line.StartsWith("Cookie:",StringComparison.OrdinalIgnoreCase))throw new Exception("Unexpected cookie");
            }
            await stream.WriteAsync(System.Text.Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nSet-Cookie: x=1\r\n\r\nok"),ct);
        }
    }
    async Task Fetch(){
        using var http=Create();
        if(await http.GetStringAsync("http://fixture.invalid/test",ct)!="ok")throw new Exception("SOCKS fixture failed");
    }
    var firstRoute=Serve(2);
    await Fetch();await Fetch();await firstRoute;
    using var previous=Create();
    fixtureRoute["key"]="dummy-rotated";
    var nextRoute=Serve(1);await Fetch();await nextRoute;
    var pools=(System.Collections.IDictionary)type.GetField("proxyPool",BindingFlags.Static|BindingFlags.NonPublic)!.GetValue(null)!;
    if(pools.Count!=2)throw new Exception("Rotated key shared transport");
    type.GetMethod("ResetProxyPool",BindingFlags.Static|BindingFlags.NonPublic)!.Invoke(null,null);
    if(pools.Count!=0)throw new Exception("Stale transport retained");
    var retired=Serve(1);
    await previous.GetStringAsync("http://fixture.invalid/test",ct);await retired;
    Console.WriteLine("PASS local SOCKS connection reused, no cookie replay, route rotation and in-flight lease");
}
var path=(string)type.GetProperty("FilePath",BindingFlags.NonPublic|BindingFlags.Static)!.GetValue(null)!;
if(path!=Path.Combine(AppContext.BaseDirectory,"ai-keys.json") || File.Exists(path) || File.Exists(path+".bak"))throw new Exception("Unsafe fixture path");
object Call(string name,params object[] args)=>type.GetMethod(name)!.Invoke(null,args)!;
int Count()=>((List<JsonObject>)Call("All")).Count;
const string good="""[{"id":"commander-fixture","provider":"openai","key":"fixture-only"}]""";
try {
    if(Count()!=0)throw new Exception("First launch");
    File.WriteAllText(path+".bak",good);
    foreach(var bad in new string[]{null,"","{","{}","[{}]",good.Replace("}]", "},{}]"),"BTDP1\ninvalid"}) {
        if(bad!=null)File.WriteAllText(path,bad);
        void Reject(Action action) {
            try { action(); } catch(TargetInvocationException ex) when(ex.InnerException is InvalidDataException) {return;}
            throw new Exception("Unreadable keys accepted");
        }
        Reject(()=>Count());
        Reject(()=>Call("Save",new JsonObject {["provider"]="openai",["key"]="fixture-new"}));
        Reject(()=>Call("Remove","commander-fixture"));
        Reject(()=>Call("ImportFromEnvironments"));
        if((bad==null?File.Exists(path):File.ReadAllText(path)!=bad)||File.ReadAllText(path+".bak")!=good)throw new Exception("Files changed");
        File.WriteAllText(path,good);
        if(Count()!=1)throw new Exception("Recovery failed");
    }
    File.WriteAllText(path,"[]");
    if(Count()!=0)throw new Exception("Revoked key revived");
    var duplicated=JsonNode.Parse(good)!.AsArray();
    var unrelated=duplicated[0]!.DeepClone();
    unrelated["key"]="fixture-other";
    duplicated.Add(unrelated);
    File.WriteAllText(path,duplicated.ToJsonString());
    var previousBackup=File.ReadAllBytes(path+".bak");
    bool blocked=false;
    try { Call("Remove","commander-fixture"); }
    catch(TargetInvocationException ex) when(ex.InnerException is InvalidDataException){ blocked=true; }
    bool stable=blocked && File.ReadAllText(path)==duplicated.ToJsonString() && File.ReadAllBytes(path+".bak").SequenceEqual(previousBackup);
    Console.WriteLine($"Fixture duplicate identifier protected={stable}");
    File.WriteAllText(path,"[]");
    var entry=new JsonObject{["provider"]="custom",["model"]="m",["apiFormat"]="chat",["baseUrl"]="https://one.invalid/v1",["key"]="fixture-only"};
    entry["id"]=(string)Call("Save",entry);
    entry["key"]="";
    entry["baseUrl"]="https://ONE.invalid:443/v2";
    Call("Save",entry);
    var original=File.ReadAllBytes(path);
    var copy=File.ReadAllBytes(path+".bak");
    bool bounds=true;
    foreach(string destination in new[]{"https://two.invalid/v2","https://one.invalid:8443/v2"}){
        entry["baseUrl"]=destination;
        bool refused=false;
        try { Call("Save",entry); }
        catch(TargetInvocationException ex) when(ex.InnerException?.Message.Contains("重新填写") == true){ refused=true; }
        bounds &= refused && original.SequenceEqual(File.ReadAllBytes(path)) && copy.SequenceEqual(File.ReadAllBytes(path+".bak"));
    }
    entry["key"]="fixture-changed";
    Call("Save",entry);
    var savedRow=((List<JsonObject>)Call("All")).Single();
    bounds &= savedRow["key"]!.ToString()=="fixture-changed" && savedRow["baseUrl"]!.ToString()==entry["baseUrl"]!.ToString();
    Call("Remove",entry["id"]!.ToString());
    Console.WriteLine($"Fixture address change protected={bounds}");
    // 旧版排查会读取系统资料并可将报告交给模型。打包后不应再有这条通路。
    var shell=type.Assembly.GetType("BeyondShell.Core",true)!;
    bool safe = new[] { "AiScan", "Health", "HealthIssue" }.All(name=>type.Assembly.GetType("BeyondShell."+name)==null)
        && !shell.GetMethods(BindingFlags.Static|BindingFlags.NonPublic|BindingFlags.Public)
            .Any(m=>m.Name is "healthSnapshot" or "healthMark" or "trHealthTick" or "checkGpuResets" or "registerIpcAiScan");
    Console.WriteLine($"Fixture diagnostic collection absent={safe}");
    if(!stable || !bounds || !safe) throw new Exception("Channel fixture failed");
    // A stale saved option and a usable profile can share one key in the same environment.
    if(Directory.Exists(Path.Combine(AppContext.BaseDirectory,"patch-data")))throw new Exception("Unsafe import fixture path");
    var envItems=(JsonObject)storeType.GetField("data",BindingFlags.Instance|BindingFlags.NonPublic)!.GetValue(store)!;
    const string importOrigin="gm:translate:chat-tr-all-v3:https://import.invalid";
    envItems[importOrigin]=JsonNode.Parse("""
        {"savedKeys":[{"provider":"deepseek","key":"fixture-import","model":"invalid model"}],
         "profiles":{"deepseek":{"key":"fixture-import","model":"valid-model"}}}
        """);
    try {
        if((int)Call("ImportFromEnvironments")!=1 || (int)Call("ImportFromEnvironments")!=0 ||
            Count()!=1 || ((List<JsonObject>)Call("All"))[0]["model"]!.ToString()!="valid-model")
            throw new Exception("Invalid saved option suppressed a valid environment profile");
        Call("Remove",((List<JsonObject>)Call("All"))[0]["id"]!.ToString());
        Console.WriteLine("PASS failed environment option does not suppress a valid profile");
    } finally { envItems.Remove(importOrigin); }
    var custom=new JsonObject {["provider"]="custom",["name"]="团队（甲）",["model"]="m1",["apiFormat"]="chat",["key"]="fixture-only",["baseUrl"]="https://example.invalid/v1"};
    custom["id"]=(string)Call("Save",custom);
    string origin="gm:translate:chat-tr-all-v3:https://example.invalid";
    var overlay=cdp.Assembly.GetType("BeyondShell.Core",true)!.GetMethod("withSharedKeys",BindingFlags.Static|BindingFlags.NonPublic)!;
    JsonNode Fresh()=>((JsonObject)overlay.Invoke(null,new object[]{new JsonObject(),new[]{origin}})!)[origin]!;
    var first=Fresh();
    string pid=first["savedKeys"]![0]!["provider"]!.ToString();
    if(!pid.StartsWith("custom:") || first["profiles"]![pid]!["name"]!.ToString()!="团队（甲）")throw new Exception("Global channel unavailable on first visit");
    custom["key"]="";custom["name"]="团队（乙）";Call("Save",custom);
    var updated=Fresh()["profiles"]![pid]!;
    var signal=type.GetMethod("LibraryProfile",BindingFlags.NonPublic|BindingFlags.Static)!.Invoke(null,new object[]{((List<JsonObject>)Call("All"))[0]});
    if(updated["name"]!.ToString()!="团队（乙）"||updated["key"]!.ToString()!="fixture-only"||!JsonNode.DeepEquals(updated,(JsonNode)signal!))throw new Exception("Rename mismatch");
    var independent=JsonNode.Parse("""{"profiles":{"google":{"key":"standalone"}}}""")!;
    independent["profiles"]![pid]=JsonNode.Parse("""{"key":"old-local","model":"old","baseUrl":"https://old.invalid","apiFormat":"old","name":"old"}""");
    var merged=(JsonNode)Call("Overlay",independent);
    if(!JsonNode.DeepEquals(merged["profiles"]![pid],updated) || merged["profiles"]!["google"]!["key"]!.ToString()!="standalone")
        throw new Exception("Custom overlay mismatch");
    var stripped=(JsonNode)Call("Strip",merged,independent);
    if(!JsonNode.DeepEquals(stripped["profiles"],independent["profiles"]) || stripped.ToJsonString().Contains("fixture-only"))
        throw new Exception("Custom key persisted");
    Call("Remove",custom["id"]!.ToString());
    if(Count()!=0)throw new Exception("Global channel remained");
    var deepId=(string)Call("Save",new JsonObject {["provider"]="deepl",["key"]="fixture:fx",["model"]="ignored"});
    var deep=Fresh()["profiles"]!["deepl"]!;
    var shared=(JsonNode)type.GetMethod("LibraryProfile",BindingFlags.NonPublic|BindingFlags.Static)!.Invoke(null,new object[]{((List<JsonObject>)Call("All"))[0]})!;
    if(deep["key"]!.ToString()!="fixture:fx"||deep["model"]?.ToString()=="ignored"||!JsonNode.DeepEquals(deep,shared))throw new Exception("DeepL profile mismatch");
    Call("Remove",deepId);
    if(((JsonNode)Call("Strip",first,new JsonObject())).ToJsonString().Contains("fixture-only"))throw new Exception("Deleted custom profile persisted");
    var row=JsonNode.Parse("""{"id":"commander-a","provider":"deepseek","key":"test-only-a","model":"v1","name":"Fixture A"}""")!;
    void WriteFixture(params JsonNode[] rows)=>File.WriteAllText(path,new JsonArray(rows.Select(r=>r.DeepClone()).ToArray()).ToJsonString());
    var proxied=row.DeepClone();
    proxied["proxyHost"]="127.0.0.1";proxied["proxyPort"]="1080";
    var customProxy = proxied.DeepClone();
    customProxy["provider"]="custom"; customProxy["baseUrl"]="https://fixture.invalid/v1";
    WriteFixture(customProxy);
    using(var routeRequest=new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Post,"https://fixture.invalid/v1"))
    {
        routeRequest.Options.Set(new System.Net.Http.HttpRequestOptionsKey<string>("Beyond.CustomRouteKey"),"test-only-a");
        var resolve=type.GetMethod("ProxyFor",BindingFlags.Static|BindingFlags.NonPublic)!;
        using var route=(System.Net.Http.HttpClient)resolve.Invoke(null,new object[]{routeRequest});
        if(route==null || routeRequest.Headers.Any())throw new Exception("Custom route missing or key exposed");
        var duplicate=row.DeepClone();duplicate["id"]="commander-duplicate";
        var otherProvider = duplicate.DeepClone();
        otherProvider["provider"] = "openai";
        WriteFixture(proxied,otherProvider);
        using var target = new System.Net.Http.HttpRequestMessage(System.Net.Http.HttpMethod.Post,"https://api.deepseek.com/chat/completions");
        target.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer","test-only-a");
        using var selected = (System.Net.Http.HttpClient)resolve.Invoke(null,new object[]{target});
        if (selected == null) throw new Exception("Unrelated provider shadowed selected route");
        if (resolve.Invoke(null,new object[]{routeRequest}) != null) throw new Exception("Proxy used on unrelated host");
        duplicate["provider"]="custom"; duplicate["baseUrl"]="https://fixture.invalid/v1";
        WriteFixture(customProxy,duplicate);
        try { resolve.Invoke(null,new object[]{routeRequest});throw new Exception("Ambiguous proxy accepted"); }
        catch(TargetInvocationException ex) when(ex.InnerException is InvalidOperationException) { }
        Console.WriteLine("PASS custom route without wire credentials and duplicate key rejection");
    }
    WriteFixture(row);
    var blank=JsonNode.Parse("""{"profiles":{"deepseek":{"key":"","name":"","model":""}}}""")!;
    var sameKey = JsonNode.Parse("""{"profiles":{"deepseek":{"key":"test-only-a","model":"independent"}}}""")!;
    if (!JsonNode.DeepEquals((JsonNode)Call("Strip",sameKey,new JsonObject()),sameKey))
        throw new Exception("Independent profile using the same key was stripped");
    var snap=(JsonNode)Call("Overlay",blank);
    var rotated=row.DeepClone();rotated["key"]="test-only-rotated";
    WriteFixture(rotated);
var unmarked = snap.DeepClone();
unmarked["profiles"]!["deepseek"]!.AsObject().Remove("globalKeyId");
if (((JsonNode)Call("Strip",unmarked,blank)).ToJsonString().Contains("test-only-a") ||
    ((JsonNode)Call("Strip",unmarked,sameKey))["profiles"]!["deepseek"]!["key"]?.ToString() != "test-only-a")
    throw new Exception("Unmarked overlay redaction or independent key preservation failed");
    var refreshed=(JsonNode)Call("Overlay",snap);
    if(refreshed["profiles"]!["deepseek"]!["key"]!.ToString()!="test-only-rotated"||refreshed.ToJsonString().Contains("test-only-a"))
        throw new Exception("Live key replacement used stale overlay");
    row["model"]="v2";WriteFixture(row);
    var local=(JsonNode)Call("Strip",snap,blank);
    if(((JsonNode)Call("Overlay",local))["profiles"]!["deepseek"]!["model"]!.ToString()!="v2")throw new Exception("Stale shared model");
    WriteFixture();
    if(((JsonNode)Call("Strip",snap,blank)).ToJsonString().Contains("test-only-a") ||
       ((JsonNode)Call("Overlay",snap)).ToJsonString().Contains("test-only-a"))throw new Exception("Late save restored deleted key");
    var second=row.DeepClone();second["id"]="commander-b";second["key"]="test-only-b";
    WriteFixture(row,second);
    var cfgType=type.Assembly.GetType("BeyondShell.Config")!;
    var config=Activator.CreateInstance(cfgType);
    var core=type.Assembly.GetType("BeyondShell.Core")!;
    cfgType.GetField("extra")!.SetValue(config,JsonNode.Parse("""{"globalChannel":{"draft":"commander-b","bubble":"commander-deleted","lang":"ja"}}"""));
    core.GetField("config")!.SetValue(null,config);
    var active=Fresh();
    if(active["profiles"]!["deepseek"]!["key"]!.ToString()!="test-only-b" || active["lang"]?.ToString()!="ja" || active["bubble"]!=null)throw new Exception("Global channel selection lost");
    var remembered=((JsonObject)cfgType.GetField("extra")!.GetValue(config)!)["globalChannel"]!.AsObject();
    remembered["bubble"]="commander-a";
    var reconcile=core.GetMethod("ReconcileSharedSelection",BindingFlags.NonPublic|BindingFlags.Static);
    var choices=new JsonObject{["bubble"]=new JsonObject{["source"]="commander-a",["revision"]="unchanged"}};
    reconcile!.Invoke(null,new object[]{remembered,choices,new JsonObject{["draft"]="commander-b"}});
    if(choices["bubble"]!["source"]!.ToString()!="commander-b" || choices["bubble"]!["revision"]!.ToString()!="unchanged")
        throw new Exception("Signal source no longer matches selected key");
    if(Fresh()["profiles"]!["deepseek"]!["key"]!.ToString()!="test-only-b" || remembered["bubble"]!.ToString()!="commander-b")
        throw new Exception("Older bubble key displaced the new draft selection");
    Console.WriteLine("PASS explicit selection wins over another lane's older key for the same provider");
    blank["profiles"]!["deepseek"]!["key"]="local-override";
    var web=(JsonNode)Call("Overlay",blank);
    var clean=(JsonNode)Call("Strip",web,blank);
    if(!JsonNode.DeepEquals(web["profiles"]!["deepseek"],active["profiles"]!["deepseek"]) ||
       !JsonNode.DeepEquals(clean["profiles"],blank["profiles"]) || clean.ToJsonString().Contains("test-only-"))
        throw new Exception("Built-in overlay or strip mismatch");
    var library=JsonNode.Parse("""{"items":[{"id":"deepseek","revision":7,"profile":{"key":"old-local"}},{"id":"deepl","revision":2,"profile":{"key":"standalone"}}]}""");
    var plan=core.GetMethod("SignalKeyPlan",BindingFlags.NonPublic|BindingFlags.Static)!;
    var (changes,prints)=((JsonArray,JsonObject))plan.Invoke(null,new object[]{library,new JsonObject(),new List<JsonObject>{second.AsObject()}})!;
    var expected=core.GetMethod("keyPrint",BindingFlags.NonPublic|BindingFlags.Static)!.Invoke(null,new object[]{"test-only-b"});
    if(changes.Count!=1 || changes[0]!["baseRevision"]!.ToString()!="7" || !JsonNode.DeepEquals(changes[0]!["profile"],web["profiles"]!["deepseek"]) ||
        prints.Count!=1 || prints["deepseek"]!.ToString()!=expected!.ToString())throw new Exception("Signal key replacement or fingerprint failed");
    Console.WriteLine("PASS Signal and browser key replacement, independent profiles and redaction");
    foreach (var retired in new[] { "CommanderPet", "PetSurface", "PetPortrait", "PetPainting" })
        if (type.Assembly.GetType("BeyondShell." + retired) != null) throw new Exception("Retired type shipped: " + retired);
    if (type.GetMethod("OpenAiKey", BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static) != null)
        throw new Exception("Unused account accessor still exposed");
    Console.WriteLine("PASS no retired window or portrait account accessor");
    Console.WriteLine("PASS DeepL profile for website and Signal");
    Console.WriteLine("PASS custom channel on first visit, rename, Signal profile, removal");
    Console.WriteLine("PASS key storage: first launch, seven failure cases, recovery, explicit removal");
} finally {File.Delete(path);File.Delete(path+".bak");}
