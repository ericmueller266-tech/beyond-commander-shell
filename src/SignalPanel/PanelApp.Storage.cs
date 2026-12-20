using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 把全部 Signal 数据搬到另一个磁盘（照 build-523 SignalPanel.ps1 的 Move-Storage 和 POST /api/storage）。
// 原来调 node.exe 跑 storage-migrate.mjs，现在直接在面板里做（PanelData.cs 的 StorageMigration）。
internal sealed partial class PanelApp
{
    // 搬数据前要先停掉的其他东西（网页录音等），由面板入口挂上
    public event Action BeforeStorageMove;

    public string StoragePointer => Path.Combine(Places.LocalAppData, "SignalWebPanel", "storage-location.json");

    // 用着数据目录的这些程序都不在了才搬（包括运行记录里没有的遗留进程）
    static readonly string[] DataUsers = { "Signal.exe", "node.exe", "whisper-cli.exe", "ffmpeg.exe", "powershell.exe", AccountRunner.SelfImage };

    public JsonObject MoveStorage(string target, bool cleanup) =>
        MoveStorageAsync(target, cleanup).GetAwaiter().GetResult();

    async Task<JsonObject> MoveStorageAsync(string target, bool cleanup)
    {
        await audioGate.WaitAsync().ConfigureAwait(false);
        try
        {
            return await MoveStorageCore(target, cleanup).ConfigureAwait(false);
        }
        finally { audioGate.Release(); }
    }

    async Task<JsonObject> MoveStorageCore(string target, bool cleanup)
    {
        BeforeStorageMove?.Invoke();
        if (string.IsNullOrEmpty(target) || !Regex.IsMatch(target, @"^[A-Za-z]:\\", RegexOptions.IgnoreCase) || Regex.IsMatch(target, "[\"\r\n]"))
            throw new PanelStoreException(@"请输入本机完整目录，例如 D:\SignalStorage", userFacing: true);
        target = Path.GetFullPath(target.Trim());
        if (Queue.Busy || Queue.Pending.Count > 0) throw new PanelStoreException("有账户正在启动，请先点击停止全部，再进行迁移", userFacing: true);
        CloseAudio();
        foreach (var a in Store.GetAccounts()) Runner.StopOne(S(a?["name"]));
        string transcription = Path.Combine(Store.Root, "transcription-data");
        int self = Environment.ProcessId;
        foreach (string image in DataUsers)
            foreach (var p in SignalProcessMatch.List(image))
            {
                if (p.Pid == self) continue;
                string cmd = p.CommandLine ?? "";
                if (cmd.Contains(Store.DataRoot, StringComparison.OrdinalIgnoreCase) || cmd.Contains(Store.Work, StringComparison.OrdinalIgnoreCase) || cmd.Contains(transcription, StringComparison.OrdinalIgnoreCase))
                    throw new PanelStoreException("仍有进程在使用原数据目录，请关闭对应账号后重试迁移");
            }
        string transcribeLock = Path.Combine(transcription, "worker.lock");
        if (File.Exists(transcribeLock))
        {
            JsonNode info;
            try { info = PanelPaths.ReadJson(transcribeLock); }
            catch { throw new PanelStoreException("转写任务状态不完整，请先取消转写或下载任务后再迁移；请保留数据并反馈"); }
            foreach (var id in new[] { info?["pid"], info?["childPid"] })
                if (PanelPaths.ProcessAlive(PanelPaths.Pid(id))) throw new PanelStoreException("还有本地转写或组件解压任务运行，请等待完成后再迁移");
        }
        var result = await StorageMigration.RunAsync(Store.Root, Store.DataRoot, target, StoragePointer, Places.Here, cleanup).ConfigureAwait(false);
        Store.MoveTo(S(result["root"]), S(result["dataRoot"]));
        Places.Root = Store.Root;
        StorageNotice = PsBool(result["cleaned"]) ? "迁移完成，旧目录已清理。请重新启动账户并刷新聊天网页。" : "迁移完成，新位置已启用；旧目录仍保留，尚未释放原磁盘空间。";
        if (result["warnings"] is JsonArray w && w.Count > 0) StorageNotice += " " + string.Join("；", w.Select(x => S(x)));
        foreach (var a in Store.GetAccounts().OfType<JsonObject>())
        {
            if (!Regex.IsMatch(S(a["name"]), "^Account[0-9]+$")) continue;
            try { SaveDesktopShortcut(a, Places.Desktop, updateExisting: true); }
            catch { StorageNotice += " 请重新为 " + S(a["name"]) + " 创建桌面快捷方式。"; }
        }
        Store.Log(StorageNotice);
        return result;
    }

    void RegisterStorageRoutes(PanelServer server)
    {
        server.Map("POST", "/api/storage", async (req, res) =>
        {
            var body = PanelSecurity.ReadBody(req) as JsonObject;
            if (body == null || !PsBool(body["target"])) throw new PanelStoreException("请选择新存储目录");
            StopTranscriptionCheck();
            TranscriptionCheck = null;
            await MoveStorageAsync(S(body["target"]), PsBool(body["cleanup"]));
            return PanelReply.Json(View());
        });
    }
}
