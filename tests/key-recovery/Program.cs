using System.Reflection;
using System.Text.Json.Nodes;
var cdp=Assembly.Load("BeyondShell").GetType("BeyondShell.Cdp",true)!;
var client=Activator.CreateInstance(cdp,(Action<string>)(_=>{}));
int callbacks=0;
cdp.GetField("onClose")!.SetValue(client,(Action)(()=>callbacks++));
for(int i=0;i<3;i++)cdp.GetMethod("Close")!.Invoke(client,null);
if(callbacks!=1)throw new Exception("Repeated connection cleanup");
Console.WriteLine("PASS connection cleanup runs once");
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
    Console.WriteLine("PASS key storage: first launch, seven failure cases, recovery, explicit removal");
} finally {File.Delete(path);File.Delete(path+".bak");}
