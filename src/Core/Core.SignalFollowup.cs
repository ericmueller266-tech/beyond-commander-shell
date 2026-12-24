using System.Text.Json.Nodes;
using System.Net.Http;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
    static readonly string[] SdSharedFields={"name","phone","job","platformId","email","city","timezone","notes"};

    // The bridge provides notes separately from the contact store. Never erase desktop-only fields.
    static JsonObject SdShared(JsonNode contact)
    {
        var result=crmNorm(contact);
        result.Remove("siteLabel");
        foreach(var r in J.Items(result["records"]))r.AsObject().Remove("editedAt");
        return result;
    }

    static JsonObject SdWebBody(JsonObject shared,JsonNode revision)
    {
        var fields=new JsonObject();
        foreach(var k in SdSharedFields)fields[k]=shared[k]?.DeepClone();
        return new JsonObject{["revision"]=revision.DeepClone(),["fields"]=fields,["records"]=shared["records"].DeepClone()};
    }

    static JsonObject SdMergeContact(JsonNode local,JsonNode before,JsonObject web)
    {
        var incoming=web["fields"].DeepClone().AsObject();
        incoming["records"]=web["records"].DeepClone();
        var merged=crmApply3(SdShared(incoming),before,SdShared(local));
        merged["siteLabel"]=J.Get(local,"siteLabel")?.DeepClone()??JsonValue.Create("");
        var edits = new Dictionary<string, JsonNode>();
        foreach (var x in J.Items(crmNorm(local)["records"]))
        {
            string id = J.Str(x,"id");
            if (!string.IsNullOrWhiteSpace(id)) edits[id] = x;
        }
        foreach(var r in J.Items(merged["records"]))
            if(edits.TryGetValue(J.S(r,"id"),out var prior)&&prior["editedAt"]!=null&&J.Str(r,"content")==J.Str(prior,"content"))
                r["editedAt"]=prior["editedAt"].DeepClone();
        return merged;
    }

    static async Task SdFollowup(Tab t,PatchPage p)
    {
        var context=p.ctx;
        var port=t.signalWebPort;
        var profilePort=t.signalProfilePort;
        bool Live()=>p.ctx==context&&t.signalWebPort==port&&t.signalProfilePort==profilePort&&SdAlive(t.key,p)&&tabs.Contains(t)&&t.OwnsWindow&&!sdChanging.Contains(t.key);
        if(t.signalWebPort<=1024 || t.signalWebPort>65535 || t.signalWebPort==7790 || t.signalProfilePort<=1024)return;
        t.signalSyncing=true;
        try{
            var value=await patchEval(p,"globalThis.__sdGate?.thread()",1200);
            var key=J.Str(J.At(value,"result","value"))??"";
            if(!Live()||!key.StartsWith("signal:",StringComparison.Ordinal)||!Guid.TryParseExact(key[7..],"D",out _))return;
            using var cancel=new CancellationTokenSource(7000);
            var url=$"http://127.0.0.1:{t.signalWebPort}/api/conversations/{key[7..]}/followup?desktop=1";
            var profile=t.signalProfilePort.ToString();
            using var read=new HttpRequestMessage(HttpMethod.Get,url);
            read.Headers.Add("X-Commander-Profile",profile);
            using var response=await httpLocal.SendAsync(read,cancel.Token);
            string Header(string name)=>response.Headers.TryGetValues(name,out var values)?values.SingleOrDefault():null;
            string account=Header("X-Commander-Account"),binding=Header("X-Commander-Binding");
            if(!response.IsSuccessStatusCode||Header("X-Commander-Profile")!=profile||!Guid.TryParse(account,out _)||string.IsNullOrEmpty(binding))return;
            var web=JsonNode.Parse(await response.Content.ReadAsStringAsync(cancel.Token)) as JsonObject;
            if(!Live()||web?["fields"] is not JsonObject||web["records"] is not JsonArray||web["revision"]==null)return;
            var db=store(t.key);
            var baseKey="sd:followup:v1:"+key;
            JsonObject Read()=>db.Get(false,new[]{CRM_DATA_KEY,baseKey});
            var data=Read();
            if(data[baseKey] is JsonObject known && (J.Str(known,"account")!=account || (known["binding"]!=null && J.Str(known,"binding")!=binding)))return;
            var local=data[CRM_DATA_KEY]?[key];
            var previous=data[baseKey]?["shared"];
            if(local==null&&previous!=null)return; // Explicit local deletion must not delete the bridge's archive.
            if(web["fields"]["notes"]==null)return;
            if(local==null&&J.N0(web,"revision")==0&&J.Str(web["fields"],"notes")=="")return;
            var merged=SdMergeContact(local,previous,web);
            var shared=SdShared(merged);
            var outgoing=SdWebBody(shared,web["revision"]);
            outgoing["baseNote"]=web["fields"]["notes"].DeepClone();
            var remote=web["fields"].DeepClone().AsObject();
            remote["records"]=web["records"].DeepClone();
            bool send=!crmEq(SdShared(remote),shared);
            if(!send&&crmEq(previous,shared)&&crmEq(crmNorm(local),merged))return;
            var current=await patchEval(p,"globalThis.__sdGate?.thread()",1200);
            if(!Live()||J.Str(J.At(current,"result","value"))!=key||!crmEq(Read()[CRM_DATA_KEY]?[key],local))return;
            if(send){
                using var write=new HttpRequestMessage(HttpMethod.Post,url);
                write.Headers.Add("X-Commander-Profile",profile);
                write.Headers.Add("X-Commander-Account",account);
                write.Headers.Add("X-Commander-Binding",binding);
                write.Content=new StringContent(outgoing.ToJsonString(),Encoding.UTF8,"application/json");
                using var posted=await httpLocal.SendAsync(write,cancel.Token);
                if(!posted.IsSuccessStatusCode)return; // revision changed, retry from fresh data
            }
            if(!Live())return;
            var contacts=Read()[CRM_DATA_KEY]?.DeepClone().AsObject()??new JsonObject();
            if(!crmEq(contacts[key],local))return;
            if(crmEq(previous,shared)&&crmEq(crmNorm(local),merged))return;
            contacts[key]=merged;
            var changes=db.Set(new JsonObject{[CRM_DATA_KEY]=contacts,[baseKey]=new JsonObject{["account"]=account,["binding"]=binding,["shared"]=shared}});
            changes.Remove(baseKey);
            broadcastStorage(t.key,changes);
        }catch(Exception e){log("signal followup",e.GetType().Name);t.signalSyncAt=Now+30000;}
        finally{t.signalSyncing=false;}
    }
}
