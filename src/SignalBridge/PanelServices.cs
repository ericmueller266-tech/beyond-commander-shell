using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

// One anonymous pipe pair per child. No additional listener, tokens, files or account lookup.
internal sealed class PanelServices
{
    readonly BridgeTranslation translation = new();
    readonly BridgeLocalInfo info = new();
    const string Prefix = "@panel-v1 ";
    const int MaxPending = 32;
    readonly Dictionary<Guid,CancellationTokenSource> pending = new();
    readonly SemaphoreSlim outputGate = new(1,1);
    readonly Func<bool> restoreLogin;
    internal PanelServices(Func<bool> restoreLogin = null) => this.restoreLogin = restoreLogin;

    internal static void Configure(ProcessStartInfo start)
    {
        start.RedirectStandardInput = start.RedirectStandardOutput = true;
        start.StandardInputEncoding = start.StandardOutputEncoding = new UTF8Encoding(false);
        start.Environment["BEYOND_PANEL_SERVICES"] = "1";
    }

    internal async Task<BridgeReply> Execute(string method, string path, byte[] body, CancellationToken ct)
    {
        if (path.Length > 8192 || !path.StartsWith("/api/",StringComparison.Ordinal) || path.Contains('#') ||
            !Uri.TryCreate("http://127.0.0.1"+path,UriKind.Absolute,out var uri) ||
            uri.AbsolutePath != path.Split('?',2)[0]) return Problem(400);
        using var input = new MemoryStream(body,false);
        return (method,uri.AbsolutePath) switch
        {
            ("POST","/api/translate") => await translation.Post(input,ct),
            ("POST","/api/translation-diagnostic") => await translation.Diagnose(input,ct),
            ("GET","/api/translation-models") => await BridgeModels.Handle(uri,method,ct),
            ("GET","/api/local-info" or "/api/weather") =>
                await info.Get(uri.AbsolutePath=="/api/local-info",BridgeReadApi.Query(uri,"city"),ct),
            _ => Problem(404)
        };
    }
    static BridgeReply Problem(int code) => new(code,new JsonObject { ["error"]="本地服务暂不可用，请稍后重试" });

    internal async Task Pump(StreamReader reader, StreamWriter writer, CancellationToken stop = default)
    {
        using var closed = CancellationTokenSource.CreateLinkedTokenSource(stop);
        var jobs = new List<Task>();
        try
        {
            await writer.WriteLineAsync("panel-ready-v1");
            await writer.FlushAsync(closed.Token);
            while (await reader.ReadLineAsync(closed.Token) is string line)
            {
                if (!line.StartsWith(Prefix,StringComparison.Ordinal)) continue;
                if (line.Length > 370000) break;
                var args = line[Prefix.Length..].Split(' ',4);
                if (args.Length < 2 || !Guid.TryParseExact(args[0],"D",out var id)) continue;
                lock (pending)
                {
                    if (args[1]=="cancel")
                    {
                        if (pending.TryGetValue(id,out var job)) job.Cancel();
                        continue;
                    }
                    if (args.Length!=4 || pending.ContainsKey(id)) break;
                    // A cancelled request may still be unwinding when its replacement arrives.
                    // Reject overflow individually, never tear down the whole account's pipe.
                    if (pending.Count>=MaxPending) args[1]="busy";
                    pending.Add(id,CancellationTokenSource.CreateLinkedTokenSource(closed.Token));
                }
                jobs.RemoveAll(task=>task.IsCompleted);
                var frame = ProcessFrame(id,args,writer,closed);
                if (args[1]=="busy") await frame;
                else jobs.Add(frame);
            }
        }
        catch (Exception e) when (e is IOException or ObjectDisposedException or OperationCanceledException or InvalidOperationException) { }
        finally
        {
            closed.Cancel();
            await Task.WhenAll(jobs);
            reader.Dispose();
            try { writer.Dispose(); } catch (Exception e) when (e is IOException or ObjectDisposedException) { }
        }
    }

    async Task ProcessFrame(Guid id,string[] args,StreamWriter writer,CancellationTokenSource closed)
    {
        CancellationTokenSource request;
        lock(pending) request=pending[id];
        try
        {
            BridgeReply response;
            try
            {
                if (args[1]=="busy") response=Problem(503);
                else if (args[1]=="restore-login" && args[2]=="" && args[3]=="" && restoreLogin!=null)
                {
                    var shown = await Task.Run(restoreLogin, request.Token);
                    response = new BridgeReply(200,new JsonObject { ["shown"]=shown });
                }
                else response=await Execute(args[1],Encoding.UTF8.GetString(Convert.FromBase64String(args[2])),
                    Convert.FromBase64String(args[3]),request.Token);
            }
            catch (OperationCanceledException) when(request.IsCancellationRequested) { return; }
            catch { response=Problem(503); }
            var json=JsCompat.Stringify(response.Body);
            var text=$"{id:D} {response.Status} {Convert.ToBase64String(Encoding.UTF8.GetBytes(json))}";
            await outputGate.WaitAsync(closed.Token);
            try
            {
                await writer.WriteLineAsync(text.AsMemory(),closed.Token);
                await writer.FlushAsync(closed.Token);
            }
            finally { outputGate.Release(); }
        }
        catch { closed.Cancel(); }
        finally
        {
            lock(pending) pending.Remove(id);
            request.Dispose();
        }
    }
}
