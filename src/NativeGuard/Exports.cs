using System.Buffers.Binary;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;

namespace BeyondShell;

internal static unsafe class Exports
{
    // Caller owns both spans. Success returns 8 bytes of expiry or 32 bytes of resource digest.
    // A negative return is the negated byte count of the UTF-8 error. Zero means ABI failure.
    [UnmanagedCallersOnly(EntryPoint="bg_authorize_v1", CallConvs=new[] { typeof(CallConvCdecl) })]
    internal static int Authorize(byte* code, int length, int resource, byte* output, int capacity)
    {
        if (output == null || capacity != 512) return 0;
        var dest = new Span<byte>(output,capacity);
        dest.Clear();
        try
        {
            if (code == null || length is < 1 or > 1048576 || (uint)resource > (uint)GuardHashes.Values.Length) return 0;
            var text = new UTF8Encoding(false,true).GetString(new ReadOnlySpan<byte>(code,length));
            return Evaluate(text,License.PublicKeyB64,resource,dest);
        }
        catch { dest.Clear(); return 0; }
    }

    internal static int WriteReason(string reason, Span<byte> dest)
    {
        if (string.IsNullOrEmpty(reason)) reason = "验证失败";
        // Convert stops before a complete Unicode scalar would exceed the ABI buffer.
        Encoding.UTF8.GetEncoder().Convert(reason.AsSpan(), dest, true, out _, out int written, out _);
        return -written;
    }

    internal static int Evaluate(string text,string issuer,int resource, Span<byte> dest)
    {
        dest.Clear();
        var info = License.VerifySigned(text,issuer,out string why);
        if (info == null) return WriteReason(why,dest);
        if (resource == 0)
        {
            BinaryPrimitives.WriteInt64LittleEndian(dest,info.Expiry);
            return 8;
        }
        if ((uint)(resource-1) >= GuardHashes.Values.Length) return 0;
        Convert.FromHexString(GuardHashes.Values[resource-1]).CopyTo(dest);
        return 32;
    }
}
