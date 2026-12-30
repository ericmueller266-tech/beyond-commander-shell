using System.Text.Json.Nodes;

namespace BeyondShell;

internal static partial class Core
{
    // Only the function is retained by CDP. It takes a new random tag and reads
    // the live DOM and model on every invocation. There is no page-global name.
    const string InvokeEditorReader = "function(tag,mode){return this(tag,mode)}";

    static async Task PrepareEditorReader(PatchPage page)
    {
        var lifetime = page.Lifetime;
        try
        {
            var result = await page.cdp.Send("Runtime.evaluate",
                new { expression = "(" + ReadSendEditor + ")", returnByValue = false }, 1800, page.sid);
            var remote = J.Get(result,"result");
            string id = J.S(remote,"objectId");
            if (J.Get(result,"exceptionDetails") != null || J.S(remote,"type") != "function" || string.IsNullOrEmpty(id)) return;
            if (lifetime.IsCancellationRequested || page.editorReader != null || page.green || !page.chat)
                ReleaseEditorReader(page,id);
            else page.editorReader = id;
        }
        catch { /* Kernels without remote handles retain the direct read path. */ }
    }

    static void ReleaseEditorReader(PatchPage page, string id)
    {
        if (page.editorReader == id) page.editorReader = null;
        if (!page.cdp.Closed) Js.Fire(Release());
        async Task Release()
        {
            try { await page.cdp.Send("Runtime.releaseObject",new { objectId=id },1800,page.sid); }
            catch { /* Navigation or disconnect already destroyed the object. */ }
        }
    }

    static async Task<JsonNode> ReadCurrentEditor(PatchPage page, string tag, string mode)
    {
        // Signal reads Quill in its own renderer. Do not move it to the browser's
        // default world or try a different world when a final read fails.
        if (page.signalEditorContext <= 0 && page.editorReader is string id)
        {
            try
            {
                var response = await page.cdp.Send("Runtime.callFunctionOn",new {
                    objectId=id, functionDeclaration=InvokeEditorReader,
                    arguments=new[] { new {value=tag}, new {value=mode} }, returnByValue=true
                },1800,page.sid);
                if (J.Get(response,"exceptionDetails") != null) ReleaseEditorReader(page,id);
                return response;
            }
            catch
            {
                // This dispatch must fail closed. Only a later request may use
                // the direct path, with its own newly assigned tag.
                ReleaseEditorReader(page,id);
                throw;
            }
        }
        var request=new JsonObject {
            ["expression"]="("+ReadSendEditor+")('"+tag+"','"+mode+"')",
            ["returnByValue"]=true
        };
        if (page.signalEditorContext > 0) request["contextId"]=page.signalEditorContext;
        return await page.cdp.Send("Runtime.evaluate",request,1800,page.sid);
    }
}
