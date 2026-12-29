using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell.SignalPanel;

// Signal 账号面板的存储层：SignalPanel.ps1 第 35~247 行搬成 C#（存储位置、accounts.json / runtime.json 读写、
// 坏文件恢复、原子写入、文件锁、代理地址、命令行参数转义）。
// 和 PowerShell 版读写同一批文件、同一种格式、同一把锁：迁移期间两个版本可以交替运行，互不弄坏对方的数据。
internal sealed class PanelStoreException : Exception
{
    public string PublicMessage { get; }
    public PanelStoreException(string message, bool userFacing = false) : base(message)
    {
        if (userFacing) PublicMessage = message;
    }
}

internal sealed class PanelStore
{
    // 迁移存储位置后会整体换成新目录（MoveTo），所以不是 readonly；面板、启动器共用同一个对象
    public string Root { get; private set; }
    public string DataRoot { get; private set; }
    public string Work { get; private set; }
    public string ConfigPath { get; private set; }
    public string RuntimePath { get; private set; }
    public string SettingsPath { get; private set; }
    public string LogPath { get; private set; }
    int accountsVersion;
    internal int AccountsVersion => Volatile.Read(ref accountsVersion);

    // 同一个坏文件只备份、只记日志一次（面板每隔几秒就会读一次账号列表）：键是 路径|长度|修改时间
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> brokenSeen = new(StringComparer.OrdinalIgnoreCase);

    public PanelStore(string root, string dataRoot) => MoveTo(root, dataRoot);

    public void MoveTo(string root, string dataRoot)
    {
        Root = root;
        DataRoot = dataRoot;
        Work = Path.Combine(root, "signalwebapp-main");
        ConfigPath = Path.Combine(root, "accounts.json");
        RuntimePath = Path.Combine(root, "runtime.json");
        SettingsPath = Path.Combine(root, "panel-settings.json");
        LogPath = Path.Combine(root, "panel.log");
        Interlocked.Increment(ref accountsVersion);
    }

    // 照 SignalPanel.ps1 第 35~59 行：默认 %USERPROFILE%\signalwebapp 和 %USERPROFILE%\SignalData；
    // 迁移过存储位置时读 %LOCALAPPDATA%\SignalWebPanel\storage-location.json。配置不对时不回退到旧目录（会读到旧数据）。
    public static PanelStore Open(string localAppData, string userProfile)
    {
        string pointer = Path.Combine(localAppData, "SignalWebPanel", "storage-location.json");
        string root = Path.Combine(userProfile, "signalwebapp"), dataRoot = Path.Combine(userProfile, "SignalData");
        if (File.Exists(pointer + ".migration-lock")) throw new PanelStoreException("数据迁移尚未结束或上次迁移被中断。请勿启动账号，先检查迁移结果。");
        if (File.Exists(pointer))
        {
            JsonNode location;
            try { location = PanelPaths.ReadJson(pointer); }
            catch (JsonException) { throw new PanelStoreException("存储位置配置无效，未回退到旧目录。"); }
            if (Num(location?["version"]) != 1 || Str(location?["root"]) == "" || Str(location?["dataRoot"]) == "")
                throw new PanelStoreException("存储位置配置无效，未回退到旧目录。");
            foreach (string dir in new[] { Str(location["root"]), Str(location["dataRoot"]) })
                if (!Regex.IsMatch(dir, @"^[A-Za-z]:\\") || !Directory.Exists(dir))
                    throw new PanelStoreException("数据磁盘或目录不可用：" + dir + "。请接好磁盘后再启动。");
            root = Str(location["root"]);
            dataRoot = Str(location["dataRoot"]);
        }
        Directory.CreateDirectory(root);
        Directory.CreateDirectory(dataRoot);
        return new PanelStore(root, dataRoot);
    }

    public void Log(string message)
    {
        try { File.AppendAllText(LogPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + DiagnosticPrivacy.Panel(message ?? "") + Environment.NewLine, new UTF8Encoding(false)); }
        catch (Exception e) { System.Diagnostics.Trace.TraceWarning("Panel log: {0}", e.GetType().Name); }
    }

    // ---- 读 JSON 列表 ----

    // 读 JSON 列表（accounts.json / runtime.json）。文件坏了不能只报“无效的 JSON 基元”：
    // 说清楚是哪个文件；runtime.json 只是运行记录，直接重建；accounts.json 用上次保存的完好副本恢复。
    public JsonArray ReadList(string path)
    {
        if (!SamePath(path, ConfigPath)) return ReadListCore(path);
        using var guard = AcquireAccountsLock();
        return ReadListCore(path);
    }

    JsonArray ReadListCore(string path)
    {
        bool isConfig = SamePath(path, ConfigPath), isRuntime = SamePath(path, RuntimePath);
        string raw;
        try { raw = isRuntime ? StripBom(File.ReadAllText(path, Encoding.UTF8)) : PanelPaths.ReadRecordText(path); }
        catch (PanelStoreException) when (isConfig && IsAccountPrefix(path))
        {
            // 截断可能正好落在多字节字符中。仅当现存字节与副本开头完全相同时，
            // 才按损坏表留存原件并重新核对副本归属，不能用替换字符解析残片。
            raw = null;
        }
        catch (FileNotFoundException)
        {
            if (!isConfig) return new JsonArray();
            // 只有主文件和副本同时缺失，才可当作全新面板。否则首次编辑会连副本也一起覆盖。
            var backup = ReadLastGoodAccounts(allowAbsent: true);
            if (backup == null) throw new PanelStoreException("accounts.json 缺失且副本不可用，已保留原有资料。");
            if (backup.Count != 0 || File.Exists(ConfigPath + ".last-good")) RestoreAccounts(backup);
            return backup;
        }
        string why = "";
        JsonArray list = null;
        // 已存在的账号和已删除账号文件至少应是 []。把空文件或 null 当空列表会让新账号复用旧身份。
        if (raw == null) why = "账号表在字符中间截断";
        else if (raw.Trim('\0', ' ', '\t', '\r', '\n').Length == 0) why = "文件内容全是空字节（通常是断电或强制关机时没写完）";
        else
        {
            try { list = AsList(JsonNode.Parse(raw), isConfig); }
            catch (Exception e) when (e is JsonException or ArgumentException) { Log("列表解析失败：" + e.Message); why = "文件格式无效"; }
        }
        if (why != "")
        {
            var info = new FileInfo(path);
            string seenKey = path + "|" + (info.Exists ? info.Length + "|" + info.LastWriteTimeUtc.Ticks : "");
            if (!brokenSeen.TryGetValue(seenKey, out string brokenName))
            {
                string broken = path + ".broken-" + DateTime.Now.ToString("yyyyMMddHHmmss") + "-" + Guid.NewGuid().ToString("N");
                try
                {
                    File.Copy(path, broken);
                    brokenName = brokenSeen[seenKey] = Path.GetFileName(broken);
                    Log(Path.GetFileName(path) + " 内容损坏，已备份为 " + brokenName + "：" + why);
                }
                catch (Exception e)
                {
                    Log("备份损坏文件失败：" + e.Message);
                    if (!isRuntime) throw new PanelStoreException(Path.GetFileName(path) + " 内容损坏且无法备份，原文件已保留。");
                }
            }
            if (isRuntime)
            {
                // runtime.json 只是“哪些账号正在运行”的记录，可以重建：当作空的，账号照常启动
                try { WriteAtomicText(path, "[]"); } catch (Exception e) { Log("重建列表失败：" + e.Message); }   // 重写成空列表：之后再读不会每次都报错
                return new JsonArray();
            }
            if (isConfig && ReadLastGoodAccounts() is JsonArray good)
            {
                Log("accounts.json 用上次保存的完好副本恢复 " + good.Count + " 个账号");
                RestoreAccounts(good);
                return good;
            }
            throw new PanelStoreException(Path.GetFileName(path) + " 内容损坏（" + why + "）。已备份为 " + brokenName + "，请把这个文件发给技术支持。");
        }
        // 结构完整但归属冲突时不能猜哪一行有效，也不能用可能较旧的副本替换主表。
        if (isConfig) CheckAccountOwnership(list, Root, DataRoot);
        // 旧版本没有 accounts.json 的完好副本：第一次读成功时补一份
        if (isConfig && !File.Exists(ConfigPath + ".last-good"))
        {
            try { WriteJsonList(ConfigPath + ".last-good", list); } catch (Exception e) { Log("保存账号副本失败：" + e.Message); }
        }
        return list;
    }

    static bool IsAccountPrefix(string path)
    {
        byte[] part = File.ReadAllBytes(path);
        byte[] copy = File.ReadAllBytes(path + ".last-good");
        return part.Length > 0 && part.Length < copy.Length && copy.AsSpan().StartsWith(part);
    }

    // 托管账号只接受当前数据目录下的路径，导入账号必须仍指向原本独立的 Signal 资料目录。
    // 仅新面板可以将不存在的副本视为空列表。读不到文件或身份不一致时一律停止恢复。
    JsonArray ReadLastGoodAccounts(bool allowAbsent = false)
    {
        string copy = ConfigPath + ".last-good";
        string raw;
        try { raw = PanelPaths.ReadRecordText(copy); }
        catch (FileNotFoundException) { return allowAbsent ? new JsonArray() : null; }
        try
        {
            if (raw.Trim('\0', ' ', '\t', '\r', '\n').Length == 0) return null;
            var list = AsList(JsonNode.Parse(raw), true);
            CheckAccountOwnership(list, Root, DataRoot);
            // 移出账号后若副本写入中断，旧副本可能仍列着已停用的身份。
            using var ledgerLock = AcquireLedgerLock(Root);
            var occupied = ReadListCore(Path.Combine(Root, "deleted-accounts.json"))
                .Select(row => Str(row["name"])).ToHashSet(StringComparer.OrdinalIgnoreCase);
            foreach (var a in list)
            {
                string name = Str(a?["name"]), dataDir = Str(a?["dataDir"]);
                if (!Regex.IsMatch(name, "^Account[0-9]+$") || !occupied.Add(name)) return null;
                string dir = Path.GetFullPath(dataDir);
                if (a["imported"] is JsonValue imported && imported.TryGetValue(out bool isImported) && isImported)
                {
                    if (dir != dataDir || !IsSignalProfileDir(dir)) return null;
                    continue;
                }
                if (!PanelPaths.Same(dir, Path.Combine(DataRoot, name))) return null;
            }
            return list;
        }
        catch (Exception e) { Log("读取账号副本失败：" + e.Message); return null; }
    }

    // Called only from ReadListCore while the account file lock is held.
    void RestoreAccounts(JsonArray good)
    {
        try
        {
            WriteJsonList(ConfigPath, good);
            Interlocked.Increment(ref accountsVersion);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Log("accounts.json 恢复写回失败：" + e.Message);
            throw new PanelStoreException("accounts.json 恢复写回失败，请检查可用空间和目录权限。");
        }
    }

    // ---- 写 ----

    // 先把内容真正写进磁盘（WriteThrough + Flush(true)）再替换原文件。只写进系统缓存就替换的话，
    // 断电 / 强制关机后可能留下“长度对、内容全是 0”的文件，之后一读就报“无效的 JSON 基元”。
    public static void WriteAtomicText(string path, string text)
    {
        string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        byte[] bytes = new UTF8Encoding(false).GetBytes(text ?? "");
        try
        {
            using (var fs = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                fs.Write(bytes, 0, bytes.Length);
                fs.Flush(true);
            }
            if (File.Exists(path))
            {
                string backup = temp + ".bak";
                File.Replace(temp, path, backup);
                // 替换成功后才删备份；删不掉不能把成功的保存报成失败
                try { File.Delete(backup); } catch { }
            }
            else File.Move(temp, path);
        }
        finally { try { if (File.Exists(temp)) File.Delete(temp); } catch { } }
    }

    static readonly JsonSerializerOptions JsonOut = new() { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver() };

    // 空列表写成 []；null 项去掉（PowerShell 版 Where-Object { $_ } 也会去掉）
    public static void WriteJsonList(string path, JsonArray items)
    {
        var list = new JsonArray();
        foreach (var item in items ?? new JsonArray())
            if (item != null) list.Add(item.DeepClone());
        WriteAtomicText(path, list.Count == 0 ? "[]" : list.ToJsonString(JsonOut));
    }

    // ---- 锁 ----

    public IDisposable AcquireAccountsLock() => AcquireLock(ConfigPath + ".lock", "账号配置正在保存，请稍后重试");
    internal static IDisposable AcquireLedgerLock(string root) =>
        AcquireLock(Path.Combine(root, "deleted-accounts.json.lock"), "已删除账号记录正在更新，请稍后重试", FileOptions.DeleteOnClose);

    static IDisposable AcquireLock(string lockPath, string busyMessage, FileOptions options = FileOptions.None)
    {
        var deadline = DateTime.UtcNow.AddSeconds(5);
        while (true)
        {
            try { return new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None, 1, options); }
            catch (IOException) when (DateTime.UtcNow <= deadline) { Thread.Sleep(40); }
            catch (UnauthorizedAccessException) when (DateTime.UtcNow <= deadline) { Thread.Sleep(40); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new PanelStoreException(busyMessage); }
        }
    }

    // ---- 账号 / 运行记录 ----

    public JsonArray GetAccounts() => ReadList(ConfigPath);

    public void MutateAccounts(Action<JsonArray> mutate)
    {
        using var guard = AcquireAccountsLock();
        var items = ReadListCore(ConfigPath);
        mutate(items);
        WriteAccounts(items);
    }

    public void SaveAccounts(JsonArray items)
    {
        using var guard = AcquireAccountsLock();
        WriteAccounts(items);
    }

    void WriteAccounts(JsonArray items)
    {
        // 同一份内容会替换主文件和完好副本，写入前必须能按当前账号格式重新读取。
        CheckAccountOwnership(items, Root, DataRoot);
        WriteJsonList(ConfigPath, items);
        Interlocked.Increment(ref accountsVersion);
        // 完好副本：accounts.json 以后万一坏了（断电等），用它恢复账号列表
        try { WriteJsonList(ConfigPath + ".last-good", items); }
        catch (Exception e) { Log("accounts.json 副本保存失败：" + e.Message); }
    }

    public JsonArray GetRuntime() => ReadList(RuntimePath);

    // 换掉（row 为 null 时删掉）名为 name 的那一行运行记录
    public void UpdateRuntime(string name, JsonObject row)
    {
        using var _ = AcquireLock(RuntimePath + ".lock", "运行记录正在保存，请稍后重试");
        var items = new JsonArray();
        foreach (var item in GetRuntime())
            if (item != null && !string.Equals(Str(item["name"]), name, StringComparison.OrdinalIgnoreCase)) items.Add(item.DeepClone());
        if (row != null) items.Add(row.DeepClone());
        WriteJsonList(RuntimePath, items);
    }

    // ---- 小工具 ----

    // 每个账号的代理。认这几种写法：http://用户:密码@主机:端口、socks5://…、用户:密码@主机:端口、
    // 主机:端口:用户:密码（代理商常用格式）、主机:端口。返回代理网址，空字符串表示不用代理。
    public static string ToProxyUrl(string s)
    {
        s = (s ?? "").Trim();
        if (s == "") return "";
        if (s.Length > 512) throw new PanelStoreException("代理地址过长");
        static void ValidatePort(string value)
        {
            if (!int.TryParse(value, out var port) || port is < 1 or > 65535)
                throw new PanelStoreException("代理端口应在 1 到 65535 之间");
        }
        if (Regex.IsMatch(s, @"^(?i)(https?|socks5h?|socks4)://\S+:\d{1,5}/?$"))
        {
            s = s.TrimEnd('/');
            ValidatePort(s[(s.LastIndexOf(':') + 1)..]);
            return s;
        }
        var m = Regex.Match(s, @"^([^:\s/@]+):(\d{1,5}):([^:\s]+):(\S+)$");
        if (m.Success) ValidatePort(m.Groups[2].Value);
        if (m.Success) return "http://" + Uri.EscapeDataString(m.Groups[3].Value) + ":" + Uri.EscapeDataString(m.Groups[4].Value) + "@" + m.Groups[1].Value + ":" + m.Groups[2].Value;
        if (Regex.IsMatch(s, @":\d{1,5}$")) ValidatePort(s[(s.LastIndexOf(':') + 1)..]);
        if (Regex.IsMatch(s, @"^\S+@[^:\s/@]+:\d{1,5}$")) return "http://" + s;
        if (Regex.IsMatch(s, @"^[^:\s/@]+:\d{1,5}$")) return "http://" + s;
        throw new PanelStoreException("代理格式无法识别。示例：http://用户名:密码@1.2.3.4:8000 或 1.2.3.4:8000:用户名:密码");
    }

    // Windows 命令行参数转义（CommandLineToArgvW 规则）：有空格或引号才加引号
    public static string QuoteWindowsArgument(string value)
    {
        string s = value ?? "";
        if (!Regex.IsMatch(s, "[\\s\"]")) return s;
        s = Regex.Replace(s, "(\\\\*)\"", "$1$1\\\"");
        s = Regex.Replace(s, "(\\\\+)$", "$1$1");
        return "\"" + s + "\"";
    }

    // 目录里有 Signal 的资料（config.json 或 sql\db.sqlite）才算 Signal 资料目录
    public static bool IsSignalProfileDir(string dir)
    {
        if (string.IsNullOrWhiteSpace(dir)) return false;
        try { dir = Path.GetFullPath(dir.Trim().Trim('"')); } catch { return false; }
        if (!Directory.Exists(dir)) return false;
        return File.Exists(Path.Combine(dir, "config.json")) || File.Exists(Path.Combine(dir, "sql", "db.sqlite"));
    }

    // PowerShell 的 ConvertFrom-Json：单个对象当作一项的列表；[[...]] 拆掉外层
    static JsonArray AsList(JsonNode data, bool accounts)
    {
        var list = data is JsonArray arr ? arr : new JsonArray(data);
        if (list.Count == 1 && list[0] is JsonArray inner) list = inner;
        if (!ValidRows(list, accounts)) throw new JsonException("账号列表格式无效");
        return list;
    }

    static bool ValidRows(JsonArray list, bool accounts)
    {
        static bool HasText(JsonNode node) => node is JsonValue v && v.TryGetValue(out string s) && !string.IsNullOrWhiteSpace(s);
        return list.All(item => item is JsonObject && HasText(item["name"]) && (!accounts || HasText(item["dataDir"])));
    }

    // 同一份旧账号表可能混用数字和字符串，检查身份时须按启动器实际使用的数字比较。
    internal static int PsInt(JsonNode n)
    {
        string s = Str(n).Trim();
        if (int.TryParse(s, out int i)) return i;
        return double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out double d) ? (int)Math.Round(d, MidpointRounding.ToEven) : 0;
    }

    // cdpPort 是资料分区编号，webPort 是访问入口。两者分别唯一，不把未分配的 0 当成共享身份。
    internal static void CheckAccountOwnership(JsonArray rows, string root, string dataRoot, bool deleting = false)
    {
        if (rows == null || !ValidRows(rows, true)) throw new PanelStoreException("账号列表格式无效，原文件已保留。");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var dirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var storageIds = new HashSet<int>();
        var webPorts = new HashSet<int>();
        foreach (var row in rows)
        {
            string dir;
            try { dir = PanelPaths.Full(Str(row["dataDir"])); }
            catch (Exception e) when (e is ArgumentException or NotSupportedException or IOException)
            {
                throw new PanelStoreException("账号资料路径无效，请检查账号配置。");
            }
            if (!names.Add(Str(row["name"])) || !dirs.Add(dir))
                throw new PanelStoreException("账号名称或资料目录重复，已暂停使用。请检查账号配置。");
            int id = PsInt(row["cdpPort"]), port = PsInt(row["webPort"]);
            if ((id > 0 && !storageIds.Add(id)) || (port > 0 && !webPorts.Add(port)))
                throw new PanelStoreException(deleting ? "账号目录或端口与其他账号共用，已拒绝删除" :
                    "账号资料编号或网页端口重复，已暂停使用。请核对账号配置。", userFacing: true);
            if (row["imported"] is JsonValue value && value.TryGetValue(out bool imported) && imported &&
                (PanelPaths.Inside(dataRoot, dir) || PanelPaths.Inside(dir, dataRoot) ||
                 PanelPaths.Inside(root, dir) || PanelPaths.Inside(dir, root)))
                throw new PanelStoreException("导入账号资料和面板目录重叠，已暂停使用。请检查账号配置。");
        }
        // 递归删除父目录会波及子账号。按路径分量向上查，顺序和 Account2 / Account20 这样的前缀不影响判断。
        if (dirs.Count > 1)
            foreach (string dir in dirs)
                for (string parent = Path.GetDirectoryName(dir); parent != null; parent = Path.GetDirectoryName(parent))
                    if (dirs.Contains(parent))
                        throw new PanelStoreException("账号资料目录互相包含，已暂停使用。请检查账号配置。");
    }

    static bool SamePath(string a, string b) => string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);

    static string StripBom(string s) => s.Length > 0 && s[0] == '﻿' ? s.Substring(1) : s;

    internal static string Str(JsonNode n)
    {
        if (n is not JsonValue v) return "";
        if (v.TryGetValue(out string s)) return s ?? "";
        return v.ToJsonString().Trim('"');
    }

    static double Num(JsonNode n) => n is JsonValue v && v.TryGetValue(out double d) ? d : double.NaN;
}
