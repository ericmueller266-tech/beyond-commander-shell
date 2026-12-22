using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// 维护工具——一键导入更新包（自动备份、校验、出错自动撤回、可以手动撤销）、导出诊断包、每天自动备份。
internal sealed class ZipItem { public string name; public int method; public uint crc; public long size; public bool dir; public Func<byte[]> data; }
internal sealed class UpdateFile { public string rel; public ZipItem entry; }
internal sealed class UpdatePlan { public string zipFile; public List<UpdateFile> files = new(); public List<string> skipped = new(); public string from = "", to = "", readme = ""; public bool signal; public string expectedFrom; public int count; }
internal sealed class UpdateDone { public bool ok; public string dir; public int replaced, added; public string from, to, readme; public bool signal; }
internal sealed class BackupDone { public string dir; public int files; public bool skipped; }
internal sealed class BackupInfo { public string name, dir; public List<string> files; public double at; }
internal sealed class RestoreDone { public int restored; public string before; }

internal static class Maint
{
    const int MaxZipEntries = 10000;
    const long MaxZipExpandedBytes = 512L * 1024 * 1024;
    const long MaxZipEntryBytes = 256L * 1024 * 1024;
    const double MaxZipExpansionRatio = 250.0;
    // ---------- zip 读写（只用到普通 zip：不加密、不分卷、不超过 4GB）
    static uint U32(byte[] b, long p) => BitConverter.ToUInt32(b, checked((int)p));
    static int U16(byte[] b, long p) => BitConverter.ToUInt16(b, checked((int)p));

    public static List<ZipItem> readZip(string file, Action<string> onComment = null)
    {
        using var archive = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (archive.Length < 22 || archive.Length > MaxZipExpandedBytes) throw new IOException("更新包大小超出支持范围");
        byte[] buf = new byte[checked((int)archive.Length)];
        archive.ReadExactly(buf);
        long e = buf.Length - 22;
        long limit = Math.Max(0, e - 65535);
        while (e >= limit && (U32(buf, e) != 0x06054b50 || e + 22 + U16(buf, e + 20) != buf.Length)) e--;
        if (e < limit) throw new Exception("这不是完整的 zip 文件");
        onComment?.Invoke(Encoding.UTF8.GetString(buf, (int)e + 22, buf.Length - (int)e - 22));
        int n = U16(buf, e + 10); if (n > MaxZipEntries) throw new Exception("zip 文件条目过多");
        long p = U32(buf, e + 16), expanded = 0; var output = new List<ZipItem>();
        for (int i = 0; i < n; i++)
        {
            if (p < 0 || p + 46 > buf.Length) throw new Exception("zip 文件已损坏");
            if (U32(buf, p) != 0x02014b50) throw new Exception("zip 文件已损坏");
            int flag = U16(buf, p + 8), method = U16(buf, p + 10); uint crc = U32(buf, p + 16), csize = U32(buf, p + 20), usize = U32(buf, p + 24);
            int nlen = U16(buf, p + 28), xlen = U16(buf, p + 30), clen = U16(buf, p + 32); long off = U32(buf, p + 42);
            if (p + 46 + nlen + xlen + clen > buf.Length) throw new Exception("zip 文件已损坏");
            string name = Encoding.UTF8.GetString(buf, (int)p + 46, nlen);
            if ((flag & 1) != 0) throw new Exception("不支持加密的 zip：" + name);
            if (csize == 0xffffffff || usize == 0xffffffff || usize > MaxZipEntryBytes || expanded > MaxZipExpandedBytes - usize) throw new Exception("zip 解压内容过大");
            if (csize > 0 && usize / (double)csize > MaxZipExpansionRatio) throw new Exception("zip 压缩比异常，已拒绝");
            expanded += usize;
            var entry = new ZipItem { name = name, method = method, crc = crc, size = usize, dir = name.EndsWith("/", StringComparison.Ordinal) };
            entry.data = () =>
            {
                if (off < 0 || off + 30 > buf.Length) throw new Exception("zip 文件已损坏");
                long start = off + 30 + U16(buf, off + 26) + U16(buf, off + 28);
                if (start < 0 || start + csize > buf.Length) throw new Exception("zip 文件已损坏（下载不完整？）：" + name);
                byte[] d;
                if (method == 0 && csize != usize) throw new IOException("更新包文件长度不一致");
                if (method == 0) d = buf.AsSpan((int)start, (int)csize).ToArray();
                else if (method == 8)
                {
                    try
                    {
                        using var src = new MemoryStream(buf, (int)start, (int)csize, false);
                        using var inf = new DeflateStream(src, CompressionMode.Decompress);
                        d = new byte[checked((int)usize)];
                        inf.ReadExactly(d);
                        if (inf.ReadByte() != -1) throw new InvalidDataException();
                    }
                    catch (Exception e) when (e is IOException or InvalidDataException) { throw new InvalidDataException("zip 文件已损坏（下载不完整？）：" + name, e); }
                }
                else throw new Exception("不支持的压缩方式：" + name);
                if (d.Length != usize || crc32(d) != crc) throw new Exception("zip 里的文件校验不对（下载不完整？）：" + name);
                return d;
            };
            output.Add(entry);
            p += 46 + nlen + xlen + clen;
        }
        return output;
    }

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

    static string UpdatePath(string root, string rel)
    {
        if (string.IsNullOrEmpty(rel) || rel.Length > 4096 || rel.Contains('\\'))
            throw new InvalidDataException("更新包路径无效。");
        string target = Path.GetFullPath(root);
        foreach (var name in rel.Split('/'))
        {
            if (name.Length == 0 || name.EndsWith('.') || name.EndsWith(' ') ||
                name.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                Regex.IsMatch(name, @"^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                throw new InvalidDataException("更新包包含 Windows 无法安全使用的文件名。");
            target = Path.Combine(target, name);
            try {
                if ((File.GetAttributes(target) & FileAttributes.ReparsePoint) != 0)
                    throw new InvalidDataException("更新路径包含重定向目录或文件。");
            }
            catch (FileNotFoundException) { }
            catch (DirectoryNotFoundException) { }
        }
        return target;
    }

    // ---------- 更新包
    // 你的资料（设置、锁屏 PIN、客户跟进中转、日志、各个分身的浏览器资料、腾讯混元模型、备份）更新包永远不碰
    public static readonly Regex[] KEEP = new[] { @"^config\.json", @"^lock\.json", @"^crm-hub\.json", @"^shared-replies\.dat", @"^ai-keys\.json", @"^ai-keys-signal\.json", @"^patch-data/", @"^license\.key", @"^commander(\.\d+)?\.log", @"^chrome_profiles/", @"^LocalHY/", @"^backups/", @"\.exe$", @"^Signal-web/signal-update-report\.txt$" }
        .Select(s => new Regex(s, RegexOptions.IgnoreCase)).ToArray();
    public static string buildOf(string text) { var m = Regex.Match(text ?? "", @"log\('build', '([^']+)'\)"); return m.Success ? m.Groups[1].Value : ""; }

    // 旧增量包绑定的是 Electron 构建标识。只有缺少旧入口时才采用宿主版本，
    // 不能把读取失败或损坏的入口当成一次有效的版本匹配。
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


    public static UpdatePlan planUpdate(string zipFile, string root)
    {
        (string from, string to)? header = null;
        var entries = readZip(zipFile, comment =>
        {
            if (comment.StartsWith("Beyond-Delta-v1 ", StringComparison.Ordinal))
            {
                var parts = Regex.Match(comment, "^Beyond-Delta-v1 ([a-z0-9-]+) ([a-z0-9-]+)$");
                if (!parts.Success) throw new Exception("增量包版本标记无效。");
                header = (parts.Groups[1].Value, parts.Groups[2].Value);
            }
        }).Where(e => !e.dir).ToList();
        string prefix = entries.Any(e => e.name.StartsWith("Beyond-workspace/", StringComparison.Ordinal)) ? "Beyond-workspace/" : "";
        if (prefix == "" && !entries.Any(e => e.name.StartsWith("resources/app/", StringComparison.Ordinal))) throw new Exception("这不是出海指挥舱的更新包（里面没有 Beyond-workspace 文件夹）");
        var plan = new UpdatePlan { zipFile = zipFile };
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var e in entries)
        {
            if (prefix != "" && !e.name.StartsWith(prefix, StringComparison.Ordinal)) continue;
            string rel = e.name[prefix.Length..];
            UpdatePath(root, rel);
            if (KEEP.Any(re => re.IsMatch(rel))) { plan.skipped.Add(rel); continue; }
            if (!names.Add(rel)) throw new InvalidDataException("更新包包含重复文件。");
            plan.files.Add(new UpdateFile { rel = rel, entry = e });
        }
        if (plan.files.Count == 0) throw new Exception("更新包是空的");
        var mainNew = plan.files.FirstOrDefault(f => f.rel == "resources/app/main.js");
        plan.from = InstalledBuild(root);
        plan.to = mainNew != null ? buildOf(Encoding.UTF8.GetString(mainNew.entry.data())) : "";
        var legacy = prefix == "" ? Regex.Match(Path.GetFileName(zipFile), @"^Beyond-R(\d+)\.(\d+)-to-R(\d+)\.(\d+)\.zip$", RegexOptions.IgnoreCase) : Match.Empty;
        (string from, string to)? expected = header;
        if (expected == null && legacy.Success) expected = ("commander-r" + legacy.Groups[1].Value + "-steady-fix" + legacy.Groups[2].Value, "commander-r" + legacy.Groups[3].Value + "-steady-fix" + legacy.Groups[4].Value);
        if (expected != null && (plan.from != expected.Value.from || plan.to != expected.Value.to)) throw new Exception("增量包版本不匹配。当前版本：" + (plan.from != "" ? plan.from : "未知") + "；此包需要：" + expected.Value.from + "。");
        plan.readme = plan.files.Select(f => f.rel).FirstOrDefault(r => Regex.IsMatch(r, @"^先看我.*\.txt$")) ?? "";
        plan.signal = plan.files.Any(f => Regex.IsMatch(f.rel, @"^Signal-web/(signalwebapp-main\.zip|SignalPanel\.ps1|update-and-check\.ps1)$"));
        plan.expectedFrom = expected?.from; plan.count = plan.files.Count;
        return plan;
    }

    // 先把会被覆盖的文件备份起来，再一个一个写（先写临时文件再改名），写完逐个核对；任何一步出错就整个撤回
    public static UpdateDone applyUpdate(UpdatePlan plan, string root, string failAt = null)
    {
        if (plan.expectedFrom != null && plan.expectedFrom != InstalledBuild(root))
            throw new Exception("预览后程序版本已改变，请重新选择更新包。");
        string name = "update-" + stamp();
        string dir = UpdatePath(root, "backups/" + name);
        for (int suffix = 1; Directory.Exists(dir); suffix++)
            dir = UpdatePath(root, "backups/" + name + "-" + suffix.ToString("D6"));
        string saved = Path.Combine(dir, "files");
        Directory.CreateDirectory(saved);
        var replaced = new List<string>(); var added = new List<string>();
        bool wroteManifest = false;
        try
        {
            foreach (var it in plan.files)
            {
                string dst = UpdatePath(root, it.rel);
                DurableFile.Write(UpdatePath(dir, "staged/" + it.rel), it.entry.data());
                if (File.Exists(dst)) { DurableFile.Copy(dst, UpdatePath(saved, it.rel)); replaced.Add(it.rel); }
                else if (Directory.Exists(dst)) throw new IOException("文件位置已被目录占用。");
                else added.Add(it.rel);
            }
            var manifest = new JsonObject { ["at"] = Js.IsoNow(), ["zip"] = Path.GetFileName(plan.zipFile), ["from"] = plan.from, ["to"] = plan.to, ["replaced"] = J.Node(replaced), ["added"] = J.Node(added), ["signal"] = plan.signal };
            DurableFile.WriteText(Path.Combine(dir, "manifest.json"), manifest.ToJsonString(J.Pretty));
            wroteManifest = true;
            foreach (var it in plan.files)
            {
                if (failAt == it.rel) throw new Exception("模拟写入失败");
                string dst = UpdatePath(root, it.rel), staged = UpdatePath(dir, "staged/" + it.rel);
                DurableFile.Copy(staged, dst);
                using var expected = File.OpenRead(staged);
                using var actual = File.OpenRead(dst);
                if (!SHA256.HashData(actual).AsSpan().SequenceEqual(SHA256.HashData(expected)))
                    throw new IOException("写进去的文件核对不上：" + it.rel);
            }
            return new UpdateDone { ok = true, dir = dir, replaced = replaced.Count, added = added.Count, from = plan.from, to = plan.to, signal = plan.signal, readme = plan.readme };
        }
        catch (Exception e)
        {
            if (!wroteManifest) throw new IOException("更新包准备失败，原文件保留。", e);
            try { rollback(dir, root); }
            catch (Exception e2) { throw new Exception("更新没装上：" + Friendly.Why(e) + "。自动撤回也没成功：" + Friendly.Why(e2) + "。更新前的文件备份在 " + dir + "，请联系客服帮忙恢复。"); }
            throw new Exception("更新没装上，已经自动恢复原样：" + Friendly.Why(e));
        }
        finally {
            try { Directory.Delete(wroteManifest ? Path.Combine(dir,"staged") : dir, true); } catch { }
        }
    }

    public static JsonNode rollback(string dir, string root)
    {
        var folder = Path.GetFileName(Path.TrimEndingDirectorySeparator(dir));
        if (!IsUpdateFolder(folder) || !Path.GetFullPath(dir).Equals(UpdatePath(root, "backups/"+folder), StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("没有找到有效的更新备份。");
        UpdatePath(dir, "manifest.json");
        var m = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "manifest.json"), Encoding.UTF8));
        foreach (var field in new[] {"replaced", "added"})
        {
            if (m?[field] is not JsonArray entries) throw new InvalidDataException("更新备份清单不完整。");
            foreach (var item in entries)
            {
                var rel = J.Str(item);
                UpdatePath(root, rel);
                if (KEEP.Any(re => re.IsMatch(rel))) throw new InvalidDataException("更新备份含有受保护的资料路径。");
                if (field == "replaced" && !File.Exists(UpdatePath(dir, "files/"+rel))) throw new IOException("用于撤销的备份文件不完整。");
            }
        }
        foreach (var r in J.Items(J.Get(m, "replaced")))
        {
            string rel = J.Str(r); if (string.IsNullOrEmpty(rel)) continue;
            string src = P(Path.Combine(dir, "files"), rel), dst = P(root, rel);
            Directory.CreateDirectory(Path.GetDirectoryName(dst));
            DurableFile.Copy(src, dst);
        }
        foreach (var a in J.Items(J.Get(m, "added")))
        {
            string rel = J.Str(a); if (string.IsNullOrEmpty(rel)) continue;
            try { File.Delete(P(root, rel)); } catch (DirectoryNotFoundException) { } catch (FileNotFoundException) { }
            // 更新时新建的空文件夹也收掉
            for (string d = Path.GetDirectoryName(rel.Replace('/', Path.DirectorySeparatorChar)); !string.IsNullOrEmpty(d) && d != "."; d = Path.GetDirectoryName(d))
            {
                try { Directory.Delete(Path.Combine(root, d), false); } catch { break; }
            }
        }
        File.WriteAllText(Path.Combine(dir, "rolled-back.txt"), Js.IsoNow());
        return m;
    }

    static bool IsUpdateFolder(string name) => Regex.IsMatch(name, @"^update-\d{8}-\d{6}(?:-\d{6})?$");
    static List<string> updateDirs(string root)
    {
        try { return Directory.EnumerateDirectories(Path.Combine(root, "backups")).Select(Path.GetFileName).Where(IsUpdateFolder).OrderBy(n => n, StringComparer.Ordinal).ToList(); }
        catch { return new List<string>(); }
    }

    public static JsonObject lastUpdate(string root)
    {
        var list = updateDirs(root); list.Reverse();
        foreach (var n in list)
        {
            string dir = Path.Combine(root, "backups", n);
            if (File.Exists(Path.Combine(dir, "rolled-back.txt")) || !File.Exists(Path.Combine(dir, "manifest.json"))) continue;
            try
            {
                var m = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "manifest.json"), Encoding.UTF8)) as JsonObject;
                if (m == null) continue;
                var r = m.DeepClone().AsObject();
                r["dir"] = dir;
                return r;
            }
            catch { }
        }
        return null;
    }

    // 更新备份只留最近 5 个（每个只有被换掉的那些文件，不大）
    public static void pruneUpdates(string root, int keep = 5)
    {
        var list = updateDirs(root);
        foreach (var n in list.Take(Math.Max(0, list.Count - keep))) { try { Directory.Delete(Path.Combine(root, "backups", n), true); } catch { } }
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
            if (!Directory.Exists(bas)) return 0;
            foreach (var dir in Directory.EnumerateDirectories(bas))
            {
                // 备份列表按文件夹的修改时间显示备份时间：改完文件后把文件夹时间还原
                DateTime dirAt = Directory.GetLastWriteTimeUtc(dir), pdAt = default;
                var files = new List<string>();
                foreach (var f in new[] { "crm-hub.json", "crm-hub.json.bak" }) files.Add(Path.Combine(dir, f));
                string pd = Path.Combine(dir, "patch-data");
                if (Directory.Exists(pd)) { pdAt = Directory.GetLastWriteTimeUtc(pd); files.AddRange(Directory.EnumerateFiles(pd, "*.json")); }
                foreach (var f in files)
                {
                    try
                    {
                        if (!File.Exists(f)) continue;
                        var raw = File.ReadAllBytes(f);
                        if (DurableFile.IsBlank(raw) || SecureFile.IsProtected(raw)) continue;   // 坏文件 / 已加密的不动
                        string text = SecureFile.Decode(raw, out _);
                        var mtime = File.GetLastWriteTimeUtc(f);
                        DurableFile.Write(f, SecureFile.Protect(text));
                        try { File.SetLastWriteTimeUtc(f, mtime); } catch { }
                        n++;
                    }
                    catch { }
                }
                try { if (pdAt != default) Directory.SetLastWriteTimeUtc(pd, pdAt); Directory.SetLastWriteTimeUtc(dir, dirAt); } catch { }
            }
        }
        catch { }
        return n;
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
        Directory.CreateDirectory(bas);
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
        // 保留最近 7 天（同一天手动备份的也算在那一天里）
        var names = Directory.EnumerateFileSystemEntries(bas).Select(Path.GetFileName).ToList();
        var days = names.Select(x => x.Length >= 10 ? x[..10] : x).Where(x => Regex.IsMatch(x, @"^\d{4}-\d{2}-\d{2}$")).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToList();
        foreach (var old in days.Take(Math.Max(0, days.Count - keep)))
            foreach (var x in names)
                if (old != preserveDay && x.StartsWith(old, StringComparison.Ordinal)) { try { string p = Path.Combine(bas, x); if (Directory.Exists(p)) Directory.Delete(p, true); else File.Delete(p); } catch { } }
        return new BackupDone { dir = dir, files = count };
    }

    public static List<BackupInfo> listBackups(string root)
    {
        string bas = Path.Combine(root, "backups", "daily"); List<string> list;
        try { list = Directory.EnumerateFileSystemEntries(bas).Select(Path.GetFileName).Where(x => Regex.IsMatch(x, @"^\d{4}-\d{2}-\d{2}")).OrderByDescending(x => x, StringComparer.Ordinal).ToList(); }
        catch { list = new List<string>(); }
        return list.Select(name =>
        {
            string dir = Path.Combine(bas, name);
            var files = Daily(dir);
            double at = 0; try { at = new DateTimeOffset(Directory.GetLastWriteTimeUtc(dir)).ToUnixTimeMilliseconds(); } catch { }
            return new BackupInfo { name = name, dir = dir, files = files, at = at };
        }).ToList();
    }

    // 从备份恢复：先把现在的再备份一份（恢复错了还能回来），再把备份里的文件放回去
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
                    foreach (var (file, existed) in tx.Files)
                    {
                        if (!DAILY.Contains(file) && !(Path.GetDirectoryName(file) == "patch-data" &&
                            file.EndsWith(".json", StringComparison.OrdinalIgnoreCase) &&
                            Path.GetFileName(file).IndexOfAny(Path.GetInvalidFileNameChars()) < 0))
                            throw new IOException("恢复文件路径无效");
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
        string dir = Path.Combine(root, "backups", "daily", name ?? "");
        if (!Regex.IsMatch(name ?? "", @"^\d{4}-\d{2}-\d{2}(_\d{6}(_\d{4,})?)?$") || !Directory.Exists(dir)) throw new Exception("没找到这个备份");
        var files = Daily(dir, requireComplete: true);
        if (files.Count == 0) throw new Exception("备份中没有可恢复的文件");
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
        var lu = lastUpdate(root);
        if (lu != null) versions["lastUpdate"] = new JsonObject { ["at"] = Stamp(lu["at"]), ["from"] = Version(J.Str(lu["from"])), ["to"] = Version(J.Str(lu["to"])) };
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
