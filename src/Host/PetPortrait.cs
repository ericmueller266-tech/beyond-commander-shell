using System.Text.Json.Nodes;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
namespace BeyondShell;

internal static class PetPortrait
{
    static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect=false }) {
        Timeout=TimeSpan.FromMinutes(6), MaxResponseContentBufferSize=16*1024*1024
    };
    internal const string Brief = """
        Use the subject in the reference photo to design one original cute Q版 chibi desktop companion.
        Keep its recognizable markings, colors, hair or fur and distinctive costume. Oversized round head,
        tiny body, big sparkling eyes, blush, clear dark outlines, polished sticker style. Square transparent
        2x2 sprite sheet showing the SAME character exactly four times. Center a full body inside each
        quadrant, with 10% empty padding from each edge. Top left idle eyes open, top right happy eyes
        shut waving, bottom left playing with paws or hands up, bottom right asleep curled up. No
        other objects, no text, no labels, no panels, no lines, no shadows, no scenery.
        """;
    // 自定义动作：照着桌宠现在的样子，画它做某个动作的 8 帧（4 列 × 2 行），指挥舱切成 8 格接到图集后面
    internal static string ActionBrief(string action) => $"""
        The reference image shows one cute desktop companion character. Keep it EXACTLY the same character:
        same design, colors, markings, outfit, proportions and art style. Draw a transparent sprite sheet with
        4 columns and 2 rows: 8 animation frames, read left to right then top to bottom, of this character
        doing this action: "{action}". Frames form a smooth loop (frame 8 leads back to frame 1). The same size
        in every frame, full body centered in its cell with 12% empty padding, feet on the same baseline.
        No other characters, no text, no labels, no grid lines, no panels, no shadows, no scenery.
        """;
    internal static string Style(string description)
    {
        if (string.IsNullOrWhiteSpace(description)) return Brief;
        return "Use the subject in the reference photo. Keep recognizable features. Art direction: "
            + description.Trim()[..Math.Min(600,description.Trim().Length)]
            + ". Required format: square transparent 2x2 sprite sheet. Show the same full character in each cell with 10% padding. Top left idle, top right waving, bottom left playing, bottom right asleep. No grid, text, background or labels.";
    }
    static readonly string[] VeniceModels={"gpt-image-1-5-edit"};
    static bool IsVenice(JsonNode row)=>J.S(row,"provider")=="venice";
    static string ImageBase(JsonNode row)
    {
        if (IsVenice(row)) return "https://api.venice.ai/api/v1";
        if (J.S(row,"provider")=="openai") return "https://api.openai.com/v1";
        if (J.S(row,"provider")!="custom" || J.S(row,"apiFormat")!="chat") return "";
        string address=J.S(row,"baseUrl").TrimEnd('/');
        if(!Uri.TryCreate(address,UriKind.Absolute,out var url)||url.Scheme!="https"||url.UserInfo!=""||url.Query!=""||url.Fragment!="")return "";
        foreach(string suffix in new[]{"/chat/completions","/images/edits"})
            if(address.EndsWith(suffix,StringComparison.OrdinalIgnoreCase))return address[..^suffix.Length];
        return address;
    }

    internal static string[] ImageIds(string provider,JsonNode json)
    {
        bool Editable(JsonNode row){
            string id=J.S(row,"id").ToLowerInvariant(),type=J.S(row,"type");
            if (id.Length is 0 or >200 || id.Any(char.IsWhiteSpace) || id.Contains("://"))return false;
            if (provider=="venice") {
                var c=J.At(row,"model_spec","constraints");
                return (type=="image-edit"||id.EndsWith("-edit")||J.N0(c,"maxInputImages")>0)
                    && !J.IsFalse(J.Get(c,"supportsTransparentBackground"));
            }
            return id.StartsWith("gpt-image-") || id=="chatgpt-image-latest" ||
                (provider=="custom" && (type is "image" or "image-edit" || id.Contains("image") || id.Contains("flux")));
        }
        return J.Items(J.Get(json,"data")).Where(Editable).Select(x=>J.S(x,"id")).Distinct().Order().ToArray();
    }
    public static async Task<object> ListModels(string service)
    {
        try {
            var row=AiKeys.All().FirstOrDefault(r=>service==""?J.S(r,"provider")=="openai":"@saved:"+J.S(r,"id")==service);
            if(row==null||ImageBase(row)==""||J.S(row,"key")=="")return new{error="请先在首页保存图像服务密钥。"};
            using var req=new HttpRequestMessage(HttpMethod.Get, ImageBase(row)+(IsVenice(row)?"/models?type=all":"/models"));
            req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",J.S(row,"key"));
            using var client=AiKeys.ChannelProxy(row)??new HttpClient(new SocketsHttpHandler{AllowAutoRedirect=false,UseCookies=false});
            client.MaxResponseContentBufferSize=8*1024*1024;
            using var stop=new CancellationTokenSource(12000);
            using var response=await client.SendAsync(req,stop.Token);
            response.EnsureSuccessStatusCode();
            var ids=ImageIds(J.S(row,"provider"),JsonNode.Parse(await response.Content.ReadAsStringAsync(stop.Token)));
            if(ids.Length==0)return new{error="未查到可用的图像编辑模型，可手动输入。"};
            return new{models=ids};
        } catch {return new{error="图像模型刷新失败，请检查密钥和代理，也可以手动输入。"};}
    }

    static readonly string[] Models={"gpt-image-2.5-sunburst","gpt-image-2.6-sunburst"};
    // 发一次请求。返回 (图片, 出错说明, 换下一个模型再试)
    static async Task<(string png,string error,bool tryNext)> Once(string key,byte[] bytes,string model,string endpoint,string brief=null,string size="1024x1024")
    {
        const string prefix="data:image/png;base64,";
        using var req=new HttpRequestMessage(HttpMethod.Post,endpoint);
        req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",key.Trim());
        using var form=new MultipartFormDataContent();
        var file=new ByteArrayContent(bytes);
        file.Headers.ContentType=new MediaTypeHeaderValue("image/png");
        form.Add(file,"image","reference.png");
        form.Add(new StringContent(model),"model");
        form.Add(new StringContent(size),"size");
        form.Add(new StringContent("medium"),"quality");
        form.Add(new StringContent("transparent"),"background");
        form.Add(new StringContent("png"),"output_format");
        form.Add(new StringContent(brief??Brief),"prompt");
        bool venice=endpoint=="https://api.venice.ai/api/v1/image/edit";
        if(venice) {
            req.Content=new StringContent(JsonSerializer.Serialize(new {
                image=Convert.ToBase64String(bytes), prompt=brief??Brief, model, output_format="png",
                transparent_background=true, aspect_ratio=size=="1536x1024"?"3:2":"1:1"
            }),System.Text.Encoding.UTF8,"application/json");
        } else req.Content=form;
        using var routed=AiKeys.ProxyFor(req);
        using var response=await (routed??Client).SendAsync(req);
        if(venice && response.IsSuccessStatusCode && response.Content.Headers.ContentType?.MediaType=="image/png")
            return (prefix+Convert.ToBase64String(await response.Content.ReadAsByteArrayAsync()),"",false);
        string body=await response.Content.ReadAsStringAsync();
        int status=(int)response.StatusCode;
        if(response.IsSuccessStatusCode){
            using var doc=JsonDocument.Parse(body);
            if(venice && doc.RootElement.TryGetProperty("images",out var images))return (prefix+images[0].GetString(),"",false);
            return (prefix+doc.RootElement.GetProperty("data")[0].GetProperty("b64_json").GetString(),"",false);
        }
        string code="",param="",message="";
        try{
            using var doc=JsonDocument.Parse(body);
            if(doc.RootElement.TryGetProperty("error",out var e)&&e.ValueKind==JsonValueKind.String)message=e.GetString()??"";
            if(doc.RootElement.TryGetProperty("error",out e)&&e.ValueKind==JsonValueKind.Object){
                string Str(string n)=>e.TryGetProperty(n,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
                code=Str("code");param=Str("param");message=Str("message");
            }
        }catch{}
        if(status==400 && (param=="background" || message.Contains("transparent",StringComparison.OrdinalIgnoreCase) || message.Contains("background",StringComparison.OrdinalIgnoreCase)))
            return (null,"此模型不支持透明背景，请刷新模型并选择可编辑透明图片的模型（400）",false);
        bool modelProblem=status is 404 or 410 || param=="model" || code is "model_not_found" or "model_retired" ||
            message.Contains("model",StringComparison.OrdinalIgnoreCase)&&status==400&&code!="moderation_blocked";
        if(modelProblem)return (null,"这个账号用不了图像模型 "+model+"（"+status+"）",true);
        if(code=="moderation_blocked"||message.Contains("safety",StringComparison.OrdinalIgnoreCase))
            return (null,"照片没通过图像服务的安全检查，换一张只有宠物、没有人脸的照片再试（"+status+"）",false);
        if(code=="organization_verification_required"||message.Contains("verif",StringComparison.OrdinalIgnoreCase))
            return (null,"这个 OpenAI 账号需要先在 OpenAI 后台完成组织验证才能用图像模型（"+status+"）",false);
        string reason=status switch {
            401=>"API 密钥无效",403=>"账号无权使用图像模型",429=>"额度不足或请求过于频繁",
            402=>"图像服务余额不足",
            400 when param=="image"||message.Contains("invalid image",StringComparison.OrdinalIgnoreCase)=>"参考图片无效，请换一张 PNG 或 JPG",
            400=>"图像服务拒绝了编辑请求，请检查所选模型、尺寸和透明背景支持",_=>"图像服务暂时不可用"
        };
        return (null,reason+"（"+status+"）",false);
    }
    static int pending;
    public static Task<object> GenerateAction(string key,string image,string action,string selectedModel="")
    {
        action=new string((action??"").Where(c=>!char.IsControl(c) && c!='"').ToArray()).Trim();
        if(action.Length is 0 or > 60)return Task.FromResult<object>(new {error="请用一句话（60 字以内）写清楚要做什么动作。"});
        return Generate(key,image,ActionBrief(action),"1536x1024",selectedModel);
    }
    public static async Task<object> Generate(string key,string image,string brief=null,string size="1024x1024",string selectedModel="")
    {
        const string prefix="data:image/png;base64,";
        string endpoint="https://api.openai.com/v1/images/edits";
        string[] models=Models;
        if(key?.StartsWith("@saved:",StringComparison.Ordinal)==true)
        {
            var record=AiKeys.All().FirstOrDefault(r=>J.S(r,"id")==key[7..]);
            if(record==null||ImageBase(record)=="")return new {error="请检查已保存的图像服务。"};
            endpoint=ImageBase(record)+(IsVenice(record)?"/image/edit":"/images/edits");
            models=IsVenice(record)?VeniceModels:J.S(record,"provider")=="openai"?Models:new[]{J.S(record,"model")};
            key=J.S(record,"key");
            if(key=="")return new {error="自定义密钥不可用。"};
        }
        // 手选时只请求指定模型，不能因为失败而自动换成别的计费模型。
        selectedModel = (selectedModel ?? "").Trim();
        if (selectedModel.Length > 200 || selectedModel.Any(c => char.IsControl(c) || char.IsWhiteSpace(c)) || selectedModel.Contains("://"))
            return new {error="请填写有效的图像模型 ID，不要填写接口地址。"};
        if (selectedModel.Length > 0) models = new[] { selectedModel };
        // 没填密钥：用指挥舱首页「AI 密钥」里保存的 OpenAI 密钥
        if(string.IsNullOrWhiteSpace(key))key=AiKeys.OpenAiKey()??"";
        if(string.IsNullOrWhiteSpace(key))return new {error="没有可用的 OpenAI 密钥：在首页「AI 密钥」里添加一个，或在这里填写。"};
        if(string.IsNullOrWhiteSpace(key) || key.Length>512 || key.Any(char.IsControl) ||
           image.Length>6000000 || !image.StartsWith(prefix,StringComparison.Ordinal))
            return new {error="请检查图片和 API 密钥。"};
        if(Interlocked.Exchange(ref pending,1)!=0)return new {error="上一张桌宠还在生成，请稍候。"};
        try {
            byte[] bytes=Convert.FromBase64String(image[prefix.Length..]);
            // 只有内置服务的自动模式使用多模型回退。
            string last="图像服务暂时不可用";
            foreach(var model in models){
                var (png,error,tryNext)=await Once(key,bytes,model,endpoint,brief,size);
                if(png!=null)return new {png};
                last=error;
                if(!tryNext)break;
            }
            return new {error=last};
        }catch(OperationCanceledException){return new {error="生成超时，请先查看 API 用量。"};}
        catch(Exception){return new {error="未能取得图像，请检查服务连接和 API 用量。"};}
        finally{Interlocked.Exchange(ref pending,0);}
    }
}
