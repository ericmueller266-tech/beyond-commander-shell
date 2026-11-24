using System.Net;
using System.Text;
using System.Text.Json;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

namespace BeyondShell;

// 手动 OCR：只处理用户主动提交的图片，不参与中文发送拦截。
internal sealed class OcrService : IDisposable
{
    readonly HttpListener listener = new();
    readonly CancellationTokenSource stop = new();
    const int MaxBytes = 25 * 1024 * 1024;
    public OcrService()
    {
        listener.Prefixes.Add("http://127.0.0.1:7791/");
        listener.Start();
        _ = Loop();
    }
    async Task Loop()
    {
        while (!stop.IsCancellationRequested)
        {
            HttpListenerContext c;
            try { c = await listener.GetContextAsync(); } catch { break; }
            _ = Handle(c);
        }
    }
    async Task Handle(HttpListenerContext c)
    {
        try
        {
            if (c.Request.HttpMethod != "POST" || c.Request.Url.AbsolutePath != "/ocr" ||
                c.Request.Headers["X-Beyond-Ocr"] != "1" || c.Request.Headers["Origin"] is not string origin ||
                !origin.StartsWith("chrome-extension://", StringComparison.Ordinal) ||
                c.Request.ContentLength64 <= 0 || c.Request.ContentLength64 > MaxBytes)
            { c.Response.StatusCode = 403; return; }
            using var ms = new MemoryStream(); await c.Request.InputStream.CopyToAsync(ms, stop.Token);
            if (ms.Length > MaxBytes) { c.Response.StatusCode = 413; return; }
            string contentType = c.Request.ContentType?.Split(';')[0].Trim().ToLowerInvariant() ?? "";
            if (contentType is not ("image/png" or "image/jpeg" or "image/webp" or "image/bmp" or "image/gif"))
                throw new InvalidDataException("仅支持 PNG、JPEG、WebP、BMP、GIF 图片");
            string text = await Recognize(ms.ToArray());
            await Json(c.Response, new { ok = true, text = text.Length > 20000 ? text[..20000] : text });
        }
        catch (Exception e) { c.Response.StatusCode = 400; await Json(c.Response, new { ok = false, error = e.Message }); }
        finally { try { c.Response.Close(); } catch { } }
    }
    static async Task<string> Recognize(byte[] bytes)
    {
        using var ras = new InMemoryRandomAccessStream();
        using (var writer = new DataWriter(ras))
        {
            writer.WriteBytes(bytes);
            await writer.StoreAsync();
            writer.DetachStream();
        }
        ras.Seek(0);
        var decoder = await BitmapDecoder.CreateAsync(ras);
        using var bitmap = await decoder.GetSoftwareBitmapAsync();
        var engine = OcrEngine.TryCreateFromUserProfileLanguages() ?? throw new InvalidOperationException("Windows 未安装 OCR 语言包");
        var result = await engine.RecognizeAsync(bitmap);
        return result.Text ?? "";
    }
    static async Task Json(HttpListenerResponse r, object value)
    {
        byte[] b = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value));
        r.ContentType = "application/json; charset=utf-8"; r.ContentLength64 = b.Length;
        await r.OutputStream.WriteAsync(b);
    }
    public void Dispose() { try { stop.Cancel(); listener.Stop(); listener.Close(); } catch { } }
}
