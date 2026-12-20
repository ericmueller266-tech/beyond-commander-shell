using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace BeyondShell;

// 离线授权：签发工具用私钥签一串授权码，指挥舱内置公钥验证。不连服务器、断网也能用。
// 这一份文件被「指挥舱」和「授权码生成器」两个程序同时编译（signer 里是链接进去的同一份），
// 所以签发和验证用的永远是同一套格式和算法，不会对不上。这里只做算法和格式，不碰文件、不依赖别的类。
//
// 授权码 = base64url(载荷) + "." + base64url(签名)
//   载荷（纯文本，用 | 隔开，就是被签名的那串字节）：  版本 | base64url(客户名) | 机器码 | 到期(unix秒,0=永久) | 签发时间(unix秒)
//   机器码为空 = 不绑电脑；非空 = 只能在机器码相同的电脑上用。
//
// 用的是 ECDSA P-256 + SHA-256（.NET 自带，签发和验证都用同一个 API，签名长度固定）。
internal sealed class License
{
    // 内置公钥（SubjectPublicKeyInfo 的 base64）。配套的私钥只在你手里的「授权码生成器」那边，绝不进代码仓库。
    // 还没配公钥（留着占位串）时 = 没启用授权，指挥舱照常直接进，不拦。配上真公钥后才开始验证。
    public const string PublicKeyB64 = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE4/O6qVF7oeR+XWzWtzpNVV23RRaTs3dFVROt3SXzKixOQ5DKs/axff1I0qCypBGphEq++mZp2hZIS5NimovEhQ==";
    const string Placeholder = "PUT-PUBLIC-KEY-HERE";

    // 公钥是否已配好（和占位串区分）
    public static bool Enabled => !string.IsNullOrEmpty(PublicKeyB64) && PublicKeyB64 != Placeholder;

    // 是否真的拦。true = 开始拦人：没有有效授权码的，一打开就弹激活窗口。
    // 编进程序里的开关，不是放文件，客户那边改不了、绕不过。要暂时关掉就改回 false 重编。
    public const bool Enforce = true;
    public const string Generation = "2";
    public static bool Active => Enabled && Enforce;

    public sealed class Info
    {
        public string Name = "";     // 客户名 / 备注
        public string Machine = "";  // 绑定的机器码；空 = 不绑
        public long Expiry;          // 到期 unix 秒；0 = 永久
        public long Issued;          // 签发 unix 秒
        public bool Bound => !string.IsNullOrEmpty(Machine);
        public DateTime? ExpiryLocal => Expiry > 0 ? DateTimeOffset.FromUnixTimeSeconds(Expiry).LocalDateTime : null;
    }

    // ---- 本机机器码：从 Windows 的 MachineGuid 推出来，换电脑就变、重装系统也会变（绑定用的就是它）
    static string machineCache;
    public static string MachineId()
    {
        if (machineCache != null) return machineCache;
        string seed = null;
        try
        {
            using var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
            using var k = root.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            seed = k?.GetValue("MachineGuid") as string;
        }
        catch { }
        if (string.IsNullOrEmpty(seed))
        {
            // 读不到 MachineGuid：退而用电脑名 + 系统盘卷序列号凑一个（够稳定了）
            try { seed = Environment.MachineName + "|" + VolumeSerial(); } catch { seed = Environment.MachineName; }
        }
        byte[] h = SHA256.HashData(Encoding.UTF8.GetBytes("beyond-commander/" + (seed ?? "unknown")));
        string hex = Convert.ToHexString(h, 0, 8);   // 16 位十六进制
        machineCache = $"{hex[..4]}-{hex[4..8]}-{hex[8..12]}-{hex[12..16]}";
        return machineCache;
    }

    static string VolumeSerial()
    {
        try
        {
            string root = Path.GetPathRoot(Environment.GetFolderPath(Environment.SpecialFolder.System)) ?? "C:\\";
            if (GetVolumeInformation(root, null, 0, out uint serial, out _, out _, null, 0)) return serial.ToString("x8");
        }
        catch { }
        return "";
    }
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
    static extern bool GetVolumeInformation(string root, System.Text.StringBuilder volName, int volNameSize, out uint serial, out uint maxLen, out uint flags, System.Text.StringBuilder fsName, int fsNameSize);


#if !BEYOND_NATIVE_GUARD
    // ---- base64url（授权码里不含 + / =，方便复制、粘贴、发微信）
    static string B64U(byte[] b) => Convert.ToBase64String(b).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    static byte[] UnB64U(string s)
    {
        string t = s.Replace('-', '+').Replace('_', '/');
        switch (t.Length % 4) { case 2: t += "=="; break; case 3: t += "="; break; }
        return Convert.FromBase64String(t);
    }

    static byte[] PayloadBytes(Info info) =>
        Encoding.UTF8.GetBytes($"{Generation}|{B64U(Encoding.UTF8.GetBytes(info.Name ?? ""))}|{info.Machine ?? ""}|{info.Expiry}|{info.Issued}");

    // ---- 签发：授权码生成器用（传入私钥 PKCS#8 的字节）
    public static string Sign(Info info, byte[] pkcs8PrivateKey)
    {
        info.Issued = info.Issued > 0 ? info.Issued : DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        byte[] payload = PayloadBytes(info);
        using var ec = ECDsa.Create();
        ec.ImportPkcs8PrivateKey(pkcs8PrivateKey, out _);
        byte[] sig = ec.SignData(payload, HashAlgorithmName.SHA256);
        return B64U(payload) + "." + B64U(sig);
    }

    // 从私钥推出公钥的 base64（生成器里给你看 / 复制，用来装进指挥舱）
    public static string PublicKeyOf(byte[] pkcs8PrivateKey)
    {
        using var ec = ECDsa.Create();
        ec.ImportPkcs8PrivateKey(pkcs8PrivateKey, out _);
        return Convert.ToBase64String(ec.ExportSubjectPublicKeyInfo());
    }

    // ---- 验证：指挥舱用。通过返回 Info；不通过返回 null 并给出中文原因
    public static Info Verify(string code, out string reason) => VerifySigned(code, PublicKeyB64, out reason);
    internal static Info VerifySigned(string code, string issuerPublicKey, out string reason)
    {
        reason = "";
        if (string.IsNullOrWhiteSpace(code)) { reason = "没有授权码"; return null; }
        code = code.Trim();
        int dot = code.IndexOf('.');
        if (dot <= 0 || dot >= code.Length - 1) { reason = "授权码格式不对"; return null; }
        byte[] payload, sig;
        try { payload = UnB64U(code[..dot]); sig = UnB64U(code[(dot + 1)..]); }
        catch { reason = "授权码格式不对"; return null; }

        bool ok;
        try
        {
            using var ec = ECDsa.Create();
            ec.ImportSubjectPublicKeyInfo(Convert.FromBase64String(issuerPublicKey), out _);
            ok = ec.VerifyData(payload, sig, HashAlgorithmName.SHA256);
        }
        catch { reason = "授权码无效"; return null; }
        if (!ok) { reason = "授权码无效（可能是改过、或不是给本程序的）"; return null; }

        Info info;
        try
        {
            var p = Encoding.UTF8.GetString(payload).Split('|');
            if (p[0] == "1") { reason = "本次升级需要重新激活，请联系授权方获取新版授权码。"; return null; }
            if (p.Length != 5 || p[0] != Generation) { reason = "授权码版本不支持，请联系授权方"; return null; }
            if (!long.TryParse(p[3], out var expiry) || expiry < 0 || expiry > 253402300799L ||
                !long.TryParse(p[4], out var issued) || issued <= 0) { reason = "授权码日期无效"; return null; }
            info = new Info
            {
                Name = Encoding.UTF8.GetString(UnB64U(p[1])),
                Machine = p[2],
                Expiry = expiry,
                Issued = issued,
            };
        }
        catch { reason = "授权码格式不对"; return null; }

        if (info.Expiry > 0 && DateTimeOffset.UtcNow.ToUnixTimeSeconds() > info.Expiry)
        { reason = $"授权已到期（{info.ExpiryLocal:yyyy-MM-dd}）"; return null; }
        if (info.Bound && !string.Equals(info.Machine, MachineId(), StringComparison.OrdinalIgnoreCase))
        { reason = "这个授权码绑定的是另一台电脑。请用本机的机器码重新获取授权码"; return null; }

        return info;
    }
#endif
}
