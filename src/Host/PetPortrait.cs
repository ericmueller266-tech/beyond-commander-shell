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
    static int pending;
    public static async Task<object> Generate(string key,string image)
    {
        const string prefix="data:image/png;base64,";
        if(string.IsNullOrWhiteSpace(key) || key.Length>512 || key.Any(char.IsControl) ||
           image.Length>6000000 || !image.StartsWith(prefix,StringComparison.Ordinal))
            return new {error="请检查图片和 API 密钥。"};
        if(Interlocked.Exchange(ref pending,1)!=0)return new {error="上一张桌宠还在生成，请稍候。"};
        try {
            using var req=new HttpRequestMessage(HttpMethod.Post,"https://api.openai.com/v1/images/edits");
            req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",key.Trim());
            using var form=new MultipartFormDataContent();
            var file=new ByteArrayContent(Convert.FromBase64String(image[prefix.Length..]));
            file.Headers.ContentType=new MediaTypeHeaderValue("image/png");
            form.Add(file,"image","reference.png");
            form.Add(new StringContent("gpt-image-1.5"),"model");
            form.Add(new StringContent("1024x1024"),"size");
            form.Add(new StringContent("medium"),"quality");
            form.Add(new StringContent("transparent"),"background");
            form.Add(new StringContent("png"),"output_format");
            form.Add(new StringContent(Brief),"prompt");
            req.Content=form;
            using var response=await Client.SendAsync(req);
            if(!response.IsSuccessStatusCode){
                string reason=(int)response.StatusCode switch {
                    401=>"API 密钥无效",403=>"账号无权使用图像模型",429=>"额度不足或请求过于频繁",
                    400=>"图像服务未接受这张照片或请求",_=>"图像服务暂时不可用"
                };
                return new {error=reason+"（"+(int)response.StatusCode+"）"};
            }
            using var doc=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var encoded=doc.RootElement.GetProperty("data")[0].GetProperty("b64_json").GetString();
            return new {png=prefix+encoded};
        }catch(OperationCanceledException){return new {error="生成超时，请先查看 API 用量。"};}
        catch(Exception){return new {error="未能取得图像，请检查服务连接和 API 用量。"};}
        finally{Interlocked.Exchange(ref pending,0);}
    }
}
