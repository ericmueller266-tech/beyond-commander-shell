using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 维护设置备份与恢复，导出诊断包。
internal sealed class BackupDone { public string dir; public int files; public bool skipped; }
internal sealed class BackupInfo { public string name, dir; public List<string> files; public double at; }
internal sealed class RestoreDone { public int restored; public string before; }

internal static class Maint
{
    static readonly uint[] CRC_T = MakeCrc();
    static uint[] MakeCrc() { var t = new uint[256]; for (uint n = 0; n < 256; n++) { uint c = n; for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xedb88320 ^ (c >> 1) : c >> 1; t[n] = c; } return t; }
    public static uint crc32(byte[] b) { uint c = 0xffffffff; foreach (var x in b) c = CRC_T[(c ^ x) & 0xff] ^ (c >> 8); return c ^ 0xffffffff; }

    public static byte[] writeZip(IEnumerable<(string name, byte[] data)> entries)
    {
        using var outp = new MemoryStream();
        using var central = new MemoryStream();
        using var lh = new BinaryWriter(outp, Encoding.UTF8, true);
        using var ch = new BinaryWriter(central, Encoding.UTF8, true);
        int count = 0;
        var now = DateTime.Now;
        ushort dt = (ushort)(((now.Hour << 11) | (now.Minute << 5) | (now.Second >> 1)) & 0xffff), dd = (ushort)((((now.Year - 1980) << 9) | (now.Month << 5) | now.Day) & 0xffff);
        foreach (var (nm, data) in entries)
        {
            byte[] name = Encoding.UTF8.GetBytes(nm);
            byte[] comp; using (var ms = new MemoryStream()) { using (var def = new DeflateStream(ms, CompressionLevel.Optimal, true)) def.Write(data); comp = ms.ToArray(); }
            uint crc = crc32(data); uint off = (uint)outp.Length;
            lh.Write(0x04034b50u); lh.Write((ushort)20); lh.Write((ushort)0x800); lh.Write((ushort)8); lh.Write(dt); lh.Write(dd);
            lh.Write(crc); lh.Write((uint)comp.Length); lh.Write((uint)data.Length); lh.Write((ushort)name.Length); lh.Write((ushort)0);
            lh.Write(name); lh.Write(comp); lh.Flush();
            ch.Write(0x02014b50u); ch.Write((ushort)20); ch.Write((ushort)20); ch.Write((ushort)0x800); ch.Write((ushort)8); ch.Write(dt); ch.Write(dd);
            ch.Write(crc); ch.Write((uint)comp.Length); ch.Write((uint)data.Length); ch.Write((ushort)name.Length); ch.Write((ushort)0); ch.Write((ushort)0);
            ch.Write((ushort)0); ch.Write((ushort)0); ch.Write(0u); ch.Write(off); ch.Write(name); ch.Flush();
            count++;
        }
        long cdOff = outp.Length; byte[] cd = central.ToArray(); outp.Write(cd);
        using var end = new BinaryWriter(outp, Encoding.UTF8, true);
        end.Write(0x06054b50u); end.Write((ushort)0); end.Write((ushort)0); end.Write((ushort)count); end.Write((ushort)count); end.Write((uint)cd.Length); end.Write((uint)cdOff); end.Write((ushort)0); end.Flush();
        return outp.ToArray();
    }

    static string stamp(DateTime? d0 = null) { var d = d0 ?? DateTime.Now; return d.ToString("yyyyMMdd-HHmmss"); }
    static string P(string root, string rel) => Path.Combine(root, rel.Replace('/', Path.DirectorySeparatorChar));

    public static string buildOf(string text) { var m = Regex.Match(text ?? "", @"log\('build', '([^']+)'\)"); return m.Success ? m.Groups[1].Value : ""; }

    static string InstalledBuild(string root)
    {
        try { return buildOf(File.ReadAllText(P(root, "resources/app/main.js"), Encoding.UTF8)); }
        catch (FileNotFoundException) { }
        catch (DirectoryNotFoundException) { }
        catch (IOException) { return ""; }
        catch (UnauthorizedAccessException) { return ""; }

        var assembly = typeof(Maint).Assembly;
        var info = assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        var version = info?.Split('+')[0];
        return Version.TryParse(version, out var parsed) ? parsed.ToString() : assembly.GetName().Version?.ToString() ?? "";
    }


    // ---------- 每天自动备份：设置（含分组、备注、图标）、锁屏设置、客户跟进；留 7 天
    static readonly string[] DAILY = { "config.json", "config.json.bak", "lock.json", "crm-hub.json", "shared-replies.dat" };
    static readonly object dailyLock = new();
    // R80：补丁数据（翻译设置、API Key、客户跟进……）按环境存在 patch-data\*.json，也一起备份 / 恢复
    static List<string> Daily(string dir, bool requireComplete = false)
    {
        var list = DAILY.Where(f => File.Exists(Path.Combine(dir, f))).ToList();
        try {
            string pd = Path.Combine(dir, "patch-data");
            list.AddRange(Directory.EnumerateFiles(pd, "*.json").Select(f => Path.Combine("patch-data", Path.GetFileName(f))).OrderBy(x => x, StringComparer.Ordinal));
        }
        catch (DirectoryNotFoundException) { }
        catch when (!requireComplete) { }
        return list;
    }
    // 旧版留下的明文备份（patch-data\*.json、crm-hub.json）就地改成加密的；已经加密的跳过。启动后在后台跑一次。
    public static int encryptLegacyBackups(string root)
    {
        lock (dailyLock) return EncryptLegacyBackupsCore(root);
    }
    static int EncryptLegacyBackupsCore(string root)
    {
        int n = 0;
        try
        {
            string bas = Path.Combine(root, "backups", "daily");
            if (!HasBackupRoot(bas)) return 0;
            foreach (var dir in Directory.EnumerateDirectories(bas))
            {
                if (!BackupName(Path.GetFileName(dir))) continue;
                var files = BackupFiles(dir, allowLegacy: true);
                if (files == null) continue;
                // 备份列表按文件夹的修改时间显示备份时间：改完文件后把文件夹时间还原
                DateTime dirAt = Directory.GetLastWriteTimeUtc(dir), pdAt = default;
                string pd = Path.Combine(dir, "patch-data");
                if (Directory.Exists(pd)) pdAt = Directory.GetLastWriteTimeUtc(pd);
                bool changed = false;
                foreach (var f in files)
                {
                    if (Path.GetDirectoryName(f) != pd && Path.GetFileName(f) is not ("crm-hub.json" or "crm-hub.json.bak")) continue;
                    try
                    {
                        var raw = File.ReadAllBytes(f);
                        if (DurableFile.IsBlank(raw) || SecureFile.IsProtected(raw)) continue;
                        // 就地迁移不能用替代字符掩盖错误编码。只接受可完整解码的旧版 UTF-8 JSON。
                        int skip = raw.AsSpan().StartsWith(Encoding.UTF8.Preamble) ? 3 : 0;
                        string text = strictUtf8.GetString(raw, skip, raw.Length - skip);
                        JsonNode.Parse(text);
                        var mtime = File.GetLastWriteTimeUtc(f);
                        DurableFile.Write(f, SecureFile.Protect(text));
                        changed = true;
                        try { File.SetLastWriteTimeUtc(f, mtime); } catch { }
                        n++;
                    }
                    catch { }
                }
                if (changed)
                    try { if (pdAt != default) Directory.SetLastWriteTimeUtc(pd, pdAt); Directory.SetLastWriteTimeUtc(dir, dirAt); } catch { }
            }
        }
        catch { }
        return n;
    }

    static bool BackupName(string name) =>
        Regex.IsMatch(name ?? "", @"^[0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6}(_[0-9]{4,})?)?\z") &&
        DateTime.TryParseExact(name[..Math.Min(name.Length,17)], name.Length == 10 ? "yyyy-MM-dd" : "yyyy-MM-dd_HHmmss",
            System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out _);

    static readonly UTF8Encoding strictUtf8 = new(false, true);

    static bool HasBackupRoot(string daily) =>
        Directory.Exists(daily) && (File.GetAttributes(daily) & FileAttributes.ReparsePoint) == 0 &&
        (File.GetAttributes(Path.GetDirectoryName(daily)) & FileAttributes.ReparsePoint) == 0;

    internal static IEnumerable<string> ConfigSnapshots(string daily)
    {
        if (!HasBackupRoot(daily)) yield break;
        foreach (var dir in Directory.EnumerateDirectories(daily).Where(d => BackupName(Path.GetFileName(d))).OrderByDescending(d => d, StringComparer.Ordinal))
        {
            string file = Path.Combine(dir, "config.json");
            if (BackupFiles(dir, allowLegacy: true)?.Contains(file) == true) yield return file;
        }
    }

    // 归档和链接不参与自动处理。旧版客户备份可迁移，但不能扩大轮转删除范围。
    static List<string> BackupFiles(string dir, bool allowLegacy = false)
    {
        try
        {
            var files = new List<string>();
            if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) return null;
            foreach (var item in new DirectoryInfo(dir).EnumerateFileSystemInfos())
            {
                if ((item.Attributes & FileAttributes.ReparsePoint) != 0) return null;
                if (item is FileInfo && (DAILY.Contains(item.Name) || (allowLegacy && item.Name == "crm-hub.json.bak"))) files.Add(item.FullName);
                else if (item is DirectoryInfo patch && item.Name == "patch-data")
                {
                    foreach (var child in patch.EnumerateFileSystemInfos())
                    {
                        if (child is not FileInfo || (child.Attributes & FileAttributes.ReparsePoint) != 0 ||
                            !child.Name.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) return null;
                        files.Add(child.FullName);
                    }
                }
                else return null;
            }
            return files.Count > 0 ? files : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return null; }
    }

    public static BackupDone dailyBackup(string root, bool manual = false, DateTime? now = null, int keep = 7, string preserveDay = null)
    {
        lock (dailyLock) return DailyBackupCore(root, manual, now, keep, preserveDay);
    }
    static BackupDone DailyBackupCore(string root, bool manual, DateTime? now, int keep, string preserveDay)
    {
        string bas = Path.Combine(root, "backups", "daily"); var d = now ?? DateTime.Now;
        string day = d.ToString("yyyy-MM-dd");
        string prefix = manual ? day + "_" + stamp(d)[9..] : day;
        // 轮转会删除过期副本，不能沿目录联接写入或清理另一份备份库。
        var parent = Directory.CreateDirectory(Path.GetDirectoryName(bas));
        if ((parent.Attributes & FileAttributes.ReparsePoint) != 0)
            throw new IOException("备份目录指向其他位置，未执行备份。");
        Directory.CreateDirectory(bas);
        if (!HasBackupRoot(bas))
            throw new IOException("每日备份目录指向其他位置，未执行备份。");
        string dir;
        for (int seq = 0; ; seq++)
        {
            dir = Path.Combine(bas, seq != 0 ? prefix + "_" + seq.ToString().PadLeft(4, '0') : prefix);
            if (!Directory.Exists(dir) && !File.Exists(dir)) break;
            if (!manual) return new BackupDone { dir = dir, skipped = true };
        }
        int count = 0;
        string stage = Path.Combine(bas, ".pending-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            foreach (var f in Daily(root, requireComplete: true))
            {
                string src = Path.Combine(root, f);
                DurableFile.Copy(src, Path.Combine(stage, f));
                count++;
            }
            if (count == 0) throw new IOException("尚无可备份的资料，请保存设置后重试。");
            DurableFile.RetryIo(() => Directory.Move(stage, dir));
        }
        catch
        {
            try { Directory.Delete(stage, true); } catch { }
            throw;
        }
        // 同日多份备份只占一天。系统时钟回拨时，不让未来日期挤掉刚生成的恢复副本。
        var days = Directory.EnumerateDirectories(bas).Where(p => BackupName(Path.GetFileName(p)))
            .GroupBy(p => Path.GetFileName(p)[..10]).OrderByDescending(g => g.Key, StringComparer.Ordinal);
        foreach (var group in days)
        {
            if (string.CompareOrdinal(group.Key, day) > 0) continue;
            foreach (var path in group)
            {
                var files = BackupFiles(path);
                if (files == null) continue;
                if (keep > 0) { keep--; break; }
                if (group.Key == preserveDay) break;
                try
                {
                    // 只删已核对的文件，避免递归删除检查后新增的内容。
                    foreach (var file in files) File.Delete(file);
                    var patch = Path.Combine(path, "patch-data");
                    if (Directory.Exists(patch)) Directory.Delete(patch);
                    Directory.Delete(path);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
            }
        }
        return new BackupDone { dir = dir, files = count };
    }

    public static List<BackupInfo> listBackups(string root)
    {
        string bas = Path.Combine(root, "backups", "daily"); List<string> list;
        try {
            if (!HasBackupRoot(bas)) return new();
            list = Directory.EnumerateDirectories(bas).Select(Path.GetFileName).Where(BackupName).OrderByDescending(x => x, StringComparer.Ordinal).ToList();
        }
        catch { list = new List<string>(); }
        return list.Select(name =>
        {
            string dir = Path.Combine(bas, name);
            var files = Daily(dir);
            double at = 0; try { at = new DateTimeOffset(Directory.GetLastWriteTimeUtc(dir)).ToUnixTimeMilliseconds(); } catch { }
            return new BackupInfo { name = name, dir = dir, files = files, at = at };
        }).ToList();
    }

    static string Category(string file) => file switch
    {
        "config.json" or "config.json.bak" => "工作台设置",
        "lock.json" => "锁屏设置",
        "crm-hub.json" => "客户跟进",
        "shared-replies.dat" => "常用回复与术语",
        _ => "窗口翻译资料"
    };

    static void ValidateContents(string dir, List<string> files)
    {
        foreach (var file in files)
        {
            string path = Path.Combine(dir, file);
            try
            {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException();
                if (file == "lock.json")
                {
                    if (!AppLock.ValidSnapshot(path)) throw new InvalidDataException();
                    continue;
                }
                var bytes = File.ReadAllBytes(path);
                bool encrypted = SecureFile.IsProtected(bytes);
                if (encrypted && file.StartsWith("config.", StringComparison.Ordinal)) throw new InvalidDataException();
                var text = encrypted ? SecureFile.Decode(bytes, out _) : strictUtf8.GetString(bytes).TrimStart('\uFEFF');
                if (JsonNode.Parse(text) is not JsonObject data) throw new InvalidDataException();
                if ((file is "config.json" or "config.json.bak") && !Config.Readable(data)) throw new InvalidDataException();
                if (file == "crm-hub.json")
                {
                    J.Materialize(data);
                    Core.ValidateCrmTable(data["contacts"]);
                }
                if (file == "shared-replies.dat") SharedReplies.ValidateSnapshot(data);
                if (Path.GetDirectoryName(file) == "patch-data")
                {
                    PatchStore.ValidateSnapshot(data, file);
                    // 备份将覆盖完整环境。不能只验证外层归属就放过其中损坏的客户表。
                    if (data["items"] is JsonObject items && items.TryGetPropertyValue(Core.CRM_DATA_KEY, out var table))
                        Core.ValidateCrmTable(table);
                }
            }
            catch (Exception ex)
            {
                throw new InvalidDataException($"「{Category(file)}」无法读取或格式异常，请选择另一份备份。", ex);
            }
        }
    }

    static List<string> CheckedFiles(string root, string name)
    {
        var daily = Path.Combine(root, "backups", "daily");
        if (!BackupName(name) || !HasBackupRoot(daily)) throw new InvalidDataException("没找到这份备份。");
        var dir = Path.Combine(daily, name);
        if (BackupFiles(dir, allowLegacy:true) == null) throw new InvalidDataException("备份目录为空、不可读或含有无法确认的文件。");
        var files = Daily(dir, requireComplete:true);
        if (files.Count == 0) throw new InvalidDataException("备份中没有可恢复的资料。");
        ValidateContents(dir, files);
        return files;
    }

    // Return only category counts. File names can contain workspace identifiers.
    internal record BackupGroup(string label, int count);
    internal record BackupCheck(bool ok, string error=null, int count=0, BackupGroup[] groups=null);
    internal static BackupCheck CheckBackup(string root, string name)
    {
        try
        {
            lock (dailyLock)
            {
                var files = CheckedFiles(root, name);
                return new(true, count:files.Count, groups:files.GroupBy(Category).Select(g => new BackupGroup(g.Key,g.Count())).ToArray());
            }
        }
        catch (InvalidDataException e) { return new(false, e.Message); }
        catch (Exception) { return new(false, "无法读取备份，请检查目录和访问权限。"); }
    }

    // 预览与退出之间备份可能发生变化。暂存后也核对一次，再允许替换本机资料。
    public static RestoreDone restoreBackup(string root, string name)
    {
        lock (dailyLock) return RestoreBackupCore(root, name);
    }
    sealed record RestoreJournal(string Backup, Dictionary<string,bool> Files, bool Complete);
    const string RestoreStage = ".restore-transaction";

    internal static void RecoverRestore(string root)
    {
        lock (dailyLock)
        {
            string stage = Path.Combine(root, RestoreStage);
            string journal = Path.Combine(stage, "journal.json");
            string raw = null;
            DurableFile.RetryIo(() =>
            {
                try { raw = File.ReadAllText(journal); }
                catch (Exception e) when (e is DirectoryNotFoundException or FileNotFoundException) { }
            });
            if (raw != null)
            {
                var tx = System.Text.Json.JsonSerializer.Deserialize<RestoreJournal>(raw);
                if (tx?.Files == null || !Regex.IsMatch(tx.Backup, @"^\d{4}-\d{2}-\d{2}_\d{6}(_\d{4,})?$"))
                    throw new IOException("恢复记录无效");
                string backup = Path.Combine(root, "backups", "daily", tx.Backup);
                if (!tx.Complete)
                {
                    // 先确认每个回退来源还在，避免已还原前半批后，才发现后半批文件丢失。
                    foreach (var (file, existed) in tx.Files)
                    {
                        if (!DAILY.Contains(file) && !(Path.GetDirectoryName(file) == "patch-data" &&
                            file.EndsWith(".json", StringComparison.OrdinalIgnoreCase) &&
                            Path.GetFileName(file).IndexOfAny(Path.GetInvalidFileNameChars()) < 0))
                            throw new IOException("恢复文件路径无效");
                        if (existed)
                        {
                            using var input = File.OpenRead(Path.Combine(backup, file));
                        }
                    }
                    foreach (var (file, existed) in tx.Files)
                    {
                        string live = Path.Combine(root, file);
                        if (existed) DurableFile.Copy(Path.Combine(backup, file), live);
                        else DurableFile.RetryIo(() =>
                        {
                            try { File.Delete(live); }
                            catch (Exception e) when (e is DirectoryNotFoundException or FileNotFoundException) { }
                        });
                    }
                    DurableFile.WriteText(journal, System.Text.Json.JsonSerializer.Serialize(tx with { Complete = true }));
                }
            }
            if (Directory.Exists(stage)) DurableFile.RetryIo(() => Directory.Delete(stage, true));
        }
    }

    static RestoreDone RestoreBackupCore(string root, string name)
    {
        RecoverRestore(root);
        var files = CheckedFiles(root, name);
        string dir = Path.Combine(root, "backups", "daily", name ?? "");
        var before = dailyBackup(root, manual: true, preserveDay: name[..10]);
        string stage = Path.Combine(root, RestoreStage);
        Directory.CreateDirectory(stage);
        string journal = Path.Combine(stage, "journal.json");
        var tx = new RestoreJournal(Path.GetFileName(before.dir),
            files.ToDictionary(f => f, f => File.Exists(Path.Combine(before.dir, f))), false);
        try
        {
            // 先完整复制到暂存目录并落盘，再逐个改名放回（改名之后断电也不会留下全 0 的文件）
            foreach (var f in files) DurableFile.Copy(Path.Combine(dir, f), Path.Combine(stage, f));
            ValidateContents(stage, files);
            DurableFile.WriteText(journal, System.Text.Json.JsonSerializer.Serialize(tx));
            foreach (var f in files)
            {
                string live = Path.Combine(root, f);
                Directory.CreateDirectory(Path.GetDirectoryName(live));
                DurableFile.RetryIo(() => File.Move(Path.Combine(stage, f), live, true));
            }
            DurableFile.WriteText(journal, System.Text.Json.JsonSerializer.Serialize(tx with { Complete = true }));
        }
        catch
        {
            try { RecoverRestore(root); }
            catch (Exception ex) { throw new IOException("恢复中断且部分文件未能撤销。恢复前的副本位于 " + before.dir, ex); }
            throw;
        }
        try { Directory.Delete(stage, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        return new RestoreDone { restored = files.Count, before = before.dir };
    }

    // ---------- 诊断包：日志、版本、各浏览器状态；不带密钥、PIN、聊天内容、客户资料
    static byte[] tail(string file, long bytes)
    {
        try
        {
            using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            long n = Math.Min(bytes, fs.Length); var b = new byte[n];
            fs.Seek(fs.Length - n, SeekOrigin.Begin);
            int read = 0; while (read < n) { int k = fs.Read(b, read, (int)(n - read)); if (k <= 0) break; read += k; }
            return b;
        }
        catch { return null; }
    }

    static readonly string[] TECH = { "gpu reset", "hy runtime", "resource", "ime lift", "translate health", "user mark", "ime typing on commander", "background saver", "restore", "focus owner", "ime focus back from frame", "switch", "input wake side effect", "input wake ok", "input wake no reply", "input wake stopped", "input shortcut", "ime focus/caret", "slow reveal", "slow native", "frame inset", "own bar top", "hy exit", "hy error", "reload failed page" };
    static readonly string[] EVENTS = { "main thread stall", "child process gone", "uncaught", "unhandled rejection", "input wake failed", "input wake gave up", "theme transition", "theme front slow", "ads startup", "shutdown", "refresh", "build", "UPDATE VERIFIED", "UPDATE NOT VERIFIED", "更新已验证", "更新未验证" };
    static readonly Regex TIMES = new(@"^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{3}Z)?)[ ]+(.*)$");

    // Never trust event arguments, including multiline errors and old log files.
    internal static string DiagnosticEvent(string rest)
    {
        if (Regex.IsMatch(rest, @"^hy (exit [0-9]{1,10}|start failed -?[0-9]{1,11}|runtime missing(?: [0-9]+)?|starting|port busy|health failed|health timeout|ready)\z"))
            return rest;
        return EVENTS.FirstOrDefault(name => rest == name || rest.StartsWith(name + " ", StringComparison.Ordinal) || rest.StartsWith(name + ".", StringComparison.Ordinal))
            ?? TECH.FirstOrDefault(name => rest == name || rest.StartsWith(name + " ", StringComparison.Ordinal));
    }

    static string diagnosticLog(byte[] buffer)
    {
        if (buffer == null) return null;
        var lines = Regex.Split(Encoding.UTF8.GetString(buffer), "\r?\n").Where(l => l != "").ToList();
        var safe = new List<string>();
        foreach (var line in lines)
        {
            var match = TIMES.Match(line);
            if (!match.Success) continue;
            if (DiagnosticEvent(match.Groups[2].Value) is string ev)
                safe.Add(match.Groups[1].Value + " " + ev);
        }
        return "采样行数 " + lines.Count + "，识别事件 " + safe.Count + "\n" + string.Join("\n", safe.Skip(Math.Max(0, safe.Count - 1500)));
    }

    static JsonObject scalar(JsonNode o, params string[] keys)
    {
        var r = new JsonObject();
        foreach (var k in keys) { var v = J.Get(o, k); if (J.IsTrue(v) || J.IsFalse(v) || (J.IsNum(v) && double.IsFinite(J.Num(v)))) r[k] = v.DeepClone(); }
        return r;
    }

    static JsonObject safeState(JsonNode state)
    {
        var versions = new JsonObject();
        foreach (var k in new[] { "electron", "chrome", "node", "os" })
        {
            var v = J.At(state, "versions", k);
            if (J.IsStr(v) && Regex.IsMatch(J.Str(v), @"^\d+(?:\.\d+){0,4}$")) versions[k] = J.Str(v);
        }
        foreach (var (k, v) in scalar(J.Get(state, "versions"), "dpi").ToList()) versions[k] = v?.DeepClone();
        var tabs = new JsonArray();
        foreach (var t in J.Items(J.Get(state, "tabs")))
        {
            string type = J.Str(J.Get(t, "type"));
            var o = new JsonObject { ["type"] = type is "chrome" or "ads" or "bit" or "adsui" or "capture" or "signal" ? type : "other" };
            foreach (var (k, v) in scalar(t, "parked", "deferred", "topH", "nativeBar", "conn", "themePages").ToList()) o[k] = v?.DeepClone();
            tabs.Add(o);
        }
        var r = new JsonObject { ["versions"] = versions };
        string theme = J.Str(J.Get(state, "theme"));
        if (theme is "light" or "dark") r["theme"] = theme;
        r["engines"] = scalar(J.Get(state, "engines"), "chrome", "ads", "bit", "signal", "adsInstalled", "bitInstalled");
        r["hy"] = scalar(J.Get(state, "hy"), "installed", "running", "busy", "starting", "needRuntime", "progress");
        r["crmSync"] = scalar(J.Get(state, "crmSync"), "contacts", "browsers", "rev");
        r["tabs"] = tabs;
        return r;
    }

    public static byte[] diagnosticZip(string root, JsonObject extra)
    {
        var entries = new List<(string, byte[])>();
        void add(string name, string data) { if (data != null) entries.Add((name, Encoding.UTF8.GetBytes(data))); }
        add("commander.log", diagnosticLog(tail(Path.Combine(root, "commander.log"), 3 * 1024 * 1024)));
        add("commander.1.log", diagnosticLog(tail(Path.Combine(root, "commander.1.log"), 1024 * 1024)));
        try
        {
            var c = JsonNode.Parse(File.ReadAllText(Path.Combine(root, "config.json"), Encoding.UTF8));
            var s = new JsonObject();
            string th = J.Str(J.Get(c, "theme")); if (th is "light" or "dark") s["theme"] = th;
            s["restoreOnStart"] = J.IsTrue(J.Get(c, "restoreOnStart")); s["adsServiceMode"] = J.IsTrue(J.Get(c, "adsServiceMode"));
            s["adsCount"] = J.Get(c, "adsWorkspaces") is JsonArray aw ? aw.Count : 0;
            s["bitCount"] = J.Get(c, "bitWorkspaces") is JsonArray bw ? bw.Count : 0;
            add("设置摘要.json", s.ToJsonString(J.Pretty));
        }
        catch { add("config-读取失败.txt", "无法读取设置。"); }
        add("Signal-update-report.txt", diagnosticLog(tail(Path.Combine(root, "Signal-web", "signal-update-report.txt"), 512 * 1024)));
        add("LocalHY-运行日志.txt", diagnosticLog(tail(Path.Combine(root, "LocalHY", "server.log"), 512 * 1024)));
        var versions = new JsonObject();
        foreach (var key in new[] { "bridge", "panel" })
        {
            var v = J.At(extra, "versions", key);
            if (J.IsNum(v) && J.Num(v) == Math.Floor(J.Num(v))) versions[key] = v.DeepClone();
        }
        static string Stamp(JsonNode value) => Regex.IsMatch(J.Str(value) ?? "", @"^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?\z") ? J.Str(value) : "";
        static string Version(string value) => Regex.IsMatch(value ?? "", @"^(?:[RrVv]|build-)?\d{1,12}(?:\.\d{1,8}){0,4}\z") ? value : "";
        try { versions["patch"] = Version(J.S(JsonNode.Parse(File.ReadAllText(P(root, "resources/app/patch/manifest.json"), Encoding.UTF8)), "version")); } catch { }
        versions["commander"] = Version(InstalledBuild(root));
        versions["shell"] = Version(J.Str(J.At(extra, "versions", "shell")));
        add("版本.json", versions.ToJsonString(J.Pretty));
        add("状态（已隐藏密钥）.json", safeState(J.Get(extra, "state")).ToJsonString(J.Pretty));
        // R58：体检记下的异常，只有类型 / 级别 / 时间 / 次数；R61：显卡驱动被重置的时间
        if (J.Get(extra, "gpuResets") is JsonArray gr)
        {
            var at = J.Get(extra, "gpuChecked");
            string head = J.Truthy(at) && J.IsNum(at) ? "查询时间：" + DateTimeOffset.FromUnixTimeMilliseconds((long)J.Num(at)).UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'") + "\n" : "还没查询\n";
            var list = gr.Select(J.Str).Where(x => x != null && Regex.IsMatch(x, @"^\d{4}-\d\d-\d\dT[\d:.]+Z?$")).ToList();
            add("显卡驱动重置.txt", head + (gr.Count > 0 ? string.Join("\n", list) : "最近 2 天没有"));
        }
        if (J.Get(extra, "health") is JsonArray health)
        {
            var arr = new JsonArray();
            foreach (var x in health)
            {
                string kind = J.Str(J.Get(x, "kind")), level = J.Str(J.Get(x, "level"));
                if (x == null || kind == null || level == null || !Regex.IsMatch(kind, "^[a-z-]{1,20}$") || !Regex.IsMatch(level, "^(info|warn|bad)$")) continue;
                arr.Add(new JsonObject { ["kind"] = kind, ["level"] = level, ["first"] = Stamp(J.Get(x, "first")), ["last"] = Stamp(J.Get(x, "last")), ["count"] = J.N0(x, "count") });
            }
            add("体检记录.json", arr.ToJsonString(J.Pretty));
        }
        add("说明.txt", "出海指挥舱诊断包 · " + DateTime.Now.ToString("yyyy/M/d HH:mm:ss") + "\r\n包含：近期日志事件摘要、版本号、设置摘要、各浏览器连接状态。\r\n不包含：聊天内容、客户跟进、浏览器里的账号和 Cookie。\r\n");
        return writeZip(entries);
    }
}
