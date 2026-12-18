using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static class AiModels
{
    static string Url(string provider)=>provider switch
    {
        "deepseek"=>"https://api.deepseek.com/models",
        "openai"=>"https://api.openai.com/v1/models",
        "anthropic"=>"https://api.anthropic.com/v1/models?limit=1000",
        "gemini"=>"https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
        "openrouter"=>"https://openrouter.ai/api/v1/models",
        "groq"=>"https://api.groq.com/openai/v1/models",
        "together"=>"https://api.together.xyz/v1/models",
        "fireworks"=>"https://api.fireworks.ai/inference/v1/models",
        "mistral"=>"https://api.mistral.ai/v1/models",
        "venice"=>"https://api.venice.ai/api/v1/models?type=text",
        _=>null
    };

    internal static string[] Parse(string provider,JsonNode root)
    {
        var rows=root as JsonArray ?? J.Get(root,provider=="gemini"?"models":"data") as JsonArray;
        var ids=new HashSet<string>(StringComparer.Ordinal);
        if(rows!=null)foreach(var r in rows.OfType<JsonObject>())
        {
            string id=J.S(r,provider=="gemini"?"name":"id");
            if(provider=="gemini" && id.StartsWith("models/"))id=id[7..];
            if(id.Length is 0 or >200 || !Regex.IsMatch(id,@"\A[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]*\z") || id.Contains("..") || id.Contains("://"))continue;
            if(J.IsFalse(J.Get(r,"active")) || J.IsTrue(J.Get(r,"offline")) || J.IsTrue(J.At(r,"model_spec","offline")))continue;
            if(provider=="gemini" && J.Get(r,"supportedGenerationMethods") is JsonArray methods && !methods.Any(x=>J.Str(x)=="generateContent"))continue;
            if(provider=="venice" && J.S(r,"type") is not ("" or "text"))continue;
            if(provider=="together" && J.S(r,"type") is not ("" or "chat"))continue;
            if(J.IsFalse(J.At(r,"capabilities","completion_chat")))continue;
            if(J.At(r,"architecture","output_modalities") is JsonArray outputs && !outputs.Any(x=>J.Str(x)=="text"))continue;
            if(Regex.IsMatch(id,@"(^|[/_.-])(embed(ding)?s?|whisper|rerank(er)?|moderation|image|tts|realtime|dall-e|sora|transcribe)([/_.-]|$)",RegexOptions.IgnoreCase))continue;
            ids.Add(id);
        }
        return ids.OrderBy(x=>x,StringComparer.OrdinalIgnoreCase).Take(2000).ToArray();
    }

    public static async Task<object> Query(JsonNode input)
    {
        try
        {
            var provider=J.S(input,"provider");
            var url=Url(provider);
            if(url==null)return new {error="请手动填写模型 ID"};
            var id=J.S(input,"id");
            var old=id==""?null:AiKeys.All().FirstOrDefault(x=>J.S(x,"id")==id && J.S(x,"provider")==provider);
            var key=J.S(input,"key").Trim();
            if(key=="")key=J.S(old,"key");
            if(key.Length is 0 or >4096 || key.Any(char.IsControl))return new {error="请先填写 API Key"};
            var row=new JsonObject();
            try{AiKeys.ApplyProxy(row,input,old);}catch{return new {error="请检查 SOCKS5 代理设置"};}
            using var req=new HttpRequestMessage(HttpMethod.Get,url);
            if(provider=="anthropic"){req.Headers.Add("x-api-key",key);req.Headers.Add("anthropic-version","2023-06-01");}
            else if(provider=="gemini")req.Headers.Add("x-goog-api-key",key);
            else req.Headers.Add("Authorization","Bearer "+key);
            using var client=AiKeys.ChannelProxy(row) ?? new HttpClient(new SocketsHttpHandler{Proxy=CurrentSystemProxy.Create(),AllowAutoRedirect=false,UseCookies=false});
            client.MaxResponseContentBufferSize=8*1024*1024;
            using var timeout=new CancellationTokenSource(12000);
            using var response=await client.SendAsync(req,timeout.Token).ConfigureAwait(false);
            if(!response.IsSuccessStatusCode)return new {error="无法获取列表（HTTP "+(int)response.StatusCode+"），可手动输入"};
            var body=await response.Content.ReadAsByteArrayAsync(timeout.Token).ConfigureAwait(false);
            var models=Parse(provider,JsonNode.Parse(body));
            if(models.Length==0)return new {error="未查到可用的文本模型，可手动输入"};
            return new {models};
        }
        catch(OperationCanceledException){return new {error="查询超时，可手动输入"};}
        catch{return new {error="无法获取列表，请检查网络和代理，或手动输入"};}
    }
}
