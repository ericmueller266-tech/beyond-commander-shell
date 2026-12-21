using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static BeyondShell.SignalBridge.JsCompat;

namespace BeyondShell.SignalBridge;

// Only an existing, locally configured key route may supply proxy coordinates.
internal interface ISocksRoute { System.Net.WebProxy Proxy { get; } }

internal sealed partial class BridgeTranslation
{
    internal static async Task<string> ProbeSocks(System.Net.WebProxy proxy, CancellationToken ct, int budgetMs = 4500)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(budgetMs);
        var token = deadline.Token;
        using var socket = new System.Net.Sockets.TcpClient();
        try
        {
            await socket.ConnectAsync(proxy.Address.IdnHost, proxy.Address.Port, token);
            using var stream = socket.GetStream();
            var auth = proxy.Credentials as System.Net.NetworkCredential;
            byte[] hello = auth == null ? [5,1,0] : [5,2,0,2];
            await stream.WriteAsync(hello, token);
            var reply = new byte[2];
            await stream.ReadExactlyAsync(reply, token);
            if (reply[0] != 5) return "protocol";
            if (reply[1] == 0) return null;
            if (reply[1] == 255 || (reply[1] == 2 && auth == null)) return "denied";
            if (reply[1] != 2) return "protocol";
            var user = Encoding.UTF8.GetBytes(auth.UserName ?? "");
            var password = Encoding.UTF8.GetBytes(auth.Password ?? "");
            if (user.Length is 0 or >255 || password.Length is 0 or >255) return "denied";
            byte[] packet = [1, (byte)user.Length, ..user, (byte)password.Length, ..password];
            try { await stream.WriteAsync(packet, token); }
            finally
            {
                System.Security.Cryptography.CryptographicOperations.ZeroMemory(password);
                System.Security.Cryptography.CryptographicOperations.ZeroMemory(packet);
            }
            await stream.ReadExactlyAsync(reply, token);
            return reply[0] != 1 ? "protocol" : reply[1] == 0 ? null : "denied";
        }
        catch (EndOfStreamException) { return "protocol"; }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return "timeout"; }
        catch (System.Net.Sockets.SocketException e)
        {
            ct.ThrowIfCancellationRequested();
            return e.SocketErrorCode == System.Net.Sockets.SocketError.TimedOut ? "timeout" : "network";
        }
    }

    const string DiagnosticSystem = "Translate the user text into English. Output only the translation.";
    static HttpRequestMessage DiagnosticRequest(string provider, JsonObject profile, out string wire, out bool responses, out Channel channel)
    {
        channel = null;
        wire = provider;
        responses = false;
        if (provider == "google") return new(HttpMethod.Get, "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=Hello");
        bool custom = provider.StartsWith("custom:", StringComparison.OrdinalIgnoreCase) && Guid.TryParseExact(provider[7..], "D", out _);
        if (!custom && provider != "deepl" && !Endpoints.ContainsKey(provider)) throw new Failure("请选择可检测的翻译通道");
        string key = Field(profile, "key");
        string model = JsTrim(Field(profile, "model"));
        if (provider == "gemini" && model.StartsWith("models/", StringComparison.Ordinal)) model = model[7..];
        if (provider != "deepl" && (model.Length is 0 or > 200 || model.Any(c => IsJsWhite(c) || c < 32 || c == 127) ||
            provider == "gemini" && model.Contains("://"))) throw new Failure("模型 ID 须为 1–200 个字符，不能包含空格或接口网址");
        string format = custom || provider == "openai" ? Field(profile, "apiFormat", "chat") : "chat";
        if (custom && format is not ("chat" or "responses" or "anthropic" or "gemini")) throw new Failure("请选择有效的自定义接口协议");
        if (!custom && format is not ("chat" or "responses")) throw new Failure("请选择有效的 OpenAI 接口类型");
        if (!custom && JsTrim(key) == "") throw new Failure("请先填写此通道的密钥");
        if (key.Length > 4096 || key.Any(char.IsControl)) throw new Failure("密钥格式无效");
        if (provider == "deepl")
        {
            var url = key.EndsWith(":fx", StringComparison.Ordinal) ? "https://api-free.deepl.com/v2/translate" : "https://api.deepl.com/v2/translate";
            var request = new HttpRequestMessage(HttpMethod.Post, url);
            request.Headers.Add("Authorization", "DeepL-Auth-Key " + key);
            request.Content = new StringContent("""{"text":["Hello"],"target_lang":"EN"}""", Encoding.UTF8, "application/json");
            return request;
        }
        if (custom)
        {
            if (format == "gemini" && model.StartsWith("models/", StringComparison.Ordinal)) model = model[7..];
            channel = CustomChannel(profile, format, model, key);
            wire = format is "gemini" or "anthropic" ? format : "openai";
        }
        responses = format == "responses";
        var extras = new JsonObject();
        if (!custom && provider != "gemini") extras["stream"] = false;
        if (provider == "anthropic") extras["max_tokens"] = 100;
        return Request(wire, key, model, responses, DiagnosticSystem, "Hello", extras, channel);
    }

    static (string, string) DiagnosticError(int status, string wire, JsonNode data)
    {
        var error = (data as JsonObject)?["error"] as JsonObject;
        string code = (error?["code"] ?? error?["type"])?.ToString() ?? "";
        return status switch
        {
            401 => ("authentication", "密钥无效或认证方式不匹配"),
            402 when wire == "venice" => ("quota", "Venice AI 额度不足，请检查服务商余额"),
            403 => ("permission", "服务拒绝访问，请检查模型权限、地区或服务商限制"),
            404 => ("not-found", "接口路径或模型不存在，请核对地址和模型 ID"),
            429 when Regex.IsMatch(code, "insufficient_quota|billing|credit", RegexOptions.IgnoreCase) => ("quota", "服务商返回额度不足，请检查余额"),
            429 => ("rate-or-quota", "服务商返回限流或额度不足，请检查服务商控制台"),
            _ => ("service", "服务暂不可用，请稍后重试")
        };
    }

    // A date snapshot may pin the requested alias. Preserve size and variant suffixes.
    internal static string ModelWarning(string requested, string actual)
    {
        static string Family(string id) => Regex.Replace(id.ToLowerInvariant(),
            @"^(?:models/|openai/|anthropic/)|[-_]20[0-9]{2}-?(?:0[1-9]|1[0-2])-?(?:0[1-9]|[12][0-9]|3[01])\z", "");
        static bool Valid(string id) => id != null && Regex.IsMatch(id, @"\A[a-zA-Z0-9._:/@+-]{1,200}\z");
        if (!Valid(requested) || !Valid(actual) || Family(requested) == Family(actual)) return null;
        return $"模型不匹配（请求 {requested}，实际返回 {actual}）";
    }

    internal async Task<BridgeReply> Diagnose(Stream body, CancellationToken ct)
    {
        long start = Environment.TickCount64;
        BridgeReply Result(string code, string message, int? status = null, string preview = null)
        {
            var result = new JsonObject
            {
                ["ok"] = code == "ready",
                ["code"] = code,
                ["message"] = message,
                ["elapsedMs"] = code == "configuration" ? 0 : Environment.TickCount64 - start
            };
            if (status != null) result["status"] = status.Value;
            if (preview != null) result["preview"] = preview[..Math.Min(120, preview.Length)];
            return new(200, result);
        }
        HttpRequestMessage request;
        string wire, requested;
        bool responses;
        Channel channel;
        try
        {
            if (await BridgeWriteApi.ReadBody(body, 32768, ct) is not JsonObject input ||
                !IsString(input["provider"], out var provider) || input["profile"] is not JsonObject profile)
                return Result("configuration", "通道参数无效");
            request = DiagnosticRequest(provider, profile, out wire, out responses, out channel);
            requested = provider is "google" or "deepl" ? null : JsTrim(Field(profile, "model"));
        }
        catch (Failure e) { return Result("configuration", e.Message); }
        catch (InvalidOperationException) { return Result("configuration", RouteError); }
        catch (FormatException) { return Result("configuration", "通道参数无效"); }
        catch (BridgeHttpException e) { return new(e.StatusCode, new JsonObject { ["error"] = e.StatusCode == 413 ? "body-too-large" : "invalid-body", ["message"] = e.Message }); }
        using (request)
        using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            timeout.CancelAfter(15000);
            try
            {
                if(request.Headers.UserAgent.Count==0)request.Headers.UserAgent.ParseAdd("BeyondCommander/67");
                using var route=ResolveRoute(request,channel);
                if (route is ISocksRoute socks)
                {
                    var failure = await ProbeSocks(socks.Proxy, timeout.Token);
                    if (failure != null) return Result(failure, failure switch {
                        "denied" => "SOCKS5 鉴权失败，请检查代理账号和密码",
                        "protocol" => "SOCKS5 协议不匹配，请检查是否误填 HTTP 代理端口",
                        "timeout" => "SOCKS5 连接超时，请检查代理节点",
                        _ => "无法连接 SOCKS5 代理，请检查主机和端口"
                    });
                }
                request.Version = System.Net.HttpVersion.Version20;
                request.VersionPolicy = HttpVersionPolicy.RequestVersionOrLower;
                using var response = await (transport ?? route ?? (channel == null ? Remote : Custom)).SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                var raw = await Read(response.Content, 131072, timeout.Token);
                int status = (int)response.StatusCode;
                JsonNode data = null;
                try { data = JsonNode.Parse(raw); } catch (JsonException) { }
                if (!response.IsSuccessStatusCode)
                {
                    var (code, message) = DiagnosticError(status, wire, data);
                    if (status is 401 or 403 && AuthCode(data) is { Length: > 0 } reason) message += $"（{reason}）";
                    return Result(code, message, status);
                }
                if (IsString((data as JsonObject)?["model"], out var actual) && ModelWarning(requested, actual) is string warning)
                    return Result("model-mismatch", warning, status);
                string preview = "";
                try
                {
                    preview = JsTrim(wire switch
                    {
                        "google" => string.Concat(data[0].AsArray().Select(row => (string)row[0])),
                        "deepl" => (string)data["translations"][0]["text"] ?? "",
                        "gemini" when channel == null => string.Join("\n", data["candidates"][0]["content"]["parts"].AsArray()
                            .Where(part => !Truthy(part["thought"])).Select(part => (string)part["text"] ?? "")),
                        _ => Extract(data as JsonObject, wire, responses, channel != null)
                    });
                }
                catch (Exception e) when (e is InvalidOperationException or ArgumentOutOfRangeException or NullReferenceException or Failure) { }
                return preview.Length == 0 ? Result("invalid-output", "服务可访问，但返回格式或内容不符合所选协议", status)
                    : Result("ready", "连接成功，模型已返回有效内容", status, preview);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return Result("timeout", "连接检测超时，请检查网络或接口"); }
            catch (InvalidOperationException) { return Result("configuration", RouteError); }
            catch (Failure e) when (e.Message == CustomProxyError) { return Result("configuration", CustomProxyError); }
            catch (Exception e) when (e is Failure or HttpRequestException or IOException)
            {
                ct.ThrowIfCancellationRequested();
                return Result("network", "连接失败，请检查服务地址、证书和网络");
            }
        }
    }
}
