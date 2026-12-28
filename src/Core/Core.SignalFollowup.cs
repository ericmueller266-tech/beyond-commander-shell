using System.Text.Json.Nodes;
using System.Net.Http;
using System.Text;
using ContactStore = BeyondShell.SignalBridge.ContactStore;

namespace BeyondShell;

internal static partial class Core
{
    // The bridge provides notes separately from the contact store. Never erase desktop-only fields.
    static JsonObject SdShared(JsonNode contact)
    {
        var result=crmNorm(contact);
        result.Remove("siteLabel");
        foreach(var r in J.Items(result["records"]))r.AsObject().Remove("editedAt");
        return result;
    }

    static JsonObject SdWebBody(JsonObject shared,JsonNode revision,JsonNode baseNote)
    {
        var fields=new JsonObject();
        foreach(var k in ContactStore.FieldNames)fields[k]=shared[k]?.DeepClone();
        var body=new JsonObject{["revision"]=revision.DeepClone(),["fields"]=fields,["records"]=shared["records"].DeepClone()};
        // Omission leaves the separate note store untouched. Only edits need both copies for concurrency control.
        if(J.Str(shared,"notes")!=J.Str(baseNote)){
            fields["notes"]=shared["notes"].DeepClone();
            body["baseNote"]=baseNote.DeepClone();
        }
        return body;
    }

    // 首次同步允许缺键。显式的空值不能当成缺键，否则会把坏资料覆盖成初始状态。
    static (JsonNode local,JsonNode previous) SdFollowupSource(JsonObject data,string key,string baseKey)
    {
        JsonNode local=null,previous=null;
        if(data.TryGetPropertyValue(CRM_DATA_KEY,out var table)){
            if(table is not JsonObject contacts || (contacts.TryGetPropertyValue(key,out local) && local==null))
                throw new InvalidDataException("客户资料格式异常");
        }
        if(data.TryGetPropertyValue(baseKey,out var saved)){
            if(saved is not JsonObject baseline || baseline["shared"] is not JsonObject shared || shared["records"] is not JsonArray)
                throw new InvalidDataException("客户同步基线格式异常");
            previous=shared;
        }
        return (local,previous);
    }

    static JsonObject SdMergeContact(JsonNode local,JsonNode before,JsonObject web)
    {
        // 规整会过滤无效行，三方合并会把过滤结果解释成删除。先检查三份原始记录。
        if(local!=null)ValidateCrmContact(local);
        if(before!=null)ValidateCrmContact(before);
        ValidateCrmContact(web);
        if(before?["records"] is JsonArray {Count:>0} && local is JsonObject contact && !contact.ContainsKey("records"))
            throw new InvalidDataException("本地客户资料缺少跟进记录");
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

    // 校验合并后的完整快照。备注单独存储，不受普通字段长度限制。
    static string SdFollowupProblem(JsonObject outgoing,out string body)
    {
        body=null;
        foreach(var key in ContactStore.FieldNames){
            if(J.S(outgoing["fields"],key).Length<=ContactStore.FieldLimit)continue;
            var label=key switch{"name"=>"资料姓名","phone"=>"电话","job"=>"职业","platformId"=>"平台 ID","email"=>"邮箱","city"=>"城市",_=>"时区"};
            return $"请将「{label}」缩短到 {ContactStore.FieldLimit} 个字符以内。";
        }
        var records=outgoing["records"].AsArray();
        if(records.Count>ContactStore.RecordLimit)return $"合并后跟进记录超过 {ContactStore.RecordLimit} 条。";
        foreach(var record in records){
            if(J.S(record,"id").Length>ContactStore.RecordIdLimit)return "跟进记录编号过长。";
            if(J.S(record,"content").Length>ContactStore.ContentLimit)return $"单条跟进记录超过 {ContactStore.ContentLimit} 个字符。";
        }
        var json=outgoing.ToJsonString();
        if(Encoding.UTF8.GetByteCount(json)>SignalBridge.BridgeFollowup.BodyLimit)return "合并后的资料超过单次同步容量。";
        body=json;
        return null;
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
            void Warn(string reason){
                if(!Live()||activeTab()!=t||t.signalSyncWarning==key+reason)return;
                t.signalSyncWarning=key+reason;
                toast("Signal 客户跟进未同步，本地资料已保留。"+reason,"warn");
            }
            JsonNode local,previous;
            JsonObject merged;
            try{
                (local,previous)=SdFollowupSource(data,key,baseKey);
                if(local==null&&previous!=null)return; // Explicit local deletion must not delete the bridge's archive.
                if(web["fields"]["notes"]==null)return;
                if(local==null&&J.N0(web,"revision")==0&&J.Str(web["fields"],"notes")=="")return;
                merged=SdMergeContact(local,previous,web);
            }catch(InvalidDataException error){Warn(error.Message);return;}
            bool Unchanged(JsonObject snapshot)=>crmEq(SdFollowupSource(snapshot,key,baseKey).local,local)&&crmEq(snapshot[baseKey],data[baseKey]);
            var shared=SdShared(merged);
            var remote=web["fields"].DeepClone().AsObject();
            remote["records"]=web["records"].DeepClone();
            bool send=!crmEq(SdShared(remote),shared);
            if(!send)t.signalSyncWarning=null;
            if(!send&&crmEq(previous,shared)&&crmEq(crmNorm(local),merged))return;
            var current=await patchEval(p,"globalThis.__sdGate?.thread()",1200);
            if(!Live()||J.Str(J.At(current,"result","value"))!=key||!Unchanged(Read()))return;
            if(send){
                var outgoing=SdWebBody(shared,web["revision"],web["fields"]["notes"]);
                if(SdFollowupProblem(outgoing,out var body) is string problem){Warn(problem);return;}
                using var write=new HttpRequestMessage(HttpMethod.Post,url);
                write.Headers.Add("X-Commander-Profile",profile);
                write.Headers.Add("X-Commander-Account",account);
                write.Headers.Add("X-Commander-Binding",binding);
                write.Content=new StringContent(body,Encoding.UTF8,"application/json");
                using var posted=await httpLocal.SendAsync(write,cancel.Token);
                if(!posted.IsSuccessStatusCode){
                    // 版本冲突由下一轮重新读取并合并，格式错误需要用户处理。
                    if((int)posted.StatusCode is 400 or 413 or 422){
                        Warn("请检查资料格式、时区和记录大小。");
                        t.signalSyncAt=Now+30000;
                    }
                    return;
                }
                t.signalSyncWarning=null;
            }
            if(!Live())return;
            var latest=Read();
            if(!Unchanged(latest))return;
            var contacts=latest[CRM_DATA_KEY]?.DeepClone().AsObject()??new JsonObject();
            if(crmEq(previous,shared)&&crmEq(crmNorm(local),merged))return;
            contacts[key]=merged;
            var changes=db.Set(new JsonObject{[CRM_DATA_KEY]=contacts,[baseKey]=new JsonObject{["account"]=account,["binding"]=binding,["shared"]=shared}});
            changes.Remove(baseKey);
            broadcastStorage(t.key,changes);
        }catch(Exception e){log("signal followup",e.GetType().Name);t.signalSyncAt=Now+30000;}
        finally{t.signalSyncing=false;}
    }
}
