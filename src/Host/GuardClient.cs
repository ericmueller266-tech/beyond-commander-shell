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
    [DllImport(Library, EntryPoint="bg_verify_asset_v2", ExactSpelling=true, CallingConvention=CallingConvention.Cdecl)]
    static extern unsafe int VerifyAsset(int resource,byte* data,int length);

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
        if (string.IsNullOrEmpty(expected)) throw new InvalidDataException("缺少文件校验组件校验信息");
        string file=Path.Combine(AppContext.BaseDirectory, Library);
        using var input=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read);
        if (!CryptographicOperations.FixedTimeEquals(SHA256.HashData(input),Convert.FromHexString(expected)))
            throw new InvalidDataException("文件校验组件与程序版本不匹配");
        return NativeLibrary.Load(file);
    }

#endif

    internal static string ReadAsset(string root,int resource)
    {
        if (resource < 1 || resource > Names.Length) throw new ArgumentOutOfRangeException(nameof(resource));
        var file=Path.Combine(root,"inject",Names[resource-1]);
        byte[] bytes=File.ReadAllBytes(file);
        if (bytes.Length == 0) throw new InvalidDataException("聊天组件为空。");
#if BEYOND_NATIVE_GUARD
        unsafe
        {
            fixed (byte* p = bytes)
                if (VerifyAsset(resource, p, bytes.Length) != 1)
                    throw new InvalidDataException("聊天组件校验失败，请使用完整安装包修复。");
        }
#endif
        return Encoding.UTF8.GetString(bytes).TrimStart('\uFEFF');
    }
}
