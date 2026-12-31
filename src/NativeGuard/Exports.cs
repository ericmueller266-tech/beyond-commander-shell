using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace BeyondShell;

internal static class Exports
{
    // 只校验宿主实际将解码的字节。资源编号与构建清单一一对应，不能互换。
    [UnmanagedCallersOnly(EntryPoint="bg_verify_asset_v2", CallConvs=new[] { typeof(CallConvCdecl) })]
    internal static unsafe int VerifyAsset(int resource, byte* data, int length)
    {
        try
        {
            if (resource < 1 || resource > GuardHashes.Values.Length || data == null ||
                length <= 0 || length > 16 * 1024 * 1024) return 0;
            var expected = Convert.FromHexString(GuardHashes.Values[resource - 1]);
            var actual = SHA256.HashData(new ReadOnlySpan<byte>(data, length));
            return CryptographicOperations.FixedTimeEquals(expected, actual) ? 1 : 0;
        }
        catch (Exception) { return 0; } // 异常不可跨越原生边界。
    }
}
