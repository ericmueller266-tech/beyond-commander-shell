using System.Reflection;
using System.Reflection.PortableExecutable;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using BeyondShell;

static void Check(bool ok, string message)
{
    if (!ok) throw new Exception(message);
    Console.WriteLine("PASS " + message);
}

static unsafe void CheckAssets(delegate* unmanaged[Cdecl]<int,byte*,int,int> verify, string root)
{
    string[] names = ["bundle-isolated.js","bundle-main.js","signal-desktop.js","signal-desktop-green.js"];
    Check(verify(1, null, 1) == 0, "null input rejected");
    for (int i = 0; i < names.Length; i++)
    {
        var bytes = File.ReadAllBytes(Path.Combine(root, names[i]));
        int id = i + 1;
        Check(bytes.Length > 1 && Convert.ToHexString(SHA256.HashData(bytes)).Equals(GuardHashes.Values[i], StringComparison.OrdinalIgnoreCase), "manifest " + names[i]);
        fixed (byte* p = bytes)
        {
            Check(verify(id, p, bytes.Length) == 1, "original " + names[i]);
            foreach (int other in new[] { int.MinValue, -1, 0, 1, 2, 3, 4, 5, int.MaxValue })
                if (id != other && verify(other, p, bytes.Length) != 0) throw new Exception("wrong resource accepted: " + other);
            foreach (int length in new[] { int.MinValue, -1, 0, bytes.Length - 1, 16 * 1024 * 1024 + 1, int.MaxValue })
                if (verify(id, p, length) != 0) throw new Exception("wrong size accepted: " + length);
            foreach (int index in new[] { 0, bytes.Length / 2, bytes.Length - 1 })
            {
                bytes[index] ^= 1;
                if (verify(id, p, bytes.Length) != 0) throw new Exception("modified content accepted: " + names[i]);
                bytes[index] ^= 1;
            }
            Check(verify(id, p, bytes.Length) == 1, "wrong resource, size and mutations rejected, intact file still works " + names[i]);
        }
    }
}

var root = args.Length > 2 ? args[2] : "payload/resources/app/patch/inject";
bool native = args.Length > 0 && args[0] != "--managed";
unsafe
{
    CheckAssets(&Exports.VerifyAsset, root);
    if (native)
    {
        string dll = Path.GetFullPath(args[0]);
        using var pe = new PEReader(File.OpenRead(dll));
        Check(!pe.HasMetadata && pe.PEHeaders.CorHeader == null && pe.PEHeaders.CoffHeader.Machine == Machine.Amd64, "native AMD64 guard without CLR metadata");
        var handle = NativeLibrary.Load(dll);
        Check(!NativeLibrary.TryGetExport(handle, "bg_authorize_v1", out _), "retired activation export absent");
        CheckAssets((delegate* unmanaged[Cdecl]<int,byte*,int,int>)NativeLibrary.GetExport(handle, "bg_verify_asset_v2"), root);
    }
}
if (args.Length > 1)
{
    if (native)
    {
        var shell = Assembly.LoadFile(Path.GetFullPath(args[1]));
        var guard = shell.GetType("BeyondShell.GuardClient", true)!;
        Check(guard.GetMethod("VerifyAsset", BindingFlags.NonPublic | BindingFlags.Static) != null, "single-file host uses the native guard");
        foreach (var name in new[] { "License", "LicenseGate", "ActivationForm" })
            Check(shell.GetType("BeyondShell." + name) == null, "no retired " + name + " in published host");
        var expected = shell.GetCustomAttributes<AssemblyMetadataAttribute>().Single(a => a.Key == "Beyond.Guard.SHA256").Value;
        Check(expected == Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(args[0]))), "guard identity pinned to host");
    }
    using var pe = new PEReader(File.OpenRead(args[1]));
    Check(!pe.ReadDebugDirectory().Any(d => d.Type is DebugDirectoryEntryType.CodeView or DebugDirectoryEntryType.EmbeddedPortablePdb), "Release assembly has no embedded PDB or CodeView");
}
