using System.Net;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeTranslation
{
    sealed record Channel(Uri Url,string Protocol,string Auth);
    static readonly System.Net.IPNetwork[] Excluded =
        "0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4 2001::/32 2001:db8::/32 2002::/16"
        .Split(' ').Select(s=>System.Net.IPNetwork.Parse(s)).ToArray();
    static readonly System.Net.IPNetwork PublicV6 = System.Net.IPNetwork.Parse("2000::/3");
    internal static bool PublicAddresses(IPAddress[] addresses) => addresses.Length>0 &&
        addresses.All(ip => (ip.AddressFamily==AddressFamily.InterNetwork || PublicV6.Contains(ip)) && !Excluded.Any(net=>net.Contains(ip)));

    // Resolve and check the complete answer set, then connect by IP. TLS still uses the original host.
    static readonly HttpClient Custom = new(new SocketsHttpHandler {
        UseProxy=false, AllowAutoRedirect=false, UseCookies=false,
        PooledConnectionLifetime=TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout=TimeSpan.FromSeconds(90),
        EnableMultipleHttp2Connections = true,
        KeepAlivePingPolicy = System.Net.Http.HttpKeepAlivePingPolicy.WithActiveRequests,
        KeepAlivePingDelay = TimeSpan.FromSeconds(30),
        KeepAlivePingTimeout = TimeSpan.FromSeconds(10),
        AutomaticDecompression=DecompressionMethods.GZip|DecompressionMethods.Deflate|DecompressionMethods.Brotli,
        ConnectCallback=ConnectPublic
    }) { Timeout=Timeout.InfiniteTimeSpan };

    internal static async ValueTask<Stream> ConnectPublic(SocketsHttpConnectionContext context, CancellationToken ct)
    {
        var endpoint=context.DnsEndPoint;
        var addresses=await Dns.GetHostAddressesAsync(endpoint.Host,ct);
        if (!PublicAddresses(addresses)) throw new HttpRequestException("Non-public endpoint");
        var socket=new Socket(SocketType.Stream,ProtocolType.Tcp) { NoDelay=true };
        try
        {
            await socket.ConnectAsync(addresses,endpoint.Port,ct);
            return new NetworkStream(socket,true);
        }
        catch { socket.Dispose(); throw; }
    }

    static Channel CustomChannel(JsonObject input,string protocol,string model,string key)
    {
        if (JsTrim(Field(input,"name")).Length is 0 or >60) throw new Failure("请填写 1–60 个字符的通道名称");
        string auth=Field(input,"authMode","auto");
        if (auth is not ("auto" or "none" or "bearer" or "api-key" or "x-api-key" or "x-goog-api-key")) throw new Failure("认证类型无效");
        if (key.Any(char.IsControl)) throw new Failure("API Key 格式无效");
        if (auth is not ("auto" or "none") && JsTrim(key)=="") throw new Failure("当前认证类型需要填写 API Key");
        if (model.Length==0 || model.Contains("://")) throw new Failure("请填写有效的模型 ID，不能包含空格或接口网址");
        if (!IsString(input["baseUrl"],out var raw) || raw.Length>2000) throw new Failure("请填写有效的接口地址");
        string mode=Field(input,"addressMode","auto");
        if (mode is not ("auto" or "full")) throw new Failure("地址类型无效");
        if (!Uri.TryCreate(JsTrim(raw),UriKind.Absolute,out var uri)) throw new Failure("接口地址须为完整的 HTTPS 网址");
        if (uri.Scheme!="https" || uri.UserInfo.Length!=0 || uri.Fragment.Length!=0 || uri.AbsoluteUri.Length>2400)
            throw new Failure("自定义接口须使用 HTTPS，地址中不能包含账号、密码或片段");
        string host=uri.IdnHost.ToLowerInvariant();
        if (!host.Contains('.') || host.EndsWith('.') || Regex.IsMatch(host,@"\.(localhost|local|internal|lan)$") ||
            uri.HostNameType==UriHostNameType.IPv6) throw new Failure("请使用可公开访问的 HTTPS 接口域名");
        if (uri.HostNameType!=UriHostNameType.Dns || IPAddress.TryParse(host,out _)) throw new Failure("自定义接口请填写域名地址");
        foreach (var param in uri.Query.TrimStart('?').Split('&',StringSplitOptions.RemoveEmptyEntries))
        {
            var pair=param.Split('=',2);
            if (pair.Length!=2 || WebUtility.UrlDecode(pair[0])!="api-version" ||
                !Regex.IsMatch(WebUtility.UrlDecode(pair[1]),@"\A[-a-zA-Z0-9_.]{1,100}\z"))
                throw new Failure("地址查询参数仅支持 api-version，请将 API Key 填入密钥栏");
        }
        string path=uri.AbsolutePath.TrimEnd('/');
        if (mode=="full" && protocol!="gemini")
        {
            if (path=="") throw new Failure("完整接口地址需要包含接口路径");
            return new(uri,protocol,auth);
        }
        bool known=Regex.IsMatch(path,@"/(chat/completions|responses|messages)$|:generateContent$");
        if (protocol=="gemini")
        {
            if (known && !path.EndsWith(":generateContent",StringComparison.Ordinal)) throw new Failure("接口地址与 Gemini 协议不一致");
            string prefix=known ? path[..path.LastIndexOf('/')] : (path=="" ? "/v1beta" : path)+(path.EndsWith("/models") ? "" : "/models");
            path=prefix+"/"+Uri.EscapeDataString(model)+":generateContent";
        }
        else
        {
            string suffix=protocol switch { "anthropic"=>"/messages","responses"=>"/responses",_=>"/chat/completions" };
            if (known && !path.EndsWith(suffix,StringComparison.Ordinal)) throw new Failure("接口地址与所选协议不一致");
            if (known) return new(uri,protocol,auth);
            path+=(Regex.IsMatch(path,@"/v[0-9]+(beta)?$") ? "" : "/v1")+suffix;
        }
        var final=new UriBuilder(uri){Path=path,Port=uri.IsDefaultPort ? -1 : uri.Port}.Uri;
        if (final.AbsoluteUri.Length>2400 || final.IdnHost!=uri.IdnHost) throw new Failure("请填写有效的接口地址");
        return new(final,protocol,auth);
    }

    static void Authenticate(HttpRequestMessage req,Channel channel,string key)
    {
        key=JsTrim(key);
        if (key=="" || channel.Auth=="none") return;
        string header=channel.Auth=="auto" ? channel.Protocol switch {
            "gemini"=>"x-goog-api-key","anthropic"=>"x-api-key",_=>"bearer"
        } : channel.Auth;
        if (header=="bearer") req.Headers.Add("Authorization","Bearer "+key);
        else req.Headers.Add(header,key);
    }
}
