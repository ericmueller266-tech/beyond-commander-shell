using System.Buffers.Binary;
using System.IO.Pipes;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

internal sealed class BridgeLibraries(ContactStore contacts, HttpClient panel = null, string pipeName = "BeyondCommander.Replies.v1")
{
    internal static Action<JsonObject> AttachChoices {get;set;}
    const int MiB = 1024*1024;
    internal const int RepliesFrameLimit = 4 * MiB;
    static readonly HttpClient local = new(new HttpClientHandler {
        UseProxy=false, UseCookies=false, AllowAutoRedirect=false
    }) { Timeout=TimeSpan.FromSeconds(15), MaxResponseContentBufferSize=8*MiB };
    static BridgeReply Error(int status,string error) => new(status,new JsonObject { ["error"]=error });

    public async Task<BridgeReply> Post(string path,IPAddress peer,bool lan,string contentType,Stream input,CancellationToken ct)
    {
        if (path is not ("/api/commander-replies" or "/api/translation-library")) return null;
        bool replies=path=="/api/commander-replies";
        if (lan || !(peer.Equals(IPAddress.Loopback) || peer.Equals(IPAddress.IPv6Loopback) || peer.Equals(IPAddress.Loopback.MapToIPv6())) ||
            (replies && (!System.Net.Http.Headers.MediaTypeHeaderValue.TryParse(contentType, out var mime) ||
                         !string.Equals(mime.MediaType, "application/json", StringComparison.OrdinalIgnoreCase))))
            return Error(403,replies ? "仅本机可使用共享回复" : "统一通道库仅在账号所在电脑使用");
        try
        {
            var request=await BridgeWriteApi.ReadBody(input,replies ? RepliesFrameLimit : 2*MiB,ct);
            if (replies) return new(200,await Exchange(request,ct));
            using var message=new HttpRequestMessage(HttpMethod.Post,"http://127.0.0.1:7790/api/bt-translation-library")
            {
                Content=new StringContent(Stringify(request),Utf8,"application/json")
            };
            message.Headers.Add("X-Beyond-Channels","1");
            message.Headers.Add("Origin","http://127.0.0.1:7790");
            using var response=await (panel ?? local).SendAsync(message,ct);
            if ((int)response.StatusCode is >=300 and <400) return Error(503,"本机统一库未连接，请确认 Signal 面板已更新并启动");
            var raw=await response.Content.ReadAsStringAsync(ct);
            if (raw.Length>2*MiB) return Error(502,"统一库返回过大");
            JsonNode value;
            try { value=Parse(raw); }
            catch (JsonException) { return Error(502,"本机统一通道库返回无效"); }
            if (!response.IsSuccessStatusCode)
                return Error((int)response.StatusCode,IsString((value as JsonObject)?["error"],out var text) && text!="" ? text : "统一库暂不可用");
            if(value is JsonObject library&&library["items"] is JsonArray)AttachChoices?.Invoke(library);
            return new(200,value);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (BridgeHttpException e) when (replies && e.StatusCode==413)
        { return new(413,new JsonObject { ["error"]="body-too-large", ["message"]=e.Message }); }
        catch (BridgeHttpException e) when (replies && e.StatusCode==400)
        { return new(500,new JsonObject { ["error"]="bridge-error", ["message"]=e.Message }); }
        catch { return Error(503,replies ? "指挥舱未连接" : "本机统一库未连接，请确认 Signal 面板已更新并启动"); }
    }

    async Task<JsonNode> Exchange(JsonNode request,CancellationToken ct)
    {
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(4500);
        var token=timeout.Token;
        using var pipe=new NamedPipeClientStream(".",pipeName,PipeDirection.InOut,PipeOptions.Asynchronous,
            System.Security.Principal.TokenImpersonationLevel.Identification);
        await pipe.ConnectAsync(4500,token);
        var bytes=Utf8.GetBytes(Stringify(new JsonObject { ["account"]=contacts.Identity(), ["request"]=request }));
        if (bytes.Length>RepliesFrameLimit) throw new InvalidDataException();
        var prefix=new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(prefix,bytes.Length);
        await pipe.WriteAsync(prefix,token);
        await pipe.WriteAsync(bytes,token);
        using var reader=new StreamReader(pipe,Utf8,false,4096,true);
        var chars=new char[4096];
        var result=new StringBuilder();
        while (true)
        {
            int n=await reader.ReadAsync(chars.AsMemory(),token);
            int end = Array.IndexOf(chars, '\n', 0, n);
            int count = end < 0 ? n : end;
            if (n == 0 || result.Length + count > 5 * MiB) throw new InvalidDataException();
            result.Append(chars, 0, count);
            if (end >= 0) return Parse(result.ToString());
        }
    }
}
