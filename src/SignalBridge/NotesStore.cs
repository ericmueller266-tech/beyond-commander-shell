using System.Text;
using System.Text.Json.Nodes;

namespace BeyondShell.SignalBridge;

// 联系人备注（照 signalwebapp-main/src/notes-store.js 搬，文件格式完全一样）
// 每个联系人一个文件：<目录>\<sha256(id)>.note = 第一行 {"version":1,"preview":"…"}，换行后是备注原文。
// 旧版所有备注在一个 notes.json 里（{id: 备注}）：新文件不存在时从那里读，修改后写成新文件
internal sealed class LocalNotesStore
{
    public string LegacyFile { get; }
    public string Directory { get; }
    readonly object gate = new();
    string legacyStamp;
    JsonObject legacyNotes = new();

    public LocalNotesStore(string legacyFile, string directory)
    {
        LegacyFile = legacyFile;
        Directory = directory;
        // Only abandoned writes in this account's directory, never committed notes.
        try
        {
            if (!System.IO.Directory.Exists(directory) ||
                File.GetAttributes(directory).HasFlag(FileAttributes.ReparsePoint)) return;
            var cutoff = DateTime.UtcNow.AddDays(-1);
            foreach (var path in System.IO.Directory.EnumerateFiles(directory, "*.note.*.tmp"))
            {
                string[] parts = Path.GetFileName(path).Split('.');
                if (parts.Length != 5 || parts[0].Length != 64 || !parts[0].All(Uri.IsHexDigit) ||
                    parts[1] != "note" || !int.TryParse(parts[2], out int pid) || pid <= 0 ||
                    !Guid.TryParseExact(parts[3], "D", out _) || parts[4] != "tmp") continue;
                try
                {
                    if (File.GetLastWriteTimeUtc(path) >= cutoff) continue;
                    try { using var owner = System.Diagnostics.Process.GetProcessById(pid); continue; }
                    catch (ArgumentException) { }
                    File.Delete(path);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
            }
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    static BridgeHttpException Invalid(Exception cause) => new("备注文件无法读取，已暂停保存以保护原内容。请保留备注文件并检查文件。", 409, cause);

    // public/message-render.js 的 notePreview
    public static string NotePreview(string note, int length = 80)
    {
        string value = note ?? "";
        string text = JsCompat.JsTrim(JsCompat.CollapseWhite(value.Length > length ? value.Substring(0, length) : value));
        return value.Length > length ? text + "…" : text;
    }

    JsonObject Legacy()
    {
        FileInfo info;
        try
        {
            info = new FileInfo(LegacyFile);
            if (!info.Exists) return new JsonObject();
        }
        catch (Exception e) { throw Invalid(e); }
        // 文件没变就不重读（Node 版按 mtime/ctime/大小/inode 判断）
        string stamp = info.LastWriteTimeUtc.Ticks + ":" + info.CreationTimeUtc.Ticks + ":" + info.Length;
        if (stamp != legacyStamp)
        {
            legacyNotes = ReadNotes(LegacyFile);
            legacyStamp = stamp;
        }
        return legacyNotes;
    }

    public string FileFor(string id) => Path.Combine(Directory, JsCompat.Sha256Hex(id) + ".note");

    static (JsonObject Header, int Offset) Header(byte[] bytes)
    {
        int count = Math.Min(bytes.Length, 2048);
        int end = Array.IndexOf(bytes, (byte)10, 0, count);
        if (end < 0) throw new InvalidDataException("invalid note header");
        var header = JsCompat.ParseSnapshot(JsCompat.StrictUtf8.GetString(bytes, 0, end)) as JsonObject;
        if (header == null || !JsCompat.IsNumber(header["version"], out double version) || version != 1 || !JsCompat.IsString(header["preview"], out _))
            throw new InvalidDataException("invalid note header");
        return (header, end + 1);
    }

    public string Read(string id, bool previewOnly = false)
    {
        lock (gate)
        {
            try
            {
                FileStream fs;
                try { fs = new FileStream(FileFor(id), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete); }
                catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException)
                {
                    var notes = Legacy();
                    string note = notes.ContainsKey(id) && JsCompat.IsString(notes[id], out string s) ? s : "";
                    return previewOnly ? NotePreview(note) : note;
                }
                using (fs)
                {
                    // 只读开头 2048 字节就能拿到预览，长备注不用整个读进来
                    var head = new byte[2048];
                    int count = 0, n;
                    while (count < head.Length && (n = fs.Read(head, count, head.Length - count)) > 0) count += n;
                    var (header, offset) = Header(head.AsSpan(0, count).ToArray());
                    if (previewOnly) return (string)header["preview"];
                    if (count == fs.Length) return JsCompat.StrictUtf8.GetString(head, offset, count - offset);
                    fs.Position = offset;
                    // 正文开头的 U+FEFF 属于用户输入，不做 BOM 检测。
                    using var reader = new StreamReader(fs, JsCompat.StrictUtf8, detectEncodingFromByteOrderMarks: false);
                    return reader.ReadToEnd();
                }
            }
            catch (BridgeHttpException e) when (e.StatusCode == 409) { throw Invalid(e.InnerException ?? e); }
            catch (Exception e) { throw Invalid(e); }
        }
    }

    public void Set(string id, string note) => TrySet(id, note, false, null);

    public bool TrySet(string id, string note, bool checkBase, JsonNode expected)
    {
        lock (gate)
        {
            // 预览头仍可读时正文也可能已损坏。校验和版本比较共用同一份正文。
            string current = Read(id);
            if (checkBase && (!JsCompat.IsString(expected, out string text) || current != text)) return false;
            SaveNote(FileFor(id), note);
            return true;
        }
    }

    void SaveNote(string file, string note, string backup = null)
    {
        System.IO.Directory.CreateDirectory(Directory);
        string temp = file + "." + Environment.ProcessId + "." + Guid.NewGuid() + ".tmp";
        string header = JsCompat.Stringify(new JsonObject { ["version"] = 1, ["preview"] = NotePreview(note) });
        JsCompat.WriteDurable(file, temp, JsCompat.Utf8.GetBytes(header + "\n" + note), backup: backup);
    }

    internal void CommitWithContact(string id, string expected, string note, Action commit)
    {
        lock (gate)
        {
            if (Read(id) != expected) throw new BridgeHttpException("note changed", 409);
            if (note == expected) { commit(); return; }
            // 网页写备注使用同一把锁。保留原文件，资料落盘失败时改名恢复，不再申请写入空间。
            // 首次从旧版单文件迁移时，撤销新文件即可重新读到旧备注。
            string file = FileFor(id);
            string backup = File.Exists(file) ? file + "." + Guid.NewGuid() + ".rollback" : null;
            SaveNote(file, note, backup);
            try { commit(); }
            catch
            {
                try
                {
                    if (backup == null) File.Delete(file);
                    else File.Move(backup, file, true);
                }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException)
                {
                    throw new BridgeHttpException("资料保存失败，备注无法自动恢复，请保留文件并核对。", 503, e);
                }
                throw;
            }
            if (backup != null)
                try { File.Delete(backup); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }

    public static JsonObject ReadNotes(string file)
    {
        try
        {
            string raw = JsCompat.StrictUtf8.GetString(File.ReadAllBytes(file));
            if (raw.StartsWith('\ufeff')) raw = raw.Substring(1);
            var notes = JsCompat.ParseSnapshot(raw) as JsonObject;
            if (notes == null || notes.Any(kv => !JsCompat.IsString(kv.Value, out _))) throw new InvalidDataException("invalid notes");
            return notes;
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { return new JsonObject(); }
        catch (Exception e)
        {
            throw new BridgeHttpException("备注文件无法读取，已暂停保存以保护原内容。请保留 notes.json 并检查文件。", 409, e);
        }
    }

    // 固定数量的锁，避免随文件数增长。只串行化完整快照的写入和替换。
    static readonly object[] WriteLocks = Enumerable.Range(0, 32).Select(_ => new object()).ToArray();

    public static void WriteNotes(string file, JsonObject notes)
    {
        string path = Path.GetFullPath(file);
        int slot = StringComparer.OrdinalIgnoreCase.GetHashCode(path) & (WriteLocks.Length - 1);
        lock (WriteLocks[slot])
        {
            string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            JsCompat.WriteDurable(path, temp, JsCompat.Utf8.GetBytes(JsCompat.Stringify(notes, 2)));
        }
    }
}
