using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization.Metadata;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// 原来面板要调 node.exe 跑的两个小程序搬成 C#，直接在面板进程里做，不再起 Node：
// - account-delete.mjs（删账号资料）
// - storage-migrate.mjs（把全部数据搬到另一个磁盘）
// 以及它们共用的“本地转写任务锁”（transcription-runtime.js 的 acquireTranscriptionLock）。
// 面板与网页桥共用转写锁。迁移后主文件和恢复副本都必须指向新目录，不能照搬旧版副本。
internal static class PanelPaths
{
    // 完整路径，去掉末尾的 \（盘符根目录 D:\ 保留）
    public static string Full(string p) { string f = Path.GetFullPath(p); return f.Length > 3 ? f.TrimEnd('\\') : f; }

    // path.relative(parent, child) 不出 parent（含相等）。Windows 上不分大小写。
    public static bool Inside(string parent, string child)
    {
        string p = Full(parent), c = Full(child);
        if (string.Equals(p, c, StringComparison.OrdinalIgnoreCase)) return true;
        return c.StartsWith(p.EndsWith('\\') ? p : p + "\\", StringComparison.OrdinalIgnoreCase);
    }

    public static bool Same(string a, string b) => string.Equals(Full(a), Full(b), StringComparison.OrdinalIgnoreCase);

    // Node 的 lstat().isSymbolicLink()：符号链接和目录联接都算
    public static bool IsLink(string p)
    {
        try
        {
            return (File.GetAttributes(p) & FileAttributes.ReparsePoint) != 0;
        }
        catch (FileNotFoundException) { return false; }
        catch (DirectoryNotFoundException) { return false; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new PanelStoreException("无法确认路径安全，已停止操作：" + p);
        }
    }

    public static readonly JsonSerializerOptions Indented = new() { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new DefaultJsonTypeInfoResolver() };
    public static readonly JsonSerializerOptions Compact = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new DefaultJsonTypeInfoResolver() };

    // 路径和账号字段一旦被替换字符改写，保存、副本和迁移都会继承错误。
    // 保留 StreamReader 对带 BOM 的旧文件的识别，UTF-8 有坏字节时禁止继续写入。
    static readonly Encoding StrictUtf8 = new UTF8Encoding(true, true);
    internal static string ReadRecordText(string file)
    {
        try { return File.ReadAllText(file, StrictUtf8).TrimStart('\uFEFF'); }
        catch (DecoderFallbackException)
        {
            throw new PanelStoreException(Path.GetFileName(file) + " 编码无效，原文件已保留，请检查备份后重试。", userFacing:true);
        }
    }
    public static JsonNode ReadJson(string file) => JsonNode.Parse(ReadRecordText(file));
    internal static JsonNode ReadLocator(byte[] bytes)
    {
        try { return JsonNode.Parse(StrictUtf8.GetString(bytes).TrimStart('\uFEFF')); }
        catch (DecoderFallbackException) { throw new PanelStoreException("存储位置配置编码无效，未执行迁移。", userFacing:true); }
    }

    // 先写临时文件（不能已存在），刷到磁盘，再改名替换
    public static void AtomicWrite(string file, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        string temp = file + "." + Guid.NewGuid() + ".tmp";
        try
        {
            using (var fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
            {
                // 和 JS 的 JSON.stringify(..., null, 2) 一样用 \n 换行（System.Text.Json 在 Windows 上默认 \r\n）
                byte[] bytes = new UTF8Encoding(false).GetBytes(text.Replace("\r\n", "\n"));
                fs.Write(bytes);
                fs.Flush(true);
            }
            File.Move(temp, file, true);
        }
        finally { try { File.Delete(temp); } catch { } }
    }

    public static bool ProcessAlive(long pid)
    {
        if (pid <= 0 || pid > int.MaxValue) return false;
        try { using var p = Process.GetProcessById((int)pid); return !p.HasExited; }
        catch (ArgumentException) { return false; }
        catch { return true; }   // 没权限查看：当成还活着（Node 的 EPERM）
    }

    public static long Pid(JsonNode n) => n is JsonValue v && v.TryGetValue(out double d) && d == Math.Floor(d) ? (long)d : 0;
}

// transcription-runtime.js 的 acquireTranscriptionLock：所有账号的网页端共用一把锁，转写/下载组件时不能删、不能搬数据
internal sealed class TranscriptionLock : IDisposable
{
    readonly string file;
    readonly string token = Guid.NewGuid().ToString();

    TranscriptionLock(string file) { this.file = file; }

    public static TranscriptionLock Acquire(string root)
    {
        Directory.CreateDirectory(root);
        string file = Path.Combine(root, "worker.lock");
        string gatePath = Path.Combine(root, "worker-gate.lock");
        FileStream gate;
        try { gate = new FileStream(gatePath, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose); }
        catch (IOException) { throw new PanelStoreException("本地任务锁正在更新，请稍后重试；若持续出现，请反馈，不要删除数据"); }
        var me = new TranscriptionLock(file);
        try
        {
            FileStream handle = null;
            for (int attempt = 0; attempt < 2 && handle == null; attempt++)
            {
                try { handle = new FileStream(file, FileMode.CreateNew, FileAccess.Write); }
                catch (IOException) when (File.Exists(file))
                {
                    JsonNode owner;
                    try { owner = PanelPaths.ReadJson(file); } catch { throw new PanelStoreException("转写任务正在启动，或上次任务意外中断。请稍后重试；持续出现时请反馈"); }
                    if (PanelPaths.ProcessAlive(PanelPaths.Pid(owner?["pid"])) || PanelPaths.ProcessAlive(PanelPaths.Pid(owner?["childPid"])))
                        throw new PanelStoreException("另一个账号正在下载组件或转写，请等待完成后再试");
                    // 先改名再删：同时抢锁的另一方不会误删刚建的新锁
                    string stale = file + ".stale-" + Guid.NewGuid();
                    try { File.Move(file, stale); File.Delete(stale); } catch { throw new PanelStoreException("转写状态正在变化，请重试"); }
                }
            }
            if (handle == null) throw new PanelStoreException("无法取得本地转写任务锁，请重试");
            using (handle)
            {
                byte[] body = Encoding.UTF8.GetBytes("{\"pid\":" + Environment.ProcessId + ",\"childPid\":null,\"token\":\"" + me.token + "\"}");
                handle.Write(body);
            }
        }
        finally { gate.Dispose(); }
        return me;
    }

    public void Dispose()
    {
        try { if ((string)PanelPaths.ReadJson(file)?["token"] == token) File.Delete(file); } catch { }
    }
}

// account-delete.mjs
internal static class AccountDataDelete
{
    static void NoLinks(string file, bool recursive = false)
    {
        if (PanelPaths.IsLink(file)) throw new PanelStoreException("目录包含链接，已拒绝删除：" + file);
        if (recursive && Directory.Exists(file))
            foreach (string n in Directory.EnumerateFileSystemEntries(file)) NoLinks(n, true);
    }

    static void Ancestors(string file)
    {
        for (string p = Path.GetFullPath(file); ; p = Path.GetDirectoryName(p))
        {
            NoLinks(p);
            if (Path.GetDirectoryName(p) == null) break;
        }
    }

    static bool IsInt(JsonNode n, out int value)
    {
        value = 0;
        return n is JsonValue v && v.TryGetValue(out double d) && d == Math.Floor(d) && d >= int.MinValue && d <= int.MaxValue && (value = (int)d) == d;
    }

    public static void Run(string root, string dataRoot, string name, string confirmName)
    {
        if (!Regex.IsMatch(name ?? "", "^Account[2-9][0-9]*$|^Account1[0-9]+$") || confirmName != name) throw new PanelStoreException("账号名称确认不匹配");
        root = Path.GetFullPath(root); dataRoot = Path.GetFullPath(dataRoot);
        string config = Path.Combine(root, "accounts.json"), work = Path.Combine(root, "signalwebapp-main");
        Ancestors(config); Ancestors(dataRoot);
        if (PanelPaths.ReadJson(config) is not JsonArray accounts) throw new PanelStoreException("账号配置无效");
        PanelStore.CheckAccountOwnership(accounts, root, dataRoot, deleting: true);
        var rows = accounts.Where(a => a is JsonObject o && o["name"] is JsonValue v && v.TryGetValue(out string s) && s == name).ToList();
        if (rows.Count != 1) throw new PanelStoreException("账号不存在或重复");
        var a = (JsonObject)rows[0];
        string dataDir = a["dataDir"] is JsonValue dv && dv.TryGetValue(out string ds) ? ds : throw new PanelStoreException("账号配置无效");
        if (PanelPaths.Inside(dataDir, root)) throw new PanelStoreException("账号目录包含共享程序，已拒绝删除");
        if (!PanelPaths.Same(dataDir, Path.Combine(dataRoot, name))) throw new PanelStoreException("账号数据目录异常，已拒绝删除");
        if (!IsInt(a["cdpPort"], out int cdp) || cdp < 1024 || cdp == 9222 || !IsInt(a["webPort"], out int web) || web < 1024 || web == 7700 || web == 7790) throw new PanelStoreException("账号端口异常");
        foreach (var b in accounts)
        {
            if (ReferenceEquals(b, a)) continue;
            if ((IsInt(b["cdpPort"], out int bc) && bc == cdp) || (IsInt(b["webPort"], out int bw) && bw == web))
                throw new PanelStoreException("账号目录或端口与其他账号共用，已拒绝删除");
        }
        string transcription = Path.Combine(root, "transcription-data");
        var targets = new[] { Path.Combine(root, "translation-vault", cdp.ToString()), Path.Combine(work, "contacts-v1", cdp.ToString()), Path.Combine(root, "lan-data", cdp.ToString()), dataDir, Path.Combine(work, "notes-v2", cdp.ToString()), Path.Combine(transcription, "results", cdp.ToString()) };
        string temporary = Path.Combine(transcription, "temporary");
        string ledger = Path.Combine(root, "deleted-accounts.json");
        foreach (string p in targets.Append(temporary).Append(ledger).Append(Path.Combine(transcription, "worker.lock")).Append(Path.Combine(transcription, "worker-gate.lock"))) Ancestors(p);
        foreach (string p in targets.Append(temporary)) NoLinks(p, true);
        using var ledgerLock = PanelStore.AcquireLedgerLock(root);
        JsonNode retiredNode = new JsonArray();
        if (File.Exists(ledger)) retiredNode = PanelPaths.ReadJson(ledger);
        if (retiredNode is not JsonArray retired) throw new PanelStoreException("已删除账号记录无效");
        using var lockHandle = TranscriptionLock.Acquire(transcription);
        // 先登记旧身份再删文件：以后新建的账号绝不会顶替旧网页标签页里的这个账号
        if (!retired.Any(r => r?["name"] is JsonValue rv && rv.TryGetValue(out string rn) && rn == name))
        {
            retired.Add(new JsonObject { ["name"] = name, ["cdpPort"] = cdp, ["webPort"] = web });
            PanelPaths.AtomicWrite(ledger, retired.ToJsonString(PanelPaths.Compact));
        }
        foreach (string p in targets.Append(temporary))
        {
            Ancestors(p); NoLinks(p, true);
            if (Directory.Exists(p)) Directory.Delete(p, true);
            else if (File.Exists(p)) File.Delete(p);
        }
    }
}

// storage-migrate.mjs：调用前必须先停掉所有账号。新位置复制、校验、写好新的位置记录之前，原数据一点不动。
internal static class StorageMigration
{
    sealed record Entry(string Relative, bool Directory, long Size, string Sha256);

    static void NoLinks(string p)
    {
        for (string q = Path.GetFullPath(p); ; q = Path.GetDirectoryName(q))
        {
            if (PanelPaths.IsLink(q)) throw new PanelStoreException("路径包含链接或目录联接，请选择普通本地目录：" + q);
            if (Path.GetDirectoryName(q) == null) break;
        }
    }

    static List<Entry> Inventory(string root)
    {
        var entries = new List<Entry>();
        void Walk(string dir)
        {
            foreach (string name in Directory.EnumerateFileSystemEntries(dir).Select(Path.GetFileName).OrderBy(n => n, StringComparer.Ordinal))
            {
                string file = Path.Combine(dir, name), relative = Path.GetRelativePath(root, file);
                if (PanelPaths.IsLink(file)) throw new PanelStoreException("数据目录含链接，未执行迁移：" + file);
                if (Directory.Exists(file)) { entries.Add(new Entry(relative, true, 0, null)); Walk(file); }
                else if (File.Exists(file))
                {
                    using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16);
                    entries.Add(new Entry(relative, false, fs.Length, Convert.ToHexString(SHA256.HashData(fs)).ToLowerInvariant()));
                }
                else throw new PanelStoreException("不支持的数据文件类型：" + file);
            }
        }
        Walk(root);
        return entries;
    }

    static void Copy(string from, string to)
    {
        if (Directory.Exists(to) || File.Exists(to)) throw new IOException("目标已存在：" + to);
        Directory.CreateDirectory(to);
        foreach (string entry in Directory.EnumerateFileSystemEntries(from))
        {
            string dest = Path.Combine(to, Path.GetFileName(entry));
            if (Directory.Exists(entry)) Copy(entry, dest);
            else
            {
                File.Copy(entry, dest, false);
                File.SetLastWriteTimeUtc(dest, File.GetLastWriteTimeUtc(entry));
                File.SetLastAccessTimeUtc(dest, File.GetLastAccessTimeUtc(entry));
            }
        }
    }

    public static JsonObject Run(string root, string dataRoot, string target, string pointer, string launcherDir, bool cleanup) =>
        RunAsync(root, dataRoot, target, pointer, launcherDir, cleanup).GetAwaiter().GetResult();

    public static async Task<JsonObject> RunAsync(string root, string dataRoot, string target, string pointer, string launcherDir, bool cleanup)
    {
        foreach (string p in new[] { root, dataRoot, target, pointer, launcherDir })
        {
            if (string.IsNullOrEmpty(p) || !Path.IsPathFullyQualified(p)) throw new PanelStoreException("必须填写完整的本地目录，例如 D:\\SignalStorage");
            if (!Regex.IsMatch(p, @"^[a-z]:\\", RegexOptions.IgnoreCase)) throw new PanelStoreException("仅支持本机盘符路径，不支持网络共享路径");
        }
        string sourceRoot = PanelPaths.Full(root), sourceData = PanelPaths.Full(dataRoot), destination = PanelPaths.Full(target);
        string locator = PanelPaths.Full(pointer), launcher = PanelPaths.Full(launcherDir);
        if (string.Equals(destination, Path.GetPathRoot(destination), StringComparison.OrdinalIgnoreCase)) throw new PanelStoreException("请选择磁盘内的独立目录，不要直接选择盘符根目录");
        bool Overlaps(string a, string b) => PanelPaths.Inside(a, b) || PanelPaths.Inside(b, a);
        if (Overlaps(sourceRoot, sourceData) || Overlaps(destination, sourceRoot) || Overlaps(destination, sourceData)) throw new PanelStoreException("新旧目录不能相同，也不能互相包含");
        if (new[] { sourceRoot, sourceData, destination }.Any(p => PanelPaths.Inside(p, launcher) || PanelPaths.Inside(p, locator))) throw new PanelStoreException("请将启动包放在数据目录之外，并为迁移选择单独的空目录");
        foreach (string p in new[] { sourceRoot, sourceData, destination, locator }) NoLinks(p);
        foreach (string p in new[] { sourceRoot, sourceData }) if (!Directory.Exists(p)) throw new PanelStoreException("找不到原数据目录：" + p);
        if (File.Exists(destination)) throw new PanelStoreException("目标目录必须为空，防止覆盖已有数据");
        if (Directory.Exists(destination) && Directory.EnumerateFileSystemEntries(destination).Any()) throw new PanelStoreException("目标目录必须为空，防止覆盖已有数据");
        JsonArray accounts = new();
        string accountsFile = Path.Combine(sourceRoot, "accounts.json");
        if (File.Exists(accountsFile))
        {
            if (PanelPaths.ReadJson(accountsFile) is not JsonArray list) throw new PanelStoreException("账户配置格式异常，未执行迁移");
            PanelStore.CheckAccountOwnership(list, sourceRoot, sourceData);
            accounts = list;
        }
        else if (File.Exists(accountsFile + ".last-good"))
            throw new PanelStoreException("账户主文件缺失，请先在账号面板恢复后再迁移");
        static bool Imported(JsonNode row) => row is JsonObject && row["imported"] is JsonValue value &&
            value.TryGetValue(out bool flag) && flag;
        foreach (var a in accounts)
        {
            string dir = a is JsonObject o && o["dataDir"] is JsonValue v && v.TryGetValue(out string s) ? s : null;
            // 导入账号的资料仍由原位置管理，特别是清理旧目录时，绝不能连同原资料一起删除。
            if (Imported(a))
            {
                if (dir == null || !Path.IsPathFullyQualified(dir) || !Regex.IsMatch(dir, @"^[A-Za-z]:\\") ||
                    Overlaps(sourceData, dir) || Overlaps(sourceRoot, dir) || Overlaps(destination, dir))
                    throw new PanelStoreException("导入账号路径无效或与迁移目录重叠，未执行迁移");
                NoLinks(dir);
                if (!PanelStore.IsSignalProfileDir(dir)) throw new PanelStoreException("找不到导入账号的原资料，未执行迁移");
                continue;
            }
            if (dir == null || !Path.IsPathFullyQualified(dir) || !PanelPaths.Inside(sourceData, dir) || PanelPaths.Same(dir, sourceData))
                throw new PanelStoreException("有账户使用了独立数据路径，未自动移动；请先核对该账户配置");
            if (!Directory.Exists(dir)) throw new PanelStoreException("账户数据目录不存在：" + dir);
        }
        byte[] pointerBefore = File.Exists(locator) ? File.ReadAllBytes(locator) : null;
        if (pointerBefore != null)
        {
            var current = PanelPaths.ReadLocator(pointerBefore);
            if (!PanelPaths.Same(PanelStore.Str(current?["root"]), sourceRoot) || !PanelPaths.Same(PanelStore.Str(current?["dataRoot"]), sourceData)) throw new PanelStoreException("存储配置已发生变化，请重新打开面板");
        }
        var rootSnap = Task.Run(() => Inventory(sourceRoot));
        var dataSnap = Task.Run(() => Inventory(sourceData));
        var snapshots = await Task.WhenAll(rootSnap, dataSnap).ConfigureAwait(false);
        long bytes = snapshots.SelectMany(s => s).Sum(e => e.Size);
        Directory.CreateDirectory(destination);
        long free = new DriveInfo(Path.GetPathRoot(destination)).AvailableFreeSpace;
        if (free < (long)Math.Ceiling(bytes * 1.05) + 64L * 1024 * 1024) throw new PanelStoreException("目标磁盘可用空间不足，请换一个磁盘");
        string lockPath = locator + ".migration-lock";
        Directory.CreateDirectory(Path.GetDirectoryName(locator));
        FileStream lockFile;
        try { lockFile = new FileStream(lockPath, FileMode.CreateNew, FileAccess.Write); }
        catch { throw new PanelStoreException("另一个迁移任务正在进行，或上次迁移被中断。请先核对数据，不要重复迁移"); }
        bool committed = false;
        string newRoot = Path.Combine(destination, "signalwebapp"), newData = Path.Combine(destination, "SignalData");
        try
        {
            // 拿到锁之后再查一遍：绝不和别的迁移的副本混在一起
            if (Directory.EnumerateFileSystemEntries(destination).Any()) throw new PanelStoreException("目标目录已不为空，迁移已停止");
            Copy(sourceRoot, newRoot);
            Copy(sourceData, newData);
            for (int i = 0; i < 2; i++)
            {
                string source = i == 0 ? sourceRoot : sourceData, copy = i == 0 ? newRoot : newData;
                if (!Inventory(source).SequenceEqual(snapshots[i]) || !Inventory(copy).SequenceEqual(snapshots[i]))
                    throw new PanelStoreException("复制校验未通过或原数据仍在变化，原位置继续保留");
            }
            var moved = new JsonArray();
            foreach (var a in accounts)
            {
                var copy = (JsonObject)a.DeepClone();
                if (!Imported(a)) copy["dataDir"] = Path.Combine(newData, Path.GetRelativePath(sourceData, PanelPaths.Full((string)a["dataDir"])));
                moved.Add(copy);
            }
            // 主文件和完好副本用同一份新路径的账号列表写，并读回核对。旧 JS 只改写主文件、原样搬走旧副本，
            // 旧副本里的路径还指向旧目录，面板会拒绝用它恢复；这里是有意和旧 JS 不同的地方
            string movedText = moved.ToJsonString(PanelPaths.Indented);
            string newConfig = Path.Combine(newRoot, "accounts.json");
            PanelPaths.AtomicWrite(newConfig + ".last-good", movedText);
            PanelPaths.AtomicWrite(newConfig, movedText);
            foreach (string written in new[] { newConfig, newConfig + ".last-good" })
                if (PanelPaths.ReadJson(written) is not JsonArray back || !JsonNode.DeepEquals(back, moved))
                    throw new PanelStoreException("新位置的账户配置写入校验未通过，原位置继续保留");
            PanelPaths.AtomicWrite(Path.Combine(newRoot, "runtime.json"), "[]");
            byte[] pointerNow = File.Exists(locator) ? File.ReadAllBytes(locator) : null;
            if (pointerBefore != null ? pointerNow == null || !pointerNow.AsSpan().SequenceEqual(pointerBefore) : pointerNow != null)
                throw new PanelStoreException("存储配置已被其他程序修改，原位置继续保留");
            JsonObject Receipt() => new()
            {
                ["version"] = 1, ["root"] = newRoot, ["dataRoot"] = newData,
                ["migratedAt"] = DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"),
                ["previousRoot"] = sourceRoot, ["previousDataRoot"] = sourceData,
            };
            var receipt = Receipt();
            var record = (JsonObject)receipt.DeepClone();
            record["verifiedBytes"] = bytes; record["cleanupRequested"] = cleanup;
            PanelPaths.AtomicWrite(Path.Combine(destination, "迁移记录.json"), record.ToJsonString(PanelPaths.Indented));
            PanelPaths.AtomicWrite(locator, receipt.ToJsonString(PanelPaths.Indented));
            committed = true;
            var warnings = new JsonArray();
            if (cleanup)
            {
                // 新位置已校验并启用后才删旧目录；删不干净只留下多余旧文件，不会回退
                foreach (string source in new[] { sourceRoot, sourceData })
                {
                    try { Directory.Delete(source, true); }
                    catch { warnings.Add("新位置已启用，但旧目录未完全清理：" + source); }
                }
            }
            var result = new JsonObject { ["ok"] = true };
            foreach (var kv in receipt) result[kv.Key] = kv.Value?.DeepClone();
            result["verifiedBytes"] = bytes;
            result["cleaned"] = cleanup && warnings.Count == 0;
            result["warnings"] = warnings;
            return result;
        }
        catch (Exception e) when (!committed)
        {
            var reason = (e as PanelStoreException)?.PublicMessage ?? "数据迁移失败";
            throw new PanelStoreException(reason + "。未切换存储位置，原数据未删除；目标中的副本请保留或另选空目录后重试");
        }
        finally
        {
            lockFile.Dispose();
            try { File.Delete(lockPath); } catch { }
        }
    }
}
