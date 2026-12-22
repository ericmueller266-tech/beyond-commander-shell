using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

namespace BeyondShell;

internal static class GuardClient
{
    static readonly string[] Names = ["bundle-isolated.js","bundle-main.js","signal-desktop.js","signal-desktop-green.js"];
#if BEYOND_NATIVE_GUARD
    const string Library = "BeyondGuard.dll";
    [DllImport(Library, EntryPoint="bg_authorize_v1", ExactSpelling=true, CallingConvention=CallingConvention.Cdecl)]
    static extern unsafe int Authorize(byte* code,int length,int resource,byte* result,int capacity);

    // DllImport caches entry points for the process lifetime. Share a single validated module reference.
    static readonly object LoadGate = new();
    static IntPtr loaded;
    static GuardClient()
    {
        NativeLibrary.SetDllImportResolver(typeof(GuardClient).Assembly, (name,assembly,_) =>
        {
            if (name != Library) return IntPtr.Zero;
            lock (LoadGate)
            {
                if (loaded == IntPtr.Zero) loaded = LoadVerified(assembly);
                return loaded;
            }
        });
    }

    static IntPtr LoadVerified(Assembly assembly)
    {
        var expected=assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .SingleOrDefault(a=>a.Key=="Beyond.Guard.SHA256")?.Value;
        if (string.IsNullOrEmpty(expected)) throw new InvalidDataException("缺少授权组件校验信息");
        string file=Path.Combine(AppContext.BaseDirectory, Library);
        using var input=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read);
        if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(input),Convert.FromHexString(expected)))
            throw new InvalidDataException("授权组件与程序版本不匹配");
        return NativeLibrary.Load(file);
    }

    static unsafe bool Check(string code,int resource, ReadOnlySpan<byte> asset,out string reason)
    {
        reason="授权组件异常，请使用完整安装包修复。";
        if (string.IsNullOrWhiteSpace(code)) { reason="没有授权码"; return false; }
        if (code.Length>1048576) { reason="授权码格式不对"; return false; }
        byte[] token=Encoding.UTF8.GetBytes(code);
        Span<byte> result=stackalloc byte[512];
        try
        {
            int n;
            fixed (byte* p=token, q=result) n=Authorize(p, token.Length, resource, q, result.Length);
            if (n is >= -512 and < 0) { reason=Encoding.UTF8.GetString(result[..(-n)]); return false; }
            if (resource==0 ? n!=8 : n!=32 || !CryptographicOperations.FixedTimeEquals(result[..32],SHA256.HashData(asset)))
                return false;
            reason="";
            return true;
        }
        catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException or
            InvalidOperationException or BadImageFormatException or FormatException or IOException or UnauthorizedAccessException or InvalidDataException)
        { return false; }
        finally
        {
            CryptographicOperations.ZeroMemory(token);
            CryptographicOperations.ZeroMemory(result);
        }
    }

    internal static bool Verify(string code,out string reason) => Check(code,0,default,out reason);
#else
    internal static bool Verify(string code,out string reason) => License.Verify(code,out reason)!=null;
#endif
    static string ReadCode()
    {
        try { return File.ReadAllText(LicenseGate.KeyPath); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return ""; }
    }
    internal static bool Current() => Verify(ReadCode(),out _);
    internal static string ReadAsset(string root,int resource)
    {
        if (resource < 1 || resource > Names.Length) throw new ArgumentOutOfRangeException(nameof(resource));
        var file=Path.Combine(root,"inject",Names[resource-1]);
        byte[] bytes=File.ReadAllBytes(file);
#if BEYOND_NATIVE_GUARD
        if (!Check(ReadCode(),resource,bytes,out string reason)) throw new InvalidDataException(reason);
#endif
        return Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF');
    }
}
