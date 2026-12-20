using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static class AiModels
{
    static readonly HttpClient Shared = new(new SocketsHttpHandler { Proxy=CurrentSystemProxy.Create(), AllowAutoRedirect=false, UseCookies=false, PooledConnectionLifetime=TimeSpan.FromMinutes(5) }) { MaxResponseContentBufferSize=8*1024*1024 };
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

    internal static string ProviderError(int status,byte[] body)
    {
        string code="";
        if(status==429 && body.Length<=131072)
        {
            try{var e=JsonNode.Parse(body)?["error"];code=J.S(e,"code")+" "+J.S(e,"type");}
            catch(Exception ex) when(ex is System.Text.Json.JsonException or InvalidOperationException){}
        }
        string reason=status switch {
            401=>"密钥认证失败，请核对密钥及接口",
            402 or 456=>"服务商提示额度不足，请检查余额",
            403=>"服务拒绝访问，请核对权限、地区或网络限制",
            404=>"接口未提供模型列表，请核对地址",
            407=>"代理认证失败，请检查代理设置",
            429 when Regex.IsMatch(code,"insufficient_quota|billing|credit",RegexOptions.IgnoreCase)=>"额度不足，请检查服务商账户",
            429 when Regex.IsMatch(code,"rate_limit|too_many_requests",RegexOptions.IgnoreCase)=>"服务商限制请求频率，请稍后重试",
            429=>"服务商限流或额度不足，请稍后重试并检查用量",
            _=>"无法获取列表，请检查服务状态"
        };
        return $"HTTP {status} · {reason}";
    }

    public static async Task<object> Query(JsonNode input)
    {
        try
        {
            var provider=J.S(input,"provider");
            bool check=J.IsTrue(input?["checkSaved"]);
            var url=Url(provider);
            var id=J.S(input,"id");
            var old=id==""?null:AiKeys.All().FirstOrDefault(x=>J.S(x,"id")==id && J.S(x,"provider")==provider);
            if(check && old==null)return new {error="密钥已变更，请重新打开密钥列表"};
            string wire=provider;
            var key=check ? J.S(old,"key") : J.S(input,"key").Trim();
            if(check && provider=="deepl")url=key.EndsWith(":fx",StringComparison.Ordinal) ?
                "https://api-free.deepl.com/v2/usage" : "https://api.deepl.com/v2/usage";
            if(check && provider=="custom")
            {
                wire=J.S(old,"apiFormat");
                var target=new UriBuilder(AiScan.CustomEndpoint(J.S(old,"baseUrl"),wire,J.S(old,"model"),"auto"));
                if(target.Query.Length!=0)return new {error="此自定义接口无法安全推断模型列表地址，请在统一通道中检测"};
                string path=Regex.Replace(target.Path,@"/(chat/completions|messages|models/[^/]+:generateContent)$","/models");
                if(path==target.Path)return new {error="此接口请在统一通道中检测"};
                target.Path=path;
                url=target.Uri.AbsoluteUri;
            }
            if(url==null)return new {error="请手动填写模型 ID"};
            if(key=="")key=J.S(old,"key");
            if(key.Length is 0 or >4096 || key.Any(char.IsControl))return new {error="请先填写 API Key"};
            var row=new JsonObject();
            try{AiKeys.ApplyProxy(row,check ? old : input,old);}catch{return new {error="请检查 SOCKS5 代理设置"};}
            using var req=new HttpRequestMessage(HttpMethod.Get,url);
            req.Headers.UserAgent.ParseAdd("BeyondCommander/67");
            if(wire=="anthropic"){req.Headers.Add("x-api-key",key);req.Headers.Add("anthropic-version","2023-06-01");}
            else if(wire=="deepl")req.Headers.Add("Authorization","DeepL-Auth-Key "+key);
            else if(wire=="gemini")req.Headers.Add("x-goog-api-key",key);
            else req.Headers.Add("Authorization","Bearer "+key);
            using var proxy=AiKeys.ChannelProxy(row);
            if(proxy!=null)proxy.MaxResponseContentBufferSize=8*1024*1024;
            var client=proxy ?? Shared;
            using var timeout=new CancellationTokenSource(12000);
            using var response=await client.SendAsync(req,timeout.Token).ConfigureAwait(false);

            var body=await response.Content.ReadAsByteArrayAsync(timeout.Token).ConfigureAwait(false);
            if(!response.IsSuccessStatusCode)return new {error=ProviderError((int)response.StatusCode,body)};
            var root=JsonNode.Parse(body);
            if(wire=="deepl")return root?["character_count"]!=null ? new {message="密钥认证成功，已连接 DeepL。"} : (object)new {error="用量接口响应异常"};
            var models=Parse(wire,root);
            if(check && models.Length>0)
            {
                var selected=J.S(old,"model");
                return new {message=selected!="" && !models.Contains(selected) ?
                    "已连接，但列表未包含当前模型，请核对模型权限。" : "已连接，模型列表可用。翻译额度需单独确认。"};
            }
            if(models.Length==0)return new {error="未查到可用的文本模型，可手动输入"};
            return new {models};
        }
        catch(OperationCanceledException){return new {error="查询超时，可手动输入"};}
        catch(HttpRequestException ex){return new {error=ex.HttpRequestError switch {
            HttpRequestError.NameResolutionError=>"域名解析失败，请检查网络或代理",
            HttpRequestError.SecureConnectionError=>"安全连接失败，请检查证书和系统时间",
            HttpRequestError.ProxyTunnelError=>"代理连接失败，请核对代理地址和端口",
            _=>"无法连接服务，请检查网络、系统代理及此密钥的 SOCKS5 配置"
        }};}
        catch(System.Text.Json.JsonException){return new {error="服务未返回有效的模型列表，请检查接口地址"};}
        catch{return new {error="无法获取列表，请检查网络和代理，或手动输入"};}
    }
}
