using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace BeyondShell;

// AbortController / AbortSignal 的替身
internal sealed class AbortCtl
{
    public bool Aborted;
    public Exception Reason;
    readonly List<Action> handlers = new();
    public void Abort(Exception reason = null)
    {
        if (Aborted) return;
        Aborted = true;
        Reason = reason ?? new OperationCanceledException("This operation was aborted");
        foreach (var h in handlers.ToArray()) { try { h(); } catch { } }
        handlers.Clear();
    }
    public void OnAbort(Action h) { if (Aborted) h(); else handlers.Add(h); }
    public void Off(Action h) => handlers.Remove(h);
    public void ThrowIfAborted() { if (Aborted) throw Reason; }
}

// 并发上限：照 task-limiter.js。占着的名额要等操作真的做完才放
internal sealed class TaskLimiter
{
    readonly int limit;
    int active;
    readonly LinkedList<Func<Task>> queue = new();
    readonly object gate = new();
    public TaskLimiter(int limit = 2) { this.limit = limit; }

    public Task<T> Run<T>(Func<Task<T>> work, AbortCtl signal = null)
    {
        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (signal?.Aborted == true) { tcs.SetException(signal.Reason); return tcs.Task; }
        LinkedListNode<Func<Task>> node = null;
        Action onAbort = null;
        lock (gate)
        {
            node = queue.AddLast(async () =>
            {
                if (onAbort != null) signal?.Off(onAbort);
                if (signal?.Aborted == true) { tcs.TrySetException(signal.Reason); return; }
                try { tcs.TrySetResult(await work()); }
                catch (Exception e) { tcs.TrySetException(e); }
            });
            if (signal != null)
            {
                onAbort = () => { lock (gate) if (node.List != null) { queue.Remove(node); tcs.TrySetException(signal.Reason); } };
                signal.OnAbort(onAbort);
            }
        }
        Pump();
        return tcs.Task;
    }

    void Pump()
    {
        while (true)
        {
            Func<Task> job;
            lock (gate)
            {
                if (active >= limit || queue.Count == 0) return;
                job = queue.First.Value; queue.RemoveFirst();
                active++;
            }
            Js.Post(async () =>
            {
                try { await job(); }
                catch { }
                finally { lock (gate) active--; Pump(); }
            });
        }
    }
}

// 有上限的并发 map：照 bounded-map.js
internal static class Bounded
{
    public static async Task<R[]> Map<T, R>(IList<T> items, int limit, Func<T, int, Task<R>> work)
    {
        var results = new R[items.Count]; int next = 0;
        async Task Worker()
        {
            while (true)
            {
                int i = Interlocked.Increment(ref next) - 1;
                if (i >= items.Count) break;
                results[i] = await work(items[i], i);
            }
        }
        await Task.WhenAll(Enumerable.Range(0, Math.Min(items.Count, Math.Max(1, limit))).Select(_ => Worker()));
        return results;
    }
}

// Single and numbered profiles share the same name limits and ownership marker.
internal static class ChromeProfiles
{
    const string marker = ".beyond-workspace-profile";
    const string markerText = "Beyond Chrome workspace v1\n";
    static readonly Regex Bad = new("[<>:\"/\\\\|?*\\x00-\\x1f]");
    static readonly Regex Reserved = new(@"^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)", RegexOptions.IgnoreCase);

    public static bool ValidName(string name) => name != null && name.Length > 0 && name.Length <= 60 &&
        !Bad.IsMatch(name) && !Regex.IsMatch(name, "[. ]$") && !Reserved.IsMatch(name);

    static bool IsRealDir(string p)
    {
        try { var d = new DirectoryInfo(p); return d.Exists && !d.Attributes.HasFlag(FileAttributes.ReparsePoint); } catch { return false; }
    }
    static FileInfo RealFile(string p)
    {
        try { var f = new FileInfo(p); return f.Exists && !f.Attributes.HasFlag(FileAttributes.ReparsePoint) ? f : null; } catch { return null; }
    }

    public static bool Identify(string root, string name)
    {
        if (!ValidName(name)) return false;
        string dir;
        try { dir = Path.GetFullPath(Path.Combine(root, name)); } catch { return false; }
        if (!IsRealDir(dir)) return false;
        var mark = RealFile(Path.Combine(dir, marker));
        if (mark != null && mark.Length == Encoding.UTF8.GetByteCount(markerText))
        {
            try { if (File.ReadAllText(mark.FullName, Encoding.UTF8) == markerText) return true; } catch { }
        }
        // R53.7 及以前建的分身没有标记文件
        bool hasLocalState = RealFile(Path.Combine(dir, "Local State")) != null;
        string prefs = Path.Combine(dir, "Default", "Preferences");
        var prefInfo = RealFile(prefs);
        if (IsRealDir(Path.Combine(dir, "Default")) && prefInfo != null)
        {
            if (hasLocalState) return true;
            if (prefInfo.Length <= 512)
            {
                try
                {
                    var theme = J.At(JsonNode.Parse(File.ReadAllText(prefs, Encoding.UTF8)), "browser", "theme");
                    double s2 = J.Num(J.Get(theme, "color_scheme2"));
                    if (J.IsNum(J.Get(theme, "color_scheme2")) && (s2 == 1 || s2 == 2) && J.IsNum(J.Get(theme, "color_scheme")) && J.Num(J.Get(theme, "color_scheme")) == s2) return true;
                }
                catch { }
            }
        }
        if (hasLocalState)
        {
            try
            {
                bool other = new DirectoryInfo(dir).EnumerateDirectories().Any(e => Regex.IsMatch(e.Name, "^Profile [0-9]+$") && RealFile(Path.Combine(e.FullName, "Preferences")) != null);
                if (other) return true;
            }
            catch { }
        }
        return false;
    }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct BY_HANDLE_FILE_INFORMATION
    {
        public uint attr;
        // FILETIME 按 DWORD 对齐，直接用 long 会错读后面的卷号和文件编号。
        public System.Runtime.InteropServices.ComTypes.FILETIME c, a, w;
        public uint vol, sizeHi, sizeLo, links, idxHi, idxLo;
    }
    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(Microsoft.Win32.SafeHandles.SafeFileHandle h, out BY_HANDLE_FILE_INFORMATION info);
    [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern Microsoft.Win32.SafeHandles.SafeFileHandle CreateFileW(string name, uint access, uint share, nint sa, uint disp, uint flags, nint tmpl);

    // 文件夹的身份（卷序列号 + 文件编号），照 fs.lstat 的 dev / ino：删除前后对一下，确认还是同一个文件夹
    public static string DirId(string dir)
    {
        try
        {
            using var h = CreateFileW(dir, 0x80 /*FILE_READ_ATTRIBUTES*/, 7, 0, 3 /*OPEN_EXISTING*/, 0x02000000 /*BACKUP_SEMANTICS*/ | 0x00200000 /*OPEN_REPARSE_POINT*/, 0);
            if (h.IsInvalid) return null;
            if (!GetFileInformationByHandle(h, out var info)) return null;
            return info.vol.ToString("x") + ":" + (((ulong)info.idxHi << 32) | info.idxLo).ToString("x");
        }
        catch { return null; }
    }

    public static void Create(string root, string name, string defaultRoot)
    {
        if (!ValidName(name)) throw new Exception("分身名称无效。");
        if (string.Equals(Path.GetFullPath(root), Path.GetFullPath(defaultRoot), StringComparison.OrdinalIgnoreCase)) Directory.CreateDirectory(root);
        if (!Directory.Exists(root)) throw new Exception("分身保存目录不可用，请接回磁盘或重新选择目录。");
        string dir = Path.GetFullPath(Path.Combine(root, name));
        if (Directory.Exists(dir) || File.Exists(dir)) throw new IOException("同名文件或文件夹已经存在，请换一个分身名称。");
        Directory.CreateDirectory(dir);
        try
        {
            using var f = new FileStream(Path.Combine(dir, marker), FileMode.CreateNew, FileAccess.Write);
            var b = Encoding.UTF8.GetBytes(markerText); f.Write(b);
        }
        catch { try { Directory.Delete(dir); } catch { } throw; }
    }

    // Validate the entire preview before creating anything. Never adopt an
    // existing directory, even if it is absent from the workspace list.
    internal static (List<string> Created, List<string> Skipped) CreateBatch(string root, string defaultRoot, string[] names)
    {
        if (names.Length is < 1 or > 100 || names.Any(n => !ValidName(n) || n != n.Trim()) ||
            names.Distinct(StringComparer.OrdinalIgnoreCase).Count() != names.Length)
            throw new ArgumentException("分身名称无效或重复，请检查编号。");
        List<string> created = new(), skipped = new();
        foreach (var name in names)
        {
            try { Create(root, name, defaultRoot); created.Add(name); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { skipped.Add(name); }
        }
        return (created, skipped);
    }

    static readonly StringComparer Zh = StringComparer.Create(CultureInfo.GetCultureInfo("zh-CN"), false);
    public static List<string> List(string root)
    {
        try
        {
            return new DirectoryInfo(root).EnumerateDirectories().Where(e => Identify(root, e.Name)).Select(e => e.Name).OrderBy(n => n, Zh).ToList();
        }
        catch { return new List<string>(); }
    }
}

// 左侧排序：照 ui/sidebar-order.js
internal sealed class SideWs { public string key, type, group; }
internal static class SidebarOrder
{
    public static List<string> Sections(IList<Group> groups) => new List<string> { "chrome", "ads", "bit", "signal", "signalDesktop" }.Concat(groups.Select(g => "g:" + g.id)).Append("ext").ToList();
    public static string SectionOf(SideWs w) => !string.IsNullOrEmpty(w.group) ? "g:" + w.group : w.type;

    public static List<T> Ordered<T>(List<T> items, List<string> saved, Func<T, string> keyOf)
    {
        if (saved == null || saved.Count == 0) return items;
        var remaining = new Dictionary<string, T>();
        var order = new List<string>();
        foreach (var it in items) { var k = keyOf(it); if (!remaining.ContainsKey(k)) { remaining[k] = it; order.Add(k); } }
        var result = new List<T>();
        foreach (var key in saved) { if (!remaining.TryGetValue(key, out var v)) continue; result.Add(v); remaining.Remove(key); }
        result.AddRange(order.Where(remaining.ContainsKey).Select(k => remaining[k]));
        return result;
    }

    public static Dictionary<string, List<string>> Clean(JsonNode value, IList<Group> groups)
    {
        var result = new Dictionary<string, List<string>>();
        var valid = new HashSet<string>(Sections(groups));
        if (value is not JsonObject o) return result;
        foreach (var (id, keys) in o)
        {
            if (keys is not JsonArray a || (id != "sections" && !valid.Contains(id))) continue;
            var list = new List<string>();
            foreach (var k in a)
            {
                if (!J.IsStr(k)) continue;
                string s = J.Str(k);
                bool ok = id == "sections" ? valid.Contains(s) : Regex.IsMatch(s, "^(chrome|ads|bit|signalDesktop):.+", RegexOptions.Singleline);
                if (ok && !list.Contains(s)) list.Add(s);
            }
            result[id] = list;
        }
        return result;
    }

    public sealed class MoveResult { public Dictionary<string, List<string>> order; public string newGroup; }

    public static MoveResult Move(IList<Group> stateGroups, Dictionary<string, List<string>> savedOrder, List<SideWs> workspaces, string bucket, string source, string anchor, string edge)
    {
        var groups = Sections(stateGroups);
        var saved = savedOrder ?? new Dictionary<string, List<string>>();
        if (!new[] { "before", "after", "end" }.Contains(edge) || anchor == source) return null;
        List<string> keys; string newGroup = null;
        if (bucket == "sections")
        {
            if (!groups.Contains(source)) return null;
            keys = groups;
        }
        else
        {
            var w = workspaces.FirstOrDefault(item => item.key == source);
            if (w == null || bucket == null || !groups.Contains(bucket) || (!bucket.StartsWith("g:", StringComparison.Ordinal) && bucket != w.type)) return null;
            keys = workspaces.Where(item => SectionOf(item) == bucket).Select(item => item.key).ToList();
            newGroup = bucket.StartsWith("g:", StringComparison.Ordinal) ? bucket[2..] : null;
        }
        saved.TryGetValue(bucket, out var savedBucket);
        keys = Ordered(keys, savedBucket, x => x).Where(k => k != source).ToList();
        if (edge != "end" && !keys.Contains(anchor)) return null;
        int position = edge == "end" ? keys.Count : keys.IndexOf(anchor) + (edge == "after" ? 1 : 0);
        keys.Insert(position, source);
        var order = saved.ToDictionary(kv => kv.Key, kv => kv.Value.ToList());
        order[bucket] = keys;
        if (bucket != "sections")
        {
            foreach (var (id, previous) in saved)
                if (id != bucket && id != "sections" && previous.Contains(source)) order[id] = previous.Where(k => k != source).ToList();
        }
        return new MoveResult { order = order, newGroup = newGroup };
    }
}

