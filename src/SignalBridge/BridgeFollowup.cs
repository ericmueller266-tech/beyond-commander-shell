using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

// Bind desktop edits to both the account and current stable contact identity.
// Resolve each write afresh: a previous GET may precede a relink or contact merge.
internal sealed class BridgeFollowup(IBridgeReader bridge, int port, ContactStore contacts, Action<JsonObject> broadcast, LocalNotesStore notes)
{
    internal const int BodyLimit = 8 << 20;
    static BridgeReply Error(int status, string error) => new(status,new JsonObject { ["error"]=error });
    static string Encode(string key) => Uri.EscapeDataString(key).Replace("%21","!").Replace("%27","'")
        .Replace("%28","(").Replace("%29",")").Replace("%2A","*");

    public async Task<HttpResponseMessage> Handle(Uri url,string method,bool lan,string profile,string accountHeader,
        string bindingHeader,Stream input,CancellationToken token)
    {
        if (method is not ("GET" or "POST") ||
            url.AbsolutePath.Split('/') is not ["","api","conversations",{Length:>0} encoded,"followup"]) return null;
        string cid=Uri.UnescapeDataString(encoded);
        string key=JsCompat.JsTrim(BridgeReadApi.Query(url,"key") ?? "");
        string account=null,binding=null;
        bool desktop=BridgeReadApi.Query(url,"desktop")!=null;
        if (desktop && (lan || profile!=port.ToString() || !Regex.IsMatch(cid,@"\A[a-fA-F0-9-]{36}\z")))
            return Error(403,"account mismatch").ToHttp();
        JsonNode data=null;
        if (method=="POST")
        {
            try { data=await BridgeWriteApi.ReadBody(input,BodyLimit,token); }
            catch (BridgeHttpException e) { return Error(e.StatusCode>0 ? e.StatusCode : 400,e.Message).ToHttp(); }
        }
        if (desktop)
        {
            var list=await bridge.ListConversations(new JsonObject { ["includeArchived"]=true });
            var matches=list.AsArray().OfType<JsonObject>().Where(c=>(string)c["id"]==cid).Take(2).ToArray();
            if (matches.Length!=1) return Error(404,"conversation unavailable").ToHttp();
            key=ContactStore.StableContactKey(matches[0]);
            account=contacts.Identity();
            binding=Encode(key.Length==0 ? cid : key);
            if (method=="POST" && (accountHeader!=account || bindingHeader!=binding))
                return Error(409,"identity changed").ToHttp();
        }
        string id=Regex.IsMatch(key,@"\A(?:aci|group|user):[^\s]{1,200}\z") ? key : cid;
        BridgeReply reply;
        bool writing=false;
        try
        {
            token.ThrowIfCancellationRequested();
            contacts.Adopt(id,cid);
            if (method=="GET")
            {
                var resultData=contacts.Read(id).DeepClone();
                if(desktop) resultData["fields"]["notes"]=notes.Read(cid);
                reply=new(200,resultData);
            }
            else
            {
                writing=true;
                token.ThrowIfCancellationRequested();
                // The web note has its own store and revision. A concurrent edit must
                // survive even if the contact fields have already been committed.
                bool updateNote=desktop && data?["fields"]?["notes"]!=null;
                string note=null;
                if(updateNote && (!JsCompat.IsString(data["fields"]["notes"],out note) ||
                    !JsCompat.IsString(data["baseNote"],out string prior) || notes.Read(cid)!=prior))
                    return Error(409,"note changed").ToHttp();
                reply=new(200,contacts.Write(id,data));
                if(updateNote && note!=(string)data["baseNote"] && !notes.TrySet(cid,note,true,data["baseNote"]))
                    return Error(409,"note changed").ToHttp();
                if(updateNote && note!=(string)data["baseNote"]) broadcast(new JsonObject { ["type"]="conversations" });
                broadcast(new JsonObject { ["type"]="followup", ["conversationId"]=id });
            }
        }
        catch (BridgeHttpException e)
        {
            reply=Error(!writing ? 409 : e.StatusCode>0 ? e.StatusCode : 400,e.Message);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            reply=Error(503,"客户资料或备注文件暂时无法访问，请检查后重试。");
        }
        var result=reply.ToHttp();
        if (account!=null)
        {
            result.Headers.Add("X-Commander-Profile",port.ToString());
            result.Headers.Add("X-Commander-Account",account);
            result.Headers.Add("X-Commander-Binding",binding);
        }
        return result;
    }
}
