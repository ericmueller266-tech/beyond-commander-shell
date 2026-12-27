using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
    static readonly Dictionary<string,string> Endpoints = new(StringComparer.Ordinal) {
        ["openai"]="https://api.openai.com/v1/chat/completions",
        ["anthropic"]="https://api.anthropic.com/v1/messages",
        ["openrouter"]="https://openrouter.ai/api/v1/chat/completions",
        ["deepseek"]="https://api.deepseek.com/chat/completions",
        ["groq"]="https://api.groq.com/openai/v1/chat/completions",
        ["gemini"]="https://generativelanguage.googleapis.com/v1beta/models",
        ["together"]="https://api.together.xyz/v1/chat/completions",
        ["fireworks"]="https://api.fireworks.ai/inference/v1/chat/completions",
        ["mistral"]="https://api.mistral.ai/v1/chat/completions",
        ["cohere"]="https://api.cohere.com/v2/chat",
        ["venice"]="https://api.venice.ai/api/v1/chat/completions"
    };

    static JsonObject Params(string provider,string model,string family,bool responses)
    {
        static JsonObject Json(string raw) => JsonNode.Parse(raw).AsObject();
        string m = model.ToLowerInvariant();
        var low = new JsonObject { ["temperature"]=0.2 };
        if (provider=="openai" && family=="reasoning")
        {
            string effort = Regex.IsMatch(m,@"^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?$") ? "minimal" : "low";
            return responses ? new() { ["reasoning"]=new JsonObject { ["effort"]=effort } } : new() { ["reasoning_effort"]=effort };
        }
        if (provider is "openai" or "anthropic") return low;
        if (provider=="gemini")
        {
            if (m.Contains("gemini-2.5-flash") || m.Contains("gemini-2.5-pro"))
                low["thinkingConfig"]=new JsonObject { ["thinkingBudget"]=m.Contains("gemini-2.5-flash") ? 0 : 128 };
            else if (m.Contains("gemini-3")) return m.Contains("flash-lite") ? new() :
                Json("""{"generationConfig":{"thinkingConfig":{"thinkingLevel":"low"}}}""");
            return new() { ["generationConfig"]=low };
        }
        if (provider=="deepseek") return Json("""{"thinking":{"type":"disabled"},"temperature":1.3}""");
        if (family=="gpt-oss") return provider switch {
            "groq"=>Json("""{"reasoning_effort":"low","include_reasoning":false}"""),
            "openrouter"=>Json("""{"reasoning":{"effort":"low","exclude":true}}"""),
            _=>Json("""{"reasoning_effort":"low"}""")
        };
        if (provider=="openrouter")
        {
            if (family=="reasoning") return Json("""{"reasoning":{"effort":"low","exclude":true}}""");
            if (family is "openai" or "claude" or "gemini" || Regex.IsMatch(m,"llama|mistral")) return low;
        }
        if (provider is "groq" or "together" or "fireworks" or "venice" &&
            Regex.IsMatch(m,"llama|mistral|gemma|command") && !Regex.IsMatch(m,"deepseek|qwen|r1|reason|think")) return low;
        return provider is "mistral" or "cohere" ? low : new();
    }

    static Uri Endpoint(string provider,string model,bool responses,Channel channel)
    {
        if(channel!=null)return channel.Url;
        if(responses)return new Uri("https://api.openai.com/v1/responses");
        return new Uri(Endpoints[provider]+(provider=="gemini"?"/"+Uri.EscapeDataString(model)+":generateContent":""));
    }

    static HttpRequestMessage Request(string provider,string key,string model,bool responses,string system,string user,JsonObject extras,Channel channel,bool reduced=false)
    {
        var request = new HttpRequestMessage(HttpMethod.Post,Endpoint(provider,model,responses,channel));
        JsonObject User() => new() { ["role"]="user", ["content"]=user };
        JsonObject Parts(string s) => new() { ["parts"]=new JsonArray(new JsonObject { ["text"]=s }) };
        JsonObject data;
        if (provider=="anthropic")
        {
            if (channel==null) request.Headers.Add("x-api-key",key);
            request.Headers.Add("anthropic-version","2023-06-01");
            data=new() { ["model"]=model,["max_tokens"]=4096,["system"]=system,["messages"]=new JsonArray(User()) };
        }
        else if (provider=="gemini")
        {
            if (channel==null) request.Headers.Add("x-goog-api-key",key);
            var content=Parts(user);
            content["role"]="user";
            data=new() { ["systemInstruction"]=Parts(system),["contents"]=new JsonArray(content) };
        }
        else
        {
            if (channel==null) request.Headers.Add("Authorization","Bearer "+key);
            data=responses ? new() { ["model"]=model,["instructions"]=system,["input"]=user,["store"]=false } :
                new() { ["model"]=model,["messages"]=new JsonArray(new JsonObject { ["role"]="system",["content"]=system },User()) };
            if (provider=="venice")
            {
                data["stream"]=false;
                data["reasoning"]=new JsonObject { ["enabled"]=false };
                data["venice_parameters"]=JsonNode.Parse("""{"include_venice_system_prompt":false,"disable_thinking":true,"strip_thinking_response":true,"enable_web_search":"off","enable_web_scraping":false,"enable_web_citations":false,"enable_x_search":false}""");
            }
        }
        if (channel!=null)
        {
            if (key.Length>0) request.Options.Set(CustomRouteKey,key);
            Authenticate(request,channel,key);
            if (provider!="gemini") data["stream"]=false;
        }
        if(reduced)
        {
            data.Remove("store");
            data.Remove("stream");
            data.Remove("reasoning");
            data.Remove("venice_parameters");
            if(provider!="anthropic")data.Remove("max_tokens");
        }
        else foreach (var e in extras) data[e.Key]=e.Value?.DeepClone();
        request.Content=new StringContent(Stringify(data),Encoding.UTF8,"application/json");
        return request;
    }

    // 正文和结束原因必须对应同一个候选。第一项无效时不能跳到未经检查的下一项。
    static JsonObject FirstCandidate(JsonNode items) => (items as JsonArray)?.FirstOrDefault() as JsonObject;

    static bool Truncated(JsonObject data)
    {
        static bool Limit(JsonNode value) => value?.ToString() is "length" or "max_tokens" or "MAX_TOKENS";
        return Limit(data?["finish_reason"]) || Limit(data?["stop_reason"]) ||
            Limit(FirstCandidate(data?["choices"])?["finish_reason"]) ||
            Limit(FirstCandidate(data?["candidates"])?["finishReason"]) ||
            data?["status"]?.ToString() == "incomplete";
    }

    static string Extract(JsonObject data,string provider,bool responses,bool custom, bool diagnostic = false)
    {
        static IEnumerable<JsonObject> Rows(JsonNode n) => (n as JsonArray)?.OfType<JsonObject>() ?? [];
        static string Text(JsonObject row) => IsString(row["text"],out var s) ? s : "";
        static bool Typed(JsonObject row) => row["type"]?.ToString()=="text";
        var choice=FirstCandidate(data?["choices"]);
        var candidate=FirstCandidate(data?["candidates"]);
        if (Truncated(data)) throw new Failure(provider=="venice"
            ? "Venice 模型输出未完成，请重试或更换模型，原文已保留" : "模型输出未完成，请重试或更换模型");
        if (responses) return string.Join("\n",Rows(data?["output"]).Where(x=>x["type"]?.ToString()=="message" && x["role"]?.ToString()=="assistant")
            .SelectMany(x=>Rows(x["content"])).Where(x=>x["type"]?.ToString()=="output_text").Select(Text));
        if (provider=="anthropic") return string.Join("\n",Rows(data?["content"]).Where(Typed).Select(Text));
        if (provider=="gemini") return string.Join(diagnostic && !custom ? "\n" : "", Rows((candidate?["content"] as JsonObject)?["parts"]).Where(x=>!Truthy(x["thought"])).Select(Text));
        if (provider=="cohere") return string.Join("\n",Rows((data?["message"] as JsonObject)?["content"]).Where(Typed).Select(Text));
        var value=(choice?["message"] as JsonObject)?["content"];
        string output=IsString(value,out string s) ? s : "";
        if (custom && value is JsonArray) output=string.Join("\n",Rows(value).Where(x=>Typed(x)||x["type"]?.ToString()=="output_text").Select(Text));
        if (provider=="venice")
        {
            if (value is JsonArray) output=string.Join("\n",Rows(value).Where(x=>Typed(x)||x["type"]?.ToString()=="output_text").Select(Text));
            if (JsTrim(output)=="") throw new Failure("Venice 未返回有效译文，请检查模型，原文已保留");
        }
        return output;
    }

    async Task<string> Ai(JsonObject input,string provider,string text,string to,string key,JsonArray context,bool reply,
        string model,bool responses,JsonArray trail,CancellationToken ct,Channel channel,bool manual,bool interactive)
    {
        string wire=channel?.Protocol switch { null=>provider, "anthropic"=>"anthropic","gemini"=>"gemini",_=>"openai" };
        string family=channel?.Protocol switch { null=>Family(provider,model),"anthropic"=>"claude","gemini"=>"gemini","responses"=>"openai",_=>"generic" };
        bool useExtras=channel==null && !reply && !Truthy(input["noExtras"]);
        async Task<string> Once(bool retry)
        {
            var (system,user)=Prompt(family,to,text,retry ? new JsonArray() : context,retry || Truthy(input["strict"]),reply,JsTrim(Field(input,"prompt")));
            bool retryOptions=false;
            while (true)
            {
                ct.ThrowIfCancellationRequested();
                var endpoint=Endpoint(wire,model,responses,channel);
                bool reduced=retryOptions||rejected.Get(endpoint,model)!=null;
                var extras=useExtras ? Params(provider,model,family,responses) : new JsonObject();
                using var request=Request(wire,key,model,responses,system,user,extras,channel,reduced);
                if(request.Headers.UserAgent.Count==0)request.Headers.UserAgent.ParseAdd("BeyondCommander/67");
                string bucket=TranslationQueue.Bucket(request.RequestUri,key);
                bool bypass = manual;
                manual = false;
                using var turn = await WaitTurn(bucket, bypass, ct, interactive);
                using var route=ResolveRoute(request,channel);
                request.Version = System.Net.HttpVersion.Version20;
                request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;
                using var res=await (transport ?? route ?? (channel==null ? Remote : Custom)).SendAsync(request,HttpCompletionOption.ResponseHeadersRead,ct);
                int status=(int)res.StatusCode;
                if (!res.IsSuccessStatusCode)
                {
                    if (!reduced && (extras.Count>0 || responses || provider=="venice" || channel!=null && wire!="gemini") && status is 400 or 422 && Rejected(await Read(res.Content,1<<20,ct)))
                    {
                        retryOptions=true;
                        continue;
                    }
                    if (status is 401 or 403) throw await AuthFailure(res, ct);
                    if(status==429)throw await Limited(res,bucket,provider,ct,bypass);
                    if (status==402 && provider=="venice") throw new Failure("Venice AI 额度不足，请检查服务商余额");
                    throw new Failure($"翻译服务返回 {status}，请检查密钥、模型或额度");
                }
                if(retryOptions)rejected.Remember(endpoint,model);
                limits.Success(bucket, bypass);
                var data=JsonNode.Parse(await Read(res.Content,1<<20,ct)) as JsonObject;
                var output=Extract(data,wire,responses,channel!=null);
                if (JsTrim(output)=="") throw new Failure(Empty);
                output=Clean(output,text,reply);
                return output.Length==0 ? throw new Failure(Empty) : output;
            }
        }
        var value=await Once(false);
        if (reply || !Answered(value,text)) return value;
        trail.Add(provider+"：模型没有翻译，而是回答或拒绝了这条消息");
        try { value=await Once(true); }
        catch(Exception ex) when (ex is Failure or HttpRequestException or IOException or JsonException)
        {
            ct.ThrowIfCancellationRequested();
            string reason=ex is Failure ? ex.Message : ex is JsonException ? Empty : "连不上（网络到不了这个服务）";
            trail.Add(provider+"（严格重试）："+reason);
            if (ex is Failure { Retry: not null }) throw;
            // Preserve the upstream backoff even when the first answer needed correction.
            throw new Failure("翻译重试失败，请检查网络与通道设置后重试。",(ex as Failure)?.Retry);
        }
        if (!Answered(value,text)) return value;
        trail.Add(provider+"（严格重试）：还是没有按要求翻译");
        throw new Failure("AI 两次都没有按翻译回答，没有替换。"+Hint);
    }
}
