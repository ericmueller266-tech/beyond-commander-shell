using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;

namespace BeyondShell;

// 微软 VC++ x64 运行库安装器：安装包不再自带（26 MB，多数 Windows 10 / 11 已经装过），
// 缺的时候才从微软官方地址下载。下载的文件先核对微软数字签名再运行（和安装包核对 WebView2 安装器一样）。
internal static class MsRuntime
{
    internal const string VcRedistUrl = "https://aka.ms/vs/17/release/vc_redist.x64.exe";

    // 下载到 dest（先写 .part，下完整了再改名）。progress(已下载, 总大小)，总大小未知时为 0。
    internal static async Task Download(HttpClient http, string dest, Action<long, long> progress, CancellationToken ct)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        string part = dest + ".part";
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, VcRedistUrl);
            using var res = await Task.Run(() => http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct), ct);
            if (!res.IsSuccessStatusCode) throw new Exception("微软下载站返回 " + (int)res.StatusCode);
            long total = res.Content.Headers.ContentLength ?? 0, done = 0;
            await using (var output = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true))
            await using (var input = await res.Content.ReadAsStreamAsync(ct))
            {
                var buf = new byte[1 << 16];
                int n;
                while ((n = await input.ReadAsync(buf, ct)) > 0)
                {
                    await output.WriteAsync(buf.AsMemory(0, n), ct);
                    done += n;
                    progress?.Invoke(done, total);
                }
            }
            if (done < 5 * 1048576 || (total > 0 && done != total)) throw new Exception("微软运行库没下载完整");
            File.Move(part, dest, true);
        }
        finally { try { File.Delete(part); } catch { } }
    }

    // 文件带有效的 Authenticode 签名、签名证书的组织是 Microsoft Corporation 才算通过。
    // 调用方在核对前就以 FileShare.Read 打开文件并一直拿着到运行结束，核对完到运行之间文件不能被换掉。
    internal static bool IsMicrosoftSigned(string path, out string why) =>
        // 看证书的“组织”（O=）：微软各产品线的签名证书名字不同（如 .NET），组织都是 Microsoft Corporation
        IsSignedBy(path, cert => cert.SubjectName.Decode(X500DistinguishedNameFlags.UseNewLines)
            .Split('\n').Any(part => part.Trim() == "O=Microsoft Corporation"), "微软", out why);

    // 文件带有效的 Authenticode 签名，且签名证书让 accept 认可。who 只用在出错说明里（“签名者不是 who”）。
    internal static bool IsSignedBy(string path, Func<X509Certificate2, bool> accept, string who, out string why)
    {
        int code = VerifyTrust(path);
        if (code != 0) { why = "数字签名无效（0x" + code.ToString("X8") + "）"; return false; }
        try
        {
#pragma warning disable SYSLIB0057
            using var cert = new X509Certificate2(X509Certificate.CreateFromSignedFile(path));
#pragma warning restore SYSLIB0057
            if (!accept(cert)) { why = "签名者不是" + who + "（" + cert.GetNameInfo(X509NameType.SimpleName, false) + "）"; return false; }
        }
        catch (Exception e) { why = "读不出签名者：" + e.Message; return false; }
        why = "";
        return true;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct WINTRUST_FILE_INFO
    {
        public uint cbStruct;
        [MarshalAs(UnmanagedType.LPWStr)] public string pcwszFilePath;
        public nint hFile, pgKnownSubject;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct WINTRUST_DATA
    {
        public uint cbStruct;
        public nint pPolicyCallbackData, pSIPClientData;
        public uint dwUIChoice, fdwRevocationChecks, dwUnionChoice;
        public nint pFile;
        public uint dwStateAction;
        public nint hWVTStateData, pwszURLReference;
        public uint dwProvFlags, dwUIContext;
        public nint pSignatureSettings;
    }

    [DllImport("wintrust.dll", ExactSpelling = true)]
    static extern int WinVerifyTrust(nint hwnd, ref Guid action, ref WINTRUST_DATA data);

    static readonly Guid GENERIC_VERIFY_V2 = new("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");
    const uint WTD_UI_NONE = 2, WTD_REVOKE_NONE = 0, WTD_CHOICE_FILE = 1, WTD_STATEACTION_VERIFY = 1, WTD_STATEACTION_CLOSE = 2;

    static int VerifyTrust(string path)
    {
        var file = new WINTRUST_FILE_INFO { cbStruct = (uint)Marshal.SizeOf<WINTRUST_FILE_INFO>(), pcwszFilePath = path };
        nint pFile = Marshal.AllocHGlobal(Marshal.SizeOf<WINTRUST_FILE_INFO>());
        try
        {
            Marshal.StructureToPtr(file, pFile, false);
            var data = new WINTRUST_DATA
            {
                cbStruct = (uint)Marshal.SizeOf<WINTRUST_DATA>(),
                dwUIChoice = WTD_UI_NONE,
                fdwRevocationChecks = WTD_REVOKE_NONE,
                dwUnionChoice = WTD_CHOICE_FILE,
                pFile = pFile,
                dwStateAction = WTD_STATEACTION_VERIFY,
            };
            var action = GENERIC_VERIFY_V2;
            int result = WinVerifyTrust(-1, ref action, ref data);
            data.dwStateAction = WTD_STATEACTION_CLOSE;
            WinVerifyTrust(-1, ref action, ref data);
            return result;
        }
        finally
        {
            Marshal.DestroyStructure<WINTRUST_FILE_INFO>(pFile);
            Marshal.FreeHGlobal(pFile);
        }
    }
}
