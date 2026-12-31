using System.Buffers.Binary;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalBridge;

internal sealed partial class BridgeLan
{
    async Task AcceptLoopAsync(TcpListener tcp, CertificateLease cert, CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            TcpClient client;
            try { client = await tcp.AcceptTcpClientAsync(stop); }
            catch { break; }
            bool accept;
            lock (sync)
            {
                accept = listener == tcp && sockets.Count < 64;
                if (accept) sockets.Add(client);
            }
            if (!accept) { try { client.Dispose(); } catch { } continue; }
            _ = Task.Run(() => ServeClientAsync(client, cert, stop));
        }
    }

    async Task ServeClientAsync(TcpClient client, CertificateLease cert, CancellationToken stop)
    {
        try
        {
            var peer = (client.Client.RemoteEndPoint as IPEndPoint)?.Address;
            using var ssl = new SslStream(client.GetStream(), false);
            using (var hsTimeout = CancellationTokenSource.CreateLinkedTokenSource(stop))
            {
                hsTimeout.CancelAfter(TimeSpan.FromSeconds(15));
                lock (sync)
                {
                    if (activeCert != cert || stop.IsCancellationRequested) return;
                    cert.Retain();
                }
                try
                {
                    await ssl.AuthenticateAsServerAsync(new SslServerAuthenticationOptions
                    {
                        ServerCertificate = cert.Value,
                        ClientCertificateRequired = false,
                        EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13
                    }, hsTimeout.Token);
                }
                finally { cert.Release(); }
            }

            using var reqTimeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
            reqTimeout.CancelAfter(TimeSpan.FromSeconds(120));
            using var hdrTimeout = CancellationTokenSource.CreateLinkedTokenSource(reqTimeout.Token);
            hdrTimeout.CancelAfter(TimeSpan.FromSeconds(15));
            var parsed = await LanHttp.ReadHttpRequestAsync(ssl, hdrTimeout.Token, reqTimeout.Token);
            if (parsed == null) return;
            using var body = parsed.Value.Body;
            await HandleRequestAsync(client, peer, parsed.Value.Method, parsed.Value.RawUrl, parsed.Value.Headers, parsed.Value.Body, ssl, reqTimeout, reqTimeout.Token);
        }
        catch { }
        finally
        {
            lock (sync)
            {
                sockets.Remove(client);
                foreach (var s in sessions.Values) s.Clients.Remove(client);
            }
            try { client.Dispose(); } catch { }
        }
    }

    internal static (JsonObject Data, string Error) ParseLogin(MemoryStream body)
    {
        if (body.Length > 4096) return (null,"请求内容过长");
        try
        {
            if (JsonNode.Parse(body.ToArray()) is JsonObject data)
            {
                // Force materialization here so duplicate keys fail before password verification.
                _ = data.Count;
                return (data,null);
            }
        }
        catch (Exception ex) when (ex is JsonException or ArgumentException or InvalidOperationException) { }
        return (null,"请求无法处理");
    }

    // Called under sync after Prune. A busy address cannot consume both hash slots.
    FailureEntry Touch(Dictionary<string, FailureEntry> entries, string ip, long until)
    {
        if (!entries.TryGetValue(ip, out var entry))
        {
            if (entries.Count >= 256) entries.Remove(entries.MinBy(pair => pair.Value.LastUse).Key);
            entries[ip] = entry = new FailureEntry(0, until);
        }
        entry.LastUse = ++loginSequence;
        return entry;
    }

    internal bool TryBeginLogin(string ip, long t)
    {
        Prune();
        lock (sync)
        {
            var window = Touch(logins, ip, t + 60000);
            if (failures.TryGetValue(ip, out var f)) f.LastUse = ++loginSequence;
            if (window.Count >= 20 || f?.Count >= 5 || activeHashes.Count >= 2 || !activeHashes.Add(ip)) return false;
            window.Count++;
            return true;
        }
    }

    internal void EndLogin(string ip, bool failed)
    {
        lock (sync)
        {
            activeHashes.Remove(ip);
            if (failed) Touch(failures, ip, now() + 15L * 60000).Count++;
        }
    }

    internal static bool ValidTarget(string rawUrl) => rawUrl != null && rawUrl.StartsWith('/') &&
        !rawUrl.StartsWith("//", StringComparison.Ordinal) && !rawUrl.Contains('\\');

    async Task HandleRequestAsync(TcpClient client, IPAddress peer, string method, string rawUrl,
        Dictionary<string, string> headers, MemoryStream body, Stream output, CancellationTokenSource reqTimeout, CancellationToken ct)
    {
        string H(string name) => headers.TryGetValue(name, out var v) ? v : null;
        var nets = interfaces();
        if (!JsCompat.Truthy(config["enabled"]) || !LocalPeer(peer, nets))
        {
            await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "仅允许同一局域网访问" }, null, ct);
            return;
        }
        var hosts = new HashSet<string>(nets.Select(n => n.Address + ":" + port), StringComparer.OrdinalIgnoreCase) { "127.0.0.1:" + port };
        string host = H("Host") ?? "";
        if (!hosts.Contains(host))
        {
            await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "局域网地址无效" }, null, ct);
            return;
        }
        if (!ValidTarget(rawUrl) || !Uri.TryCreate("https://" + host + rawUrl, UriKind.Absolute, out var uri))
        {
            await LanHttp.WriteJsonAsync(output, 400, new JsonObject { ["error"] = "请求无法处理" }, null, ct);
            return;
        }
        string pathname = uri.AbsolutePath;
        string fetchDest = H("Sec-Fetch-Dest");
        string fetchSite = H("Sec-Fetch-Site");
        string origin = H("Origin");
        bool entry = method == "GET" && pathname is "/" or "/index.html" or "/lan/login" && (string.IsNullOrEmpty(fetchDest) || fetchDest == "document");
        if (!entry && (fetchSite is "cross-site" or "same-site" || (!string.IsNullOrEmpty(origin) && !string.Equals(origin, "https://" + host, StringComparison.OrdinalIgnoreCase))))
        {
            await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "拒绝跨站访问" }, null, ct);
            return;
        }
        if (method is not ("GET" or "HEAD") && !string.Equals(origin, "https://" + host, StringComparison.OrdinalIgnoreCase))
        {
            await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "请从当前聊天网页操作" }, null, ct);
            return;
        }

        if (pathname == "/lan/login" && method == "POST")
        {
            if (H("X-Signal-LAN") != "1")
            {
                await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "请求无效" }, null, ct);
                return;
            }
            string ip = NormalizeIPv4(peer);
            long t = now();
            bool failed = false;
            if (!TryBeginLogin(ip, t))
            {
                await LanHttp.WriteJsonAsync(output, 429, new JsonObject { ["error"] = "尝试过于频繁，请稍后再试（连续失败需等待 15 分钟）" }, null, ct);
                return;
            }
            try
            {
                var (data, error) = ParseLogin(body);
                if (error != null)
                {
                    await LanHttp.WriteJsonAsync(output, 400, new JsonObject { ["error"] = error }, null, ct);
                    return;
                }
                var cfg = config;
                bool matches = data != null && await PasswordMatchesAsync(data["password"]?.ToString(), cfg["password"] as JsonObject);
                if (!ReferenceEquals(cfg, config) || !JsCompat.Truthy(config["enabled"]))
                {
                    await LanHttp.WriteJsonAsync(output, 401, new JsonObject { ["error"] = "共享设置已更新，请重新登录" }, null, ct);
                    return;
                }
                if (!matches || data?["username"]?.ToString() != cfg["username"]?.ToString())
                {
                    failed = true;
                    await LanHttp.WriteJsonAsync(output, 401, new JsonObject { ["error"] = "登录名或密码错误" }, null, ct);
                    return;
                }
                string previous = LanHttp.GetCookie(H("Cookie"), cookieName);
                if (!string.IsNullOrEmpty(previous)) Revoke(previous, client);
                string newToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
                bool full;
                lock (sync)
                {
                    failures.Remove(ip);
                    full = sessions.Count >= 32;
                    if (!full) sessions[newToken] = new SessionEntry(t + SessionMs);
                }
                if (full)
                {
                    await LanHttp.WriteJsonAsync(output, 429, new JsonObject { ["error"] = "登录数量已满，请稍后再试" }, null, ct);
                    return;
                }
                await LanHttp.WriteJsonAsync(output, 200, new JsonObject { ["ok"] = true },
                    $"{cookieName}={newToken}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age={SessionMs / 1000}", ct);
                return;
            }
            finally { EndLogin(ip, failed); }
        }

        string token = LanHttp.GetCookie(H("Cookie"), cookieName);
        SessionEntry session = null;
        long nowTs = now();
        if (!string.IsNullOrEmpty(token))
        {
            lock (sync) sessions.TryGetValue(token, out session);
        }
        if (session == null || session.Until <= nowTs)
        {
            if (!string.IsNullOrEmpty(token)) Revoke(token);
            if (entry) { await LanHttp.WriteHtmlAsync(output, LoginHtml, ct); return; }
            await LanHttp.WriteJsonAsync(output, 401, new JsonObject { ["error"] = "登录已失效，请重新登录" }, null, ct);
            return;
        }
        if (pathname == "/lan/logout" && method == "POST")
        {
            Revoke(token, client);
            await LanHttp.WriteJsonAsync(output, 200, new JsonObject { ["ok"] = true },
                $"{cookieName}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0", ct);
            return;
        }
        if (pathname == "/lan/session")
        {
            await LanHttp.WriteJsonAsync(output, 200, new JsonObject { ["username"] = config["username"]?.ToString() ?? "", ["expires"] = session.Until }, null, ct);
            return;
        }
        if (pathname == "/api/lan" || pathname.StartsWith("/api/lan/", StringComparison.Ordinal) ||
            pathname is "/api/transcription/install" or "/api/gif/key" or "/api/link-device" or "/api/translation-diagnostic" ||
            (pathname == "/api/adult-gif/recent" && method == "DELETE"))
        {
            await LanHttp.WriteJsonAsync(output, 403, new JsonObject { ["error"] = "此设置只能在主人电脑上操作" }, null, ct);
            return;
        }
        if (!TryAttach(token, session, client))
        {
            await LanHttp.WriteJsonAsync(output, 401, new JsonObject { ["error"] = "登录已失效，请重新登录" }, null, ct);
            return;
        }
        using var reply = await handler(new LanRequest(peer, method, rawUrl, H, body), ct);
        await LanHttp.WriteHttpResponseAsync(output, method, reply, reqTimeout, ct);
    }
}
