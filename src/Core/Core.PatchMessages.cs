using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// Keep connection checks and cancellation here. Never pass the page itself to the transport.
internal static partial class Core
{
    static readonly HashSet<string> DBG_ALLOWED = new() { "Input.dispatchKeyEvent", "Input.insertText" };

    static async Task handlePatchMessage(PatchPage page, int ctx, JsonNode m)
    {
        double id = J.N0(m, "id");
        string op = J.Str(J.Get(m, "op")) ?? "";
        var d = J.Get(m, "data");
        string key = envKeyFor(page.cdp);
        try
        {
            JsonNode v = null;
            switch (op)
            {
                case "composerFont":
                    v = ComposerFont.Value;
                    break;
                case "verifyDraft":
                case "checkDraft":
                    if (!DraftSessionReady(page,ctx,key))
                        throw new Exception("当前窗口发送保护未就绪");
                    var decision = op == "verifyDraft"
                        ? FinalDraftDecision(J.S(d,"text"), J.S(d,"language"), J.S(d,"stage"))
                        : DraftDecision(J.S(d,"text"), J.S(d,"language"));
                    if (op == "verifyDraft") {
                        string tag = J.S(d,"tag");
                        if (!Regex.IsMatch(tag ?? "", @"\A[0-9a-f-]{36}\z")) throw new Exception("无法定位输入框");
                        var lifetime = page.Lifetime;
                        string stage = J.S(d, "stage");
                        bool requireModel = J.IsTrue(J.Get(d,"requireModel")) || stage is "media" or "voice" || (stage != "write" && SdAlive(key,page));
                        bool commitProof = requireModel && J.IsTrue(J.Get(d,"commitProof")) && stage is "inspect" or "send" or "confirmed";
                        var failure = await SendEditorFailure(page,tag,J.S(d,"text"),requireModel,commitProof:commitProof);
                        // A legacy "match" only means the visible draft was readable.
                        if (commitProof && stage == "inspect" && decision == "match" && failure == null)
                            decision = "committed";
                        // A stale model can prevent deletion of the very draft
                        // that caused a mismatch. A second exact visible read
                        // can authorize disposal only, never a body or a send.
                        if (failure == "mismatch" && stage == "inspect" && decision == "match" &&
                            !requireModel && J.IsTrue(J.Get(d,"allowClear")) && !string.IsNullOrEmpty(J.S(d,"text")) &&
                            !lifetime.IsCancellationRequested && DraftSessionReady(page,ctx,key)) {
                            failure = await SendEditorFailure(page,tag,J.S(d,"text"),false,visibleOnly:true);
                            decision = "clear-only";
                        }
                        if (failure != null) log("ReadSendEditor",failure);
                        if (failure != null || lifetime.IsCancellationRequested || !DraftSessionReady(page,ctx,key))
                            decision = "block";
                    }
                    v = JsonValue.Create(decision);
                    break;
                case "imeState":
                    if (page.ctx == ctx && !page.green)
                        page.composingUntil = J.IsTrue(J.Get(d,"active")) ? Now + 15000 : 0;
                    return;
                case "sdTyping":
                    v=await SignalTyping(page,ctx,key,d);
                    break;
                case "googleTranslate":
                    if (!DraftSessionReady(page,ctx,key) || quitting || away() || appLock?.Locked == true ||
                        activeTab() is not Tab tab || tab.key != key || !tab.OwnsWindow ||
                        !WindowIntent.InFront(hostHwnd, tab.hwnd, W.GetForegroundWindow()))
                        throw new Exception("请在当前聊天窗口打开谷歌翻译");
                    v = JsonValue.Create(ToggleGoogleTranslate(mainWin));
                    break;
                case "replyRead":
                case "replyDue":
                    if(page.ctx==ctx&&!page.green&&tabs.FirstOrDefault(t=>t.key==key) is Tab reminder &&
                       Guid.TryParseExact(J.S(d,"token"),"D",out var token)){
                        var label=new string(J.S(d,"name").Where(c=>!char.IsControl(c)).Take(50).ToArray());
                        ReplyCard.Update(page,reminder,token.ToString(),label.Length>0?label:"当前会话",op=="replyRead");
                    }
                    break;
                case "hello":
                    if (ctx <= 0 || page.ctx != ctx || page.cdp.Closed || quitting) return;
                    page.chat = true; page.helloAt = Now; page.origin = J.Str(J.Get(d, "url")) ?? "";
                    if (!page.green && !string.IsNullOrEmpty(page.sid) && page.editorReader == null)
                        Js.Fire(PrepareEditorReader(page));
                    if (googleWindow != null) PaintGoogleButton(page);
                    return;
                case "sharedReplies":
                    if(page.ctx!=ctx||!page.chat||page.green||string.IsNullOrEmpty(key))throw new Exception("聊天窗口未就绪");
                    v=ExchangeReplies("patch:"+key+"\n"+page.origin,d);
                    break;
                case "workspaceProfile":
                    {
                        bool Current() => page.ctx == ctx && !page.cdp.Closed && envKeyFor(page.cdp) == key && !quitting;
                        if (!Current()) throw new Exception("页面已切换，请重新操作。");
                        var envStore = store(key);
                        var profile = envStore.GetOrCreateProfile();
                        if (!await envStore.ConfirmSaved() || !Current() ||
                            J.S(envStore.Get(false, [PatchStore.ProfileKey]), PatchStore.ProfileKey) != profile)
                            throw new Exception("无法确认分身标识，请重试。");
                        v = JsonValue.Create(profile);
                        break;
                    }
                case "storage.get":
                    {
                        var envStore = store(key);
                        var requestedKeys = J.Items(J.Get(d, "keys")).Select(x => J.Str(x)).ToArray();
                        var readAll = J.IsTrue(J.Get(d, "all"));
                        v = withSharedKeys(envStore.Get(readAll, requestedKeys), requestedKeys);
                        if (J.IsTrue(J.Get(d, "withCrmRevision")))
                        {
                            string version = readAll ? envStore.PackRevision : requestedKeys is [PatchStore.AliasKey]
                                ? envStore.AliasRevision : envStore.CrmRevision;
                            v = new JsonObject { ["crmRevision"] = version, ["snapshot"] = v };
                        }
                        break;
                    }
                case "storage.set":
                    {
                        // 指挥舱统一的 AI 密钥是读的时候叠加上去的：存的时候去掉，不往环境自己的设置里写一份
                        var items = J.Get(d, "items") as JsonObject ?? new JsonObject();
                        var envStore = store(key);
                        foreach (var (itemKey, incoming) in items.ToList())
                            if (itemKey.StartsWith(AiKeys.TranslateConfigPrefix, StringComparison.Ordinal))
                                items[itemKey] = AiKeys.Strip(incoming, J.Get(envStore.Get(false, new[] { itemKey }), itemKey))?.DeepClone();
                        if(page.ctx!=ctx||page.cdp.Closed)throw new Exception("页面已切换，请重新操作。");
                        var revision = J.Has(d, "crmRevision") ? J.S(d, "crmRevision") : null;
                        var remove = J.Get(d, "remove");
                        if (remove != null && remove is not JsonArray) throw new InvalidDataException("撤销请求格式无效");
                        broadcastStorage(key,envStore.Set(items, revision, (remove as JsonArray)?.Select(J.Str).ToArray()));
                        break;
                    }
                case "railLayoutAll":
                    {
                        // 侧栏布局「用到所有浏览器」：把顺序、大小、固定的按钮写进每个环境，打开着的网页马上换
                        var layout = J.Get(d, "layout") as JsonObject; var pins = J.Get(d, "pins") as JsonArray;
                        if (layout == null || pins == null || layout.ToJsonString().Length > 4000 || pins.Count > 40) throw new Exception("布局无效");
                        int envs = 0;
                        foreach (var env in PatchStore.EnvKeys())
                        {
                            var items = new JsonObject { ["bt:rail:layout:v1"] = layout.DeepClone(), ["bt:rail:pins:v1"] = pins.DeepClone() };
                            broadcastStorage(env, PatchStore.For(env).Set(items)); envs++;
                        }
                        v = new JsonObject { ["envs"] = envs };
                        break;
                    }
                case "storage.remove":
                    broadcastStorage(key, store(key).Remove(J.Items(J.Get(d, "keys")).Select(x => J.Str(x)).ToList()));
                    break;
                case "storage.clear":
                    broadcastStorage(key, store(key).Clear());
                    break;
                case "storage.keys":
                    v = new JsonArray(store(key).Keys().Select(k => (JsonNode)k).ToArray());
                    break;
                case "storage.bytes":
                    v = store(key).Bytes(J.Get(d, "keys") is JsonArray ks ? ks.Select(x => J.Str(x)).ToList() : null);
                    break;
                case "fetch":
                    try{v = await RunPatchFetch(page,ctx,d);}
                    catch(OperationCanceledException){throw new Exception("翻译请求超时，请稍后重试。");}
                    catch(HttpRequestException e){throw new Exception(PatchTransport.DescribeError(e.HttpRequestError));}
                    break;
                case "bubble":
                    {
                        // 翻译气泡历史（原来在扩展的 IndexedDB 里）：按环境另存一个文件
                        var bs = PatchStore.For(key + "#bubbles");
                        string origin = J.Str(J.Get(d, "origin")) ?? "", mode = J.Str(J.Get(d, "mode")) ?? "";
                        string bk = origin + "\n" + (J.Str(J.Get(d, "key")) ?? "");
                        if (mode == "read") v = J.Get(bs.Get(false, new[] { bk }), bk)?.DeepClone();
                        else if (mode == "save") { bs.Set(new JsonObject { [bk] = J.Str(J.Get(d, "value")) }); if (!bs.migrated) bs.MarkMigrated(); }
                        else if (mode == "clear") bs.Remove(bs.Keys().Where(k => k.StartsWith(origin + "\n", StringComparison.Ordinal)).ToList());
                        break;
                    }
                case "execMain":
                    {
                        string src = J.Str(J.Get(d, "src")) ?? "";
                        string args = J.Get(d, "args")?.ToJsonString() ?? "[]";
                        var r = await page.cdp.Send("Runtime.evaluate", new { expression = "(" + src + ").apply(null," + args + ")", awaitPromise = true, returnByValue = true }, 30000, page.sid);
                        if (J.Get(r, "exceptionDetails") != null) throw new Exception("页面脚本出错");
                        v = J.At(r, "result", "value")?.DeepClone();
                        break;
                    }
                case "dbg":
                    {
                        string method = J.Str(J.Get(d, "method")) ?? "";
                        if (!DBG_ALLOWED.Contains(method)) throw new Exception("不支持的操作");
                        v = (await page.cdp.Send(method, J.Get(d, "params")?.DeepClone() ?? new JsonObject(), 10000, page.sid))?.DeepClone() ?? new JsonObject();
                        break;
                    }
                case "openUrl":
                    {
                        string url = J.Str(J.Get(d, "url")) ?? "";
                        if (!Regex.IsMatch(url, "^(https?://|" + Regex.Escape(PAGE_HOST) + ")")) throw new Exception("地址无效");
                        await page.cdp.Send("Target.createTarget", new { url }, 8000);
                        break;
                    }
                case "dataInfo":
                    {
                        // 资料与备份页：这个窗口的补丁资料保存在哪（指挥舱按窗口加密保存）
                        var fi = new FileInfo(PatchStore.FileFor(key));
                        v = new JsonObject { ["dir"] = PatchStore.Dir, ["bytes"] = fi.Exists ? fi.Length : 0, ["modified"] = fi.Exists ? fi.LastWriteTime.ToString("yyyy-MM-dd HH:mm") : "" };
                        break;
                    }
                case "listenStart": case "listenStop": case "listenStatus": case "listenCancel": case "listenInstall":
                    // 聊天页翻译侧栏的「录音转写」（Core.W6_Listen.cs）
                    v = await listenOp(op);
                    break;
                case "openFolder":
                    {
                        // 资料与备份页的“打开文件夹”：只开已存在的本机文件夹，用资源管理器打开
                        string path = J.Str(J.Get(d, "path")) ?? "";
                        if (!Regex.IsMatch(path, @"^[A-Za-z]:\\") || path.Contains("..") || path.IndexOfAny(new[] { '"', '<', '>', '|', '*', '?' }) >= 0 || !Directory.Exists(path)) throw new Exception("这个文件夹不存在");
                        path = Path.GetFullPath(path);
                        string relative = Path.GetRelativePath(ROOT, path);
                        if (Path.IsPathRooted(relative) || relative == ".." || relative.StartsWith(@"..\", StringComparison.Ordinal))
                            throw new Exception("只能打开应用目录内的文件夹");
                        for (var dir = new DirectoryInfo(path); dir != null && !dir.FullName.Equals(ROOT, StringComparison.OrdinalIgnoreCase); dir = dir.Parent)
                            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) throw new Exception("不能打开链接目录");
                        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe") { ArgumentList = { path }, UseShellExecute = false })?.Dispose();
                        break;
                    }
                default: throw new Exception("unknown op " + op);
            }
            await patchReply(page, ctx, id, true, v);
        }
        catch (Exception e) { await patchReply(page, ctx, id, false, e.Message); }
    }

    static async Task<JsonNode> RunPatchFetch(PatchPage page,int ctx,JsonNode d)
    {
        bool queued = PatchTransport.TranslationRequest(J.Str(J.Get(d,"url")));
        if (page.ctx != ctx || page.cdp.Closed || quitting) throw new OperationCanceledException();
        using var budget = queued ? CancellationTokenSource.CreateLinkedTokenSource(page.Lifetime) : new CancellationTokenSource();
        budget.CancelAfter(TimeSpan.FromSeconds(125));
        var ct = budget.Token;
        return await PatchTransport.Fetch(d, ct, () => page.ctx == ctx && !page.cdp.Closed && !quitting);
    }
}
