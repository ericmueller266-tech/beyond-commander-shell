using System.Reflection;
using System.Text.Json.Nodes;
var cdp=Assembly.Load("BeyondShell").GetType("BeyondShell.Cdp",true)!;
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
    Call("Remove",custom["id"]!.ToString());
    if(Count()!=0)throw new Exception("Global channel remained");
    var deepId=(string)Call("Save",new JsonObject {["provider"]="deepl",["key"]="fixture:fx",["model"]="ignored"});
    var deep=Fresh()["profiles"]!["deepl"]!;
    var shared=(JsonNode)type.GetMethod("LibraryProfile",BindingFlags.NonPublic|BindingFlags.Static)!.Invoke(null,new object[]{((List<JsonObject>)Call("All"))[0]})!;
    if(deep["key"]!.ToString()!="fixture:fx"||deep["model"]?.ToString()=="ignored"||!JsonNode.DeepEquals(deep,shared))throw new Exception("DeepL profile mismatch");
    Call("Remove",deepId);
    Console.WriteLine("PASS DeepL profile for website and Signal");
    Console.WriteLine("PASS custom channel on first visit, rename, Signal profile, removal");
    Console.WriteLine("PASS key storage: first launch, seven failure cases, recovery, explicit removal");
} finally {File.Delete(path);File.Delete(path+".bak");}
