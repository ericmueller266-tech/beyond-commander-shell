using Microsoft.Web.WebView2.Core;
using System.Reflection;
using System.Text;

namespace BeyondShell;

internal static partial class Core
{
    // Reload reuses the native WebView. Delay both first requests until the new
    // document is listening, then finish them in issue order with a receipt between.
    static async Task CheckWorkspaceReplies(CoreWebView2Environment env)
    {
        using var form = new MainForm(640,480,false) { ShowInTaskbar=false, StartPosition=FormStartPosition.Manual,
            Location=new Point(-16000,-16000) };
        _ = form.Handle;
        await form.Web.EnsureCoreWebView2Async(env).WaitAsync(TimeSpan.FromSeconds(15));
        var core=form.Web.CoreWebView2;
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        core.WebResourceRequested+=(_,req)=>{
            var body=Encoding.UTF8.GetBytes("<!doctype html><title>fixture</title>");
            req.Response=env.CreateWebResourceResponse(new MemoryStream(body),200,"OK","Content-Type: text/html");
        };
        await core.AddScriptToExecuteOnDocumentCreatedAsync(Bridge.Shim);
        const BindingFlags flags=BindingFlags.NonPublic | BindingFlags.Instance;
        typeof(MainForm).GetField("messageSource",flags).SetValue(form,core);
        core.WebMessageReceived+=typeof(MainForm).GetMethod("OnWebMessage",flags)
            .CreateDelegate<EventHandler<CoreWebView2WebMessageReceivedEventArgs>>(form);
        var calls=new List<TaskCompletionSource<string>>();
        Bridge.H("versionInfo",_=>{
            var pending=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            calls.Add(pending);
            return pending.Task;
        });
        var nav=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        core.NavigationCompleted+=(_,result)=>{
            if(result.IsSuccess)nav.TrySetResult();
            else nav.TrySetException(new Exception("workspace fixture navigation"));
        };
        var receipts=new Queue<string>();
        core.WebMessageReceived+=(_,msg)=>{
            var body=System.Text.Json.Nodes.JsonNode.Parse(msg.WebMessageAsJson);
            if(body?["receipt"]!=null)receipts.Enqueue((string)body["receipt"]);
        };
        async Task Until(Func<bool> ready)
        {
            long deadline=Environment.TickCount64+10000;
            while(!ready()){
                if(Environment.TickCount64>deadline)throw new TimeoutException("workspace receipt timeout");
                await Task.Delay(10);
            }
        }
        for (int i=1;i<=2;i++)
        {
            if(i==1) core.Navigate("https://beyond.ui/index.html");
            else { nav=new(TaskCreationOptions.RunContinuationsAsynchronously); core.Reload(); }
            await nav.Task.WaitAsync(TimeSpan.FromSeconds(15));
            await core.ExecuteScriptAsync("""
                window.answer='pending';
                chrome.webview.addEventListener('message',e=>{
                    if(e.data.r!==undefined)queueMicrotask(()=>chrome.webview.postMessage({c:'__perf',a:[0],receipt:answer}));
                });
                bt.versionInfo().then(value=>window.answer=value);
                """);
            await Until(()=>calls.Count==i);
        }
        calls[0].SetResult("old");
        await Until(()=>receipts.Count==1);
        string first=receipts.Dequeue();
        calls[1].SetResult("current");
        await Until(()=>receipts.Count==1);
        string second=receipts.Dequeue();
        Console.WriteLine($"::notice title=Window::Workspace oldAccepted={first=="old"} currentAccepted={second=="current"}");
        if(first!="pending" || second!="current")throw new Exception("workspace reply crossed reload");
        await core.ExecuteScriptAsync("""
            window.answer='pending';
            const observed=[];
            bt.versionInfo().then(v=>{observed[0]=v;window.answer=observed.join('/');});
            bt.versionInfo().then(v=>{observed[1]=v;window.answer=observed.join('/');});
            """);
        await Until(()=>calls.Count==4);
        calls[3].SetResult("last");
        await Until(()=>receipts.Count==1);
        if(receipts.Dequeue()!="/last")throw new Exception("workspace reversed second");
        calls[2].SetResult("first");
        await Until(()=>receipts.Count==1);
        if(receipts.Dequeue()!="first/last")throw new Exception("workspace reversed first");
        Console.WriteLine("PASS workspace replies across reload");
    }
}
