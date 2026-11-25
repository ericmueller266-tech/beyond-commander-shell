using System.Text;

namespace BeyondShell;

// 写盘要“真的写进磁盘”再替换原文件。
// 只写进系统缓存（File.WriteAllText / WriteAllBytes）就改名替换的话，断电、强制关机、蓝屏之后，
// 文件可能变成“长度对、内容全是 0 字节”——之后再读就是坏文件（Signal 面板报“无效的 JSON 基元”就是这种）。
// 这里：先写临时文件并 WriteThrough + Flush(true) 落盘，再替换；keepBak 时把被替换的旧文件留成 .bak（上一份完好的）。
internal static class DurableFile
{
    public static void Write(string path, byte[] data, bool keepBak = false)
    {
        string dir = Path.GetDirectoryName(Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        string tmp = path + ".tmp";
        try
        {
            using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
            {
                fs.Write(data, 0, data.Length);
                fs.Flush(true);
            }
            if (keepBak && File.Exists(path))
            {
                try { File.Replace(tmp, path, path + ".bak", true); return; }
                catch (IOException) { }                    // 有的磁盘 / 网络盘不支持 ReplaceFile：退回普通替换
                catch (PlatformNotSupportedException) { }
                catch (UnauthorizedAccessException) { }
                try { File.Copy(path, path + ".bak", true); } catch { }
            }
            File.Move(tmp, path, true);
        }
        finally
        {
            try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
        }
    }

    public static void WriteText(string path, string text, bool keepBak = false) =>
        Write(path, new UTF8Encoding(false).GetBytes(text ?? ""), keepBak);

    // 复制一个文件（安装 / 同步用）：同样先落盘再替换
    public static void Copy(string src, string dst) => Write(dst, File.ReadAllBytes(src));

    // 断电留下的坏文件：空文件，或者内容全是 0 字节
    public static bool IsBlank(byte[] raw)
    {
        if (raw == null || raw.Length == 0) return true;
        foreach (byte b in raw) if (b != 0 && b != (byte)' ' && b != (byte)'\t' && b != (byte)'\r' && b != (byte)'\n') return false;
        return true;
    }
    public const string BLANK_REASON = "文件是空的或内容全是 0 字节（通常是断电或强制关机时没写完）";
    internal sealed class BlankException : IOException { public BlankException() : base(BLANK_REASON) { } }
}
