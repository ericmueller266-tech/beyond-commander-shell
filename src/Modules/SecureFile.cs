using System.Runtime.InteropServices;
using System.Text;

namespace BeyondShell;

// 本机敏感数据（补丁数据：翻译设置、API Key、客户跟进、气泡历史；crm-hub.json）加密存盘。
// 用 Windows 自带的 DPAPI（CryptProtectData，当前用户范围）：只有同一台电脑上同一个 Windows 账号能解开；
// 文件被拷走、或电脑上别的账号读到，都是乱码。改 Windows 密码不影响；重装系统 / 管理员强制重置密码后解不开
// （换电脑请用“资料与备份”页导出）。
// 文件格式：开头 "BTDP1\n" + DPAPI 密文。没有这个开头的是旧版明文，照常读，下次保存时改成加密。
internal static class SecureFile
{
    static readonly UTF8Encoding StrictUtf8 = new(false, true);
    static readonly byte[] MAGIC = Encoding.ASCII.GetBytes("BTDP1\n");
    static readonly byte[] ENTROPY = Encoding.UTF8.GetBytes("BeyondCommander.LocalData.v1");

    [StructLayout(LayoutKind.Sequential)]
    struct DATA_BLOB { public int cbData; public IntPtr pbData; }
    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CryptProtectData(ref DATA_BLOB pDataIn, string szDataDescr, ref DATA_BLOB pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, ref DATA_BLOB pDataOut);
    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CryptUnprotectData(ref DATA_BLOB pDataIn, IntPtr ppszDataDescr, ref DATA_BLOB pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, int dwFlags, ref DATA_BLOB pDataOut);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr hMem);
    const int CRYPTPROTECT_UI_FORBIDDEN = 0x1;

    static byte[] Run(byte[] input, bool protect)
    {
        var inB = new DATA_BLOB(); var ent = new DATA_BLOB(); var outB = new DATA_BLOB();
        var hIn = GCHandle.Alloc(input, GCHandleType.Pinned);
        var hEnt = GCHandle.Alloc(ENTROPY, GCHandleType.Pinned);
        try
        {
            inB.cbData = input.Length; inB.pbData = hIn.AddrOfPinnedObject();
            ent.cbData = ENTROPY.Length; ent.pbData = hEnt.AddrOfPinnedObject();
            bool ok = protect
                ? CryptProtectData(ref inB, "Beyond", ref ent, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, ref outB)
                : CryptUnprotectData(ref inB, IntPtr.Zero, ref ent, IntPtr.Zero, IntPtr.Zero, CRYPTPROTECT_UI_FORBIDDEN, ref outB);
            if (!ok) throw new UnreadableException((protect ? "加密失败" : "解不开（不是这台电脑 / 这个 Windows 账号保存的？）") + "，错误码 " + Marshal.GetLastWin32Error());
            var r = new byte[outB.cbData];
            Marshal.Copy(outB.pbData, r, 0, outB.cbData);
            return r;
        }
        finally
        {
            hIn.Free(); hEnt.Free();
            if (outB.pbData != IntPtr.Zero) LocalFree(outB.pbData);
        }
    }

    internal sealed class UnreadableException : Exception { public UnreadableException(string m) : base(m) { } }

    public static bool IsProtected(byte[] raw) => raw.Length >= MAGIC.Length && raw.AsSpan(0, MAGIC.Length).SequenceEqual(MAGIC);

    // 读：加密的解密；旧版明文原样返回（plain = true，调用方下次保存时会改成加密）
    public static string ReadText(string path, out bool plain) => Decode(File.ReadAllBytes(path), out plain);
    // 空文件 / 全 0 字节（断电没写完）直接按坏文件报出来，不当成“空的明文”
    public static string Decode(byte[] raw, out bool plain)
    {
        if (DurableFile.IsBlank(raw)) throw new DurableFile.BlankException();
        if (IsProtected(raw)) { plain = false; return Encoding.UTF8.GetString(Run(raw[MAGIC.Length..], false)); }
        plain = true;
        int skip = raw.Length >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF ? 3 : 0;   // 和 ReadAllText 一样去掉 BOM
        // 替换非法字节会把受损的旧资料伪装成合法 JSON，随后加密迁移会永久丢掉原字节。
        try { return StrictUtf8.GetString(raw, skip, raw.Length - skip); }
        catch (DecoderFallbackException ex) { throw new InvalidDataException("旧版资料的文字编码损坏", ex); }
    }
    // 文件被占用或目录无权限时，不能把过期的 .bak 当作当前资料继续保存。
    internal static bool IsContentError(Exception error) => error is
        UnreadableException or DurableFile.BlankException or InvalidDataException or
        System.Text.Json.JsonException or ArgumentException or InvalidOperationException;

    public static string ReadText(string path) => ReadText(path, out _);

    public static byte[] Protect(string text) => ProtectUtf8(Encoding.UTF8.GetBytes(text));

    internal static byte[] ProtectUtf8(byte[] text)
    {
        var enc = Run(text, true);
        var r = new byte[MAGIC.Length + enc.Length];
        MAGIC.CopyTo(r, 0); enc.CopyTo(r, MAGIC.Length);
        return r;
    }
}
