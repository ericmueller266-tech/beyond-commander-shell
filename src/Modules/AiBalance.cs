using System.Globalization;
using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

internal static class AiBalance
{
    static readonly HttpClient Shared = new(new SocketsHttpHandler { Proxy=CurrentSystemProxy.Create(), AllowAutoRedirect=false, UseCookies=false, PooledConnectionLifetime=TimeSpan.FromMinutes(5) }) { MaxResponseContentBufferSize=262144 };
    static readonly SemaphoreSlim slots = new(3,3);
    internal static Uri Endpoint(JsonNode row)
    {
        switch(J.S(row,"provider"))
        {
            case "deepseek": return new Uri("https://api.deepseek.com/user/balance");
            case "openrouter": return new Uri("https://openrouter.ai/api/v1/key");
            case "venice": return new Uri("https://api.venice.ai/api/v1/api_keys/rate_limits");
            case "custom":
                var path=J.S(row,"quotaPath");
                if(path=="" || !Regex.IsMatch(path,@"\A/[a-zA-Z0-9_~-][a-zA-Z0-9_~./-]{0,199}\z") || path.Contains("..") ||
                    !Uri.TryCreate(J.S(row,"baseUrl"),UriKind.Absolute,out var origin) || origin.Scheme!="https" || origin.UserInfo!="" ||
                    !Uri.TryCreate(origin,path,out var uri) || origin.Authority!=uri.Authority) return null;
                return uri;
            default: return null;
        }
    }

    internal static void Configure(JsonObject row,JsonNode input)
    {
        foreach(string field in new[]{"quotaPath","quotaField","quotaUnit"})row[field]=J.S(input,field).Trim();
        if(J.S(row,"quotaPath")=="" && J.S(row,"quotaField")=="" && J.S(row,"quotaUnit")=="")return;
        if(Endpoint(row)==null)throw new Exception("额度查询请填以 / 开头的同站路径，不含网址、参数或密钥");
        if(!Regex.IsMatch(J.S(row,"quotaField"),@"\A[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\z") || J.S(row,"quotaField").Length>120)
            throw new Exception("请填写剩余额度字段，例如 data.remaining");
        if(!Regex.IsMatch(J.S(row,"quotaUnit"),@"\A[\p{L}0-9$¥€%]{1,16}\z"))throw new Exception("请填写额度单位，例如 USD、次、Token");
    }

    internal static string Parse(JsonNode row,JsonNode root)
    {
        static string Number(JsonNode node)
        {
            if(node is not JsonValue || !decimal.TryParse(node.ToString(), NumberStyles.Float,CultureInfo.InvariantCulture,out var amount))
                throw new FormatException();
            return amount.ToString("0.############################",CultureInfo.InvariantCulture);
        }
        var parts=new List<string>();
        switch(J.S(row,"provider"))
        {
            case "deepseek":
                foreach(var entry in J.Items(J.Get(root,"balance_infos")).Take(4))
                    if(J.S(entry,"currency") is "USD" or "CNY")
                        parts.Add(Number(J.Get(entry,"total_balance"))+" "+J.S(entry,"currency"));
                break;
            case "openrouter":
                if(J.Get(root,"data") is JsonObject data && data.ContainsKey("limit_remaining"))
                    return data["limit_remaining"]==null ? "密钥未设限额，账户余额未知" : "密钥剩余 "+Number(data["limit_remaining"])+" Credits";
                break;
            case "venice":
                foreach(string unit in new[]{"USD","DIEM","BUNDLED_CREDITS"})
                    if(J.At(root,"data","balances",unit) is JsonValue n)parts.Add(Number(n)+" "+(unit=="BUNDLED_CREDITS"?"Credits":unit));
                break;
            case "custom":
                var current=root;
                foreach(var field in J.S(row,"quotaField").Split('.'))
                    current=current is JsonArray a && int.TryParse(field,out var i) && i>=0 && i<a.Count ? a[i] : J.Get(current,field);
                return "剩余 "+Number(current)+" "+J.S(row,"quotaUnit");
        }
        if(parts.Count==0)throw new FormatException();
        return "账户余额 "+string.Join(" · ",parts);
    }

    public static async Task<object> Query(string id)
    {
        if(!await slots.WaitAsync(0))return new {error="正在查询其他通道，请稍后重试"};
        try
        {
            var row=AiKeys.All().FirstOrDefault(r=>J.S(r,"id")==id);
            var endpoint=row==null?null:Endpoint(row);
            if(endpoint==null)return new {error="通道未配置额度查询"};
            using var request=new HttpRequestMessage(HttpMethod.Get,endpoint);
            string key=J.S(row,"key");
            switch(J.S(row,"apiFormat"))
            {
                case "anthropic": request.Headers.Add("x-api-key",key); request.Headers.Add("anthropic-version","2023-06-01"); break;
                case "gemini": request.Headers.Add("x-goog-api-key",key);break;
                default: request.Headers.Add("Authorization","Bearer "+key);break;
            }
            using var proxy=AiKeys.ChannelProxy(row);
            if(proxy!=null)proxy.MaxResponseContentBufferSize=262144;
            var client=proxy ?? Shared;
            using var timeout=new CancellationTokenSource(10000);
            using var response=await client.SendAsync(request,timeout.Token);
            if(!response.IsSuccessStatusCode)return new {error=(int)response.StatusCode switch {
                401 or 403=>"无查询权限，请检查密钥",429=>"查询过于频繁，请稍后重试",404=>"找不到额度查询接口",
                _=>"查询失败（HTTP "+(int)response.StatusCode+"）"}};
            var root=JsonNode.Parse(await response.Content.ReadAsByteArrayAsync(timeout.Token));
            return new {text=Parse(row,root)};
        }
        catch(OperationCanceledException){return new {error="查询超时"};}
        catch(HttpRequestException){return new {error="连接失败，请检查网络或代理"};}
        catch{return new {error="无法读取余额，请核对接口和字段"};}
        finally{slots.Release();}
    }
}
