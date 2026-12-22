using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace BeyondShell;

// 录音转写：聊天页右边翻译侧栏的「录音」。录电脑放出来的声音（LoopbackRecorder，不碰网页），
// 录完交给本机的语音转写服务（信号账号面板 127.0.0.1:7790 → 网页语音服务，和 WhatsApp 语音转写同一套），
// 出来的文字交回聊天页，由聊天页翻成中文。同一时间只录一段；状态所有聊天页共用。
// 什么时候自动停：有过声音之后连续 5 秒没声音；按下后 60 秒都没声音（当作没录到）；录满 10 分钟。
internal static partial class Core
{
    const string LISTEN_ORIGIN = "chrome-extension://ckimpoegidoklmlkmkccfmbdmfigmgfm";
    static readonly string LISTEN_SCOPE = Convert.ToHexString(SHA256.HashData("beyond-commander-listen"u8)).ToLowerInvariant();
    static LoopbackRecorder listenRec;
    static string listenState = "idle", listenText = "", listenError = "", listenNote = "";
    static int listenRun;            // 每次开始录加一：旧的转写结果不会落到新的一次上
    static double listenSeconds;
    static CancellationTokenSource listenCts;
    static JsTimer listenWatch;

    static JsonObject listenStatus() => new()
    {
        ["state"] = listenState, ["run"] = listenRun,
        ["seconds"] = Math.Round(listenRec != null && listenState == "recording" ? listenRec.Seconds : listenSeconds, 1),
        ["elapsed"] = listenRec != null && listenState == "recording" ? listenRec.ElapsedMs / 1000 : 0,
        ["level"] = listenRec != null && listenState == "recording" ? Math.Round(listenRec.Level, 3) : 0,
        ["heard"] = listenRec?.HeardSound == true,
        ["text"] = listenText, ["error"] = listenError, ["note"] = listenNote,
    };

    static async Task<JsonNode> listenOp(string op)
    {
        switch (op)
        {
            case "listenStatus": return listenStatus();
            case "listenStart":
                if (listenState == "installing") return listenStatus();
                if (listenState is "recording" or "transcribing") throw new Exception(listenState == "recording" ? "正在录音，先停止当前这一段" : "上一段还在转写，请稍等或先取消");
                listenCts?.Cancel();
                listenRec?.Dispose();
                listenRun++; listenText = listenError = listenNote = ""; listenSeconds = 0;
                listenRec = new LoopbackRecorder();
                try { listenRec.Start(); }
                catch
                {
                    var failed = listenRec;
                    listenRec = null;
                    listenState = "error";
                    listenError = "录音启动失败，请重试";
                    try { failed.Dispose(); } catch (ThreadStateException) { }
                    throw;
                }
                listenState = "recording";
                log("listen start", listenRun);
                clearTimeout(listenWatch);
                listenWatch = setInterval(listenTick, 300);
                return listenStatus();
            case "listenStop":
                if (listenState == "recording") listenFinish("stopped");
                return listenStatus();
            case "listenCancel":
                clearTimeout(listenWatch);
                listenCts?.Cancel();
                listenRec?.Dispose(); listenRec = null;
                listenState = "idle"; listenText = listenError = listenNote = ""; listenRun++;
                return listenStatus();
            case "listenInstall":
                if (listenState is "recording" or "transcribing" or "installing") return listenStatus();
                listenState = "installing";
                listenError = listenText = "";
                listenNote = "正在连接本机语音服务…";
                Js.Fire(listenInstallRuntime(++listenRun));
                return listenStatus();
        }
        throw new Exception("unknown op " + op);
    }

    static bool listenInstalling(JsonNode status) =>
        J.Str(J.Get(status, "state")) == "installing" || J.IsTrue(J.Get(status, "installing"));

    internal static bool MissingSpeechDependency(string message) =>
        message.Contains("0xC0000135", StringComparison.OrdinalIgnoreCase) ||
        message.Contains("本地组件缺少运行库或位数不兼容", StringComparison.Ordinal);

    static async Task InstallSpeechDependency(int run)
    {
        // 旧版安装包自带过一份（Signal-web\bundled\prerequisites）；新版不再带，缺运行库时才从微软下载
        var exe = Path.Combine(ROOT, "Signal-web", "bundled", "prerequisites", "vc_redist.x64.exe");
        bool downloaded = false;
        if (!File.Exists(exe))
        {
            exe = Path.Combine(Path.GetTempPath(), "BeyondCommander", "vc_redist.x64.exe");
            listenNote = "正在从微软下载 VC++ x64 运行库…";
            try
            {
                await MsRuntime.Download(exe, (done, total) =>
                {
                    if (run == listenRun && total > 0) listenNote = "正在从微软下载 VC++ x64 运行库… " + done * 100 / total + "%";
                }, CancellationToken.None);
            }
            catch (Exception e) when (e is HttpRequestException or IOException or TaskCanceledException)
            {
                throw new Exception("没能从微软下载 VC++ x64 运行库，请检查网络后重试。（" + e.Message + "）");
            }
            downloaded = true;
        }
        try
        {
            // 核对签名前就拿住文件（只许读），核对完到运行结束文件都不能被换掉
            using var stream = File.Open(exe, FileMode.Open, FileAccess.Read, FileShare.Read);
            if (!MsRuntime.IsMicrosoftSigned(exe, out var why))
                throw new Exception("微软安装器签名核对没通过，未执行（" + why + "）。请检查电脑日期和系统证书后重试。");
            if (run != listenRun) return;
            listenNote = "请在微软 VC++ x64 安装窗口完成安装或修复。";
            using var process = Process.Start(new ProcessStartInfo(exe, "/install /norestart") { UseShellExecute = true });
            if (process == null) throw new Exception("未能打开微软安装器。");
            await process.WaitForExitAsync();
            switch (process.ExitCode)
            {
                case 0: case 1638: return;
                case 3010: throw new Exception("微软运行库已安装，请重启电脑后再录制。");
                case 1602: throw new Exception("已取消微软运行库安装。");
                default: throw new Exception("微软运行库安装未完成，退出码 " + process.ExitCode);
            }
        }
        finally { if (downloaded) try { File.Delete(exe); } catch { } }
    }

    static async Task listenInstallRuntime(int run)
    {
        try
        {
            await listenEnsurePanel();
            if (run != listenRun) return;
            bool repaired = false;
            async Task<JsonNode> Check(string op)
            {
                try
                {
                    var reply = await listenCall(new JsonObject { ["op"] = op }, 20000);
                    if (!listenInstalling(reply) && !J.IsTrue(J.Get(reply, "ready")) &&
                        MissingSpeechDependency(J.Str(J.Get(reply, "error")) ?? ""))
                        throw new Exception(J.Str(J.Get(reply, "error")));
                    return reply;
                }
                catch (Exception e) when (MissingSpeechDependency(e.Message) && run == listenRun)
                {
                    if (repaired) throw new Exception("修复后组件仍无法启动，请检查 x64 依赖和安全软件隔离记录。");
                    repaired = true;
                    await InstallSpeechDependency(run);
                    if (run != listenRun) return null;
                    listenNote = "正在重新检测语音组件…";
                    return await Check("install");
                }
            }
            var status = await Check("status");
            if (run != listenRun) return;
            if (!listenInstalling(status) && !J.IsTrue(J.Get(status, "ready")))
                status = await Check("install");
            var deadline = DateTime.UtcNow.AddMinutes(30);
            while (run == listenRun)
            {
                if (J.IsTrue(J.Get(status, "ready")))
                {
                    listenState = "idle";
                    listenNote = "语音运行库已就绪，请重新开始录制并播放语音。";
                    return;
                }
                if (!listenInstalling(status))
                    throw new Exception(J.Str(J.Get(status, "error")) is string reason && reason != "" ? reason : "未检测到完整组件，请重试");
                if (DateTime.UtcNow >= deadline) throw new Exception("等待超时，请重试以检查安装状态");
                var stage = J.Str(J.Get(status, "stage"));
                listenNote = "正在安装语音运行库 · " + (string.IsNullOrEmpty(stage) ? "请稍候" : stage);
                if (int.TryParse(status?["percent"]?.ToString(), out int percent))
                    listenNote += " " + Math.Clamp(percent, 0, 100) + "%";
                await Task.Delay(1500);
                if (run != listenRun) return;
                status = await Check("status");
            }
        }
        catch (Exception ex)
        {
            if (run != listenRun) return;
            listenState = "error";
            listenError = "语音组件未就绪。" + ex.Message;
            listenNote = "";
        }
    }

    static void listenTick()
    {
        var rec = listenRec;
        if (listenState != "recording" || rec == null) { clearTimeout(listenWatch); return; }
        if (!rec.Running) listenFinish(rec.Interrupted ? "interrupted" : rec.Error != "" ? "error" : "max");
        else if (rec.HeardSound && rec.MsSinceSound > 5000) listenFinish("quiet");
        else if (!rec.HeardSound && rec.ElapsedMs > 60000) listenFinish("nothing");
        else if (rec.Seconds >= LoopbackRecorder.MaxSeconds) listenFinish("max");
    }

    static void listenFinish(string why)
    {
        clearTimeout(listenWatch);
        var rec = listenRec; if (rec == null) return;
        listenRec = null;
        byte[] wav;
        try
        {
            rec.Stop();
            listenSeconds = rec.Seconds;
            log("listen stop", why, Math.Round(listenSeconds, 1), "s heard", rec.HeardSound, rec.Error);
            if (!rec.HeardSound || listenSeconds < 0.5)
            {
                listenState = "error";
                listenError = rec.Error != "" && !rec.Interrupted ? rec.Error
                    : "没录到声音：先点「开始录制」，再在聊天里播放语音；电脑静音或音量为 0 时录不到。";
                return;
            }
            var notes = new List<string>();
            if (rec.Interrupted) notes.Add(rec.Error + "，已转写录到的部分");
            if (rec.StartedMidSound) notes.Add("按下录制时已经在放声音，开头可能没录全");
            if (why == "max") notes.Add("录满 10 分钟，已自动停止");
            listenNote = string.Join("；", notes);
            wav = rec.Wav();
        }
        catch (Exception e)
        {
            listenState = "error";
            listenError = "录音处理失败，请重试";
            log("listen finish", e.GetType().Name);
            return;
        }
        finally { rec.Dispose(); }
        listenState = "transcribing";
        int run = listenRun;
        var cts = listenCts = new CancellationTokenSource();
        Js.Fire(Run());
        async Task Run()
        {
            try
            {
                string text = await listenTranscribe(wav, cts.Token);
                if (run != listenRun) return;
                text = (text ?? "").Trim();
                if (text == "") { listenState = "error"; listenError = "没听出说话的内容（可能只有音乐或杂音）。"; return; }
                listenText = text; listenState = "done";
                log("listen done", text.Length, "chars");
            }
            catch (OperationCanceledException) { if (run == listenRun) { listenState = "idle"; } }
            catch (Exception e) { if (run == listenRun) { listenState = "error"; listenError = e.Message; log("listen failed", e.Message); } }
            finally { if (listenCts == cts) listenCts = null; cts.Dispose(); }
        }
    }

    // 本机语音服务依赖 Signal 账号面板。启动探测按次数限制，各录音请求可以独立取消等待。
    static async Task listenEnsurePanel(CancellationToken ct = default)
    {
        if (await EnsurePanelReady(50,ct)) return;
        throw new Exception("本机语音服务没有启动：打开一次信号的账号面板后再试。");
    }

    static async Task<JsonNode> listenCall(JsonObject body, int timeoutMs, CancellationToken ct = default)
    {
        var headers = new Dictionary<string, string> { ["Origin"] = LISTEN_ORIGIN, ["X-Beyond-Audio"] = "1", ["Content-Type"] = "application/json" };
        HttpRes res;
        try { res = await fetch("http://127.0.0.1:7790/api/bt-web-audio", "POST", timeoutMs, headers, body.ContainsKey("audio") ? await Task.Run(() => body.ToJsonString(), ct) : body.ToJsonString(), ct: ct); }
        catch (Exception e) when (e is HttpRequestException || IsConnRefused(e)) { throw new Exception("本机语音服务连不上：打开一次信号的账号面板后再试。"); }
        JsonNode reply = null;
        try { reply = J.Parse(res.body); } catch { }
        if (!res.ok) throw new Exception(J.Str(J.Get(reply, "error")) is string err && err != "" ? err : "本机语音服务返回 " + res.status);
        return reply;
    }

    static async Task<string> listenTranscribe(byte[] wav, CancellationToken ct)
    {
        await listenEnsurePanel(ct);
        var status = await listenCall(new JsonObject { ["op"] = "status" }, 15000, ct);
        if (!J.IsTrue(J.Get(status, "ready")))
        {
            if (listenInstalling(status)) throw new Exception("语音运行库正在安装，点击下方按钮查看进度。");
            var reason = J.Str(J.Get(status, "error"));
            if (MissingSpeechDependency(reason ?? "")) throw new Exception("语音运行库缺少依赖，请点击下方按钮检查并修复。");
            if (!string.IsNullOrWhiteSpace(reason)) throw new Exception("语音组件未就绪。" + reason);
            throw new Exception("还没装语音运行库，请点击下方按钮安装。无需麦克风或麦克风驱动。");
        }
        string id = "rec" + Guid.NewGuid().ToString("N");
        var body = new JsonObject { ["op"] = "start", ["scope"] = LISTEN_SCOPE, ["messageId"] = id, ["audio"] = await Task.Run(() => Convert.ToBase64String(wav), ct), ["contentType"] = "audio/wav" };
        ct.ThrowIfCancellationRequested();
        try
        {
            var state = await listenCall(body, 120000, ct);
            body.Remove("audio");
            var deadline = DateTime.UtcNow.AddMinutes(15);
            while (true)
            {
                string s = J.Str(J.Get(state, "state")) ?? "";
                if (s == "done") return J.Str(J.Get(state, "text")) ?? "";
                if (s == "error") throw new Exception("转写失败：" + (J.Str(J.Get(state, "error")) is string e && e != "" ? e : "请重试"));
                if (s is not ("working" or "queued" or "pending" or "starting")) throw new Exception("转写没有开始（" + s + "），请重试");
                if (DateTime.UtcNow > deadline) throw new Exception("转写太久没完成，请重试");
                await Task.Delay(1000, ct);
                state = await listenCall(new JsonObject { ["op"] = "read", ["scope"] = LISTEN_SCOPE, ["messageId"] = id }, 15000, ct);
            }
        }
        finally
        {
            // 结果拿到了（或放弃了）：让语音服务把这段声音和结果丢掉
            try { await listenCall(new JsonObject { ["op"] = "cancel", ["scope"] = LISTEN_SCOPE, ["messageId"] = id }, 5000); } catch { }
        }
    }
}
