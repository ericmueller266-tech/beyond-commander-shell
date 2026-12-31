using System.Net;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

// Wire framing is independent of sessions, login throttling and listener lifetime.
internal static class LanHttp
{
    internal static async Task<(string Method, string RawUrl, Dictionary<string, string> Headers, MemoryStream Body)?> ReadHttpRequestAsync(Stream stream, CancellationToken headerCt, CancellationToken bodyCt)
    {
        using var headerBuf = new MemoryStream();
        byte[] b = new byte[4096];
        int end = -1;
        while (headerBuf.Length < 16384)
        {
            int n = await stream.ReadAsync(b, headerCt);
            if (n == 0) return null;
            int start = Math.Max(0, (int)headerBuf.Length - 3);
            headerBuf.Write(b, 0, n);
            int offset = headerBuf.GetBuffer().AsSpan(start, (int)headerBuf.Length - start).IndexOf("\r\n\r\n"u8);
            if (offset < 0) continue;
            end = start + offset + 4;
            break;
        }
        if (end < 0 || end > 16384) return null;
        string headerText = Encoding.ASCII.GetString(headerBuf.GetBuffer(), 0, end - 4);
        string[] lines = headerText.Split("\r\n");
        if (lines.Length == 0) return null;
        string[] reqLine = lines[0].Split(' ');
        if (reqLine.Length < 3) return null;
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < lines.Length; i++)
        {
            int idx = lines[i].IndexOf(':');
            if (idx <= 0) continue;
            string k = lines[i][..idx].Trim();
            string v = lines[i][(idx + 1)..].Trim();
            if (k.Equals("Content-Length", StringComparison.OrdinalIgnoreCase) && headers.TryGetValue(k, out var prior) && prior == v) continue;
            headers[k] = headers.TryGetValue(k, out var existing) ? existing + "; " + v : v;
        }
        using var body = new MemoryStream();
        if (headers.ContainsKey("Transfer-Encoding"))
        {
            await WriteJsonAsync(stream, 501, new JsonObject { ["error"]="unsupported-transfer-encoding" }, null, bodyCt);
            return null;
        }
        if (headers.TryGetValue("Content-Length", out var clStr))
        {
            if (!long.TryParse(clStr, System.Globalization.NumberStyles.None, null, out long cl))
            {
                await WriteJsonAsync(stream, 400, new JsonObject { ["error"]="invalid-content-length" }, null, bodyCt);
                return null;
            }
            if (cl > BridgeSendApi.SendLimit)
            {
                await WriteJsonAsync(stream, 413, new JsonObject { ["error"]="body-too-large", ["message"]="请求内容过大" }, null, bodyCt);
                return null;
            }
            body.Capacity = (int)Math.Min(cl, 65536);
            byte[] buf = new byte[16384];
            int buffered = (int)Math.Min(headerBuf.Length - end, cl);
            body.Write(headerBuf.GetBuffer(), end, buffered);
            long remaining = cl - buffered;
            while (remaining > 0)
            {
                int n = await stream.ReadAsync(buf.AsMemory(0, (int)Math.Min(buf.Length, remaining)), bodyCt);
                if (n == 0) return null;
                body.Write(buf, 0, n);
                remaining -= n;
            }
            body.Position = 0;
        }
        return (reqLine[0], reqLine[1], headers, new MemoryStream(body.GetBuffer(), 0, (int)body.Length, false, true));
    }

    internal static string GetCookie(string cookieHeader, string name)
    {
        if (string.IsNullOrEmpty(cookieHeader)) return null;
        foreach (string part in cookieHeader.Split(';'))
        {
            string trimmed = part.Trim();
            int eq = trimmed.IndexOf('=');
            if (eq > 0 && trimmed[..eq] == name) return trimmed[(eq + 1)..];
        }
        return null;
    }

    internal static async Task WriteJsonAsync(Stream stream, int status, JsonObject body, string setCookie = null, CancellationToken ct = default)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
        var sb = new StringBuilder();
        sb.Append($"HTTP/1.1 {status} {(HttpStatusCode)status}\r\n");
        sb.Append("Content-Type: application/json; charset=utf-8\r\n");
        sb.Append($"Content-Length: {bytes.Length}\r\n");
        sb.Append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n");
        if (!string.IsNullOrEmpty(setCookie)) sb.Append($"Set-Cookie: {setCookie}\r\n");
        sb.Append("\r\n");
        await stream.WriteAsync(Encoding.ASCII.GetBytes(sb.ToString()), ct);
        await stream.WriteAsync(bytes, ct);
        await stream.FlushAsync(ct);
    }

    internal static async Task WriteHtmlAsync(Stream stream, string html, CancellationToken ct)
    {
        byte[] bytes = Encoding.UTF8.GetBytes(html);
        var sb = new StringBuilder();
        sb.Append("HTTP/1.1 200 OK\r\n");
        sb.Append("Content-Type: text/html; charset=utf-8\r\n");
        sb.Append($"Content-Length: {bytes.Length}\r\n");
        sb.Append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\n");
        sb.Append("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'\r\n");
        sb.Append("Connection: close\r\n\r\n");
        await stream.WriteAsync(Encoding.ASCII.GetBytes(sb.ToString()), ct);
        await stream.WriteAsync(bytes, ct);
        await stream.FlushAsync(ct);
    }

    internal static async Task WriteHttpResponseAsync(Stream output, string method, HttpResponseMessage reply, CancellationTokenSource reqTimeout, CancellationToken ct)
    {
        var sb = new StringBuilder();
        sb.Append($"HTTP/1.1 {(int)reply.StatusCode} {reply.ReasonPhrase ?? reply.StatusCode.ToString()}\r\n");
        bool isSse = string.Equals(reply.Content.Headers.ContentType?.MediaType, "text/event-stream", StringComparison.OrdinalIgnoreCase);
        if (isSse) reqTimeout.CancelAfter(Timeout.InfiniteTimeSpan);
        foreach (var h in reply.Headers)
            if (h.Key is not ("Connection" or "Transfer-Encoding" or "Keep-Alive"))
                sb.Append($"{h.Key}: {string.Join(", ", h.Value)}\r\n");
        if (reply.Content.Headers.ContentType != null)
            sb.Append($"Content-Type: {reply.Content.Headers.ContentType}\r\n");
        foreach (var h in reply.Content.Headers)
            if (h.Key is not ("Content-Type" or "Content-Length"))
                sb.Append($"{h.Key}: {string.Join(", ", h.Value)}\r\n");
        sb.Append("Referrer-Policy: no-referrer\r\nConnection: close\r\n");
        if (reply.Content.Headers.ContentLength is long len && !isSse)
            sb.Append($"Content-Length: {len}\r\n");
        sb.Append("\r\n");
        await output.WriteAsync(Encoding.ASCII.GetBytes(sb.ToString()), ct);
        if (method != "HEAD" && (int)reply.StatusCode is not (204 or 304))
            await reply.Content.CopyToAsync(output, ct);
        await output.FlushAsync(ct);
    }
}
