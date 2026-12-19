using System.Reflection.PortableExecutable;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using BeyondShell;

static void Check(bool pass,string label)
{
    if (!pass) throw new InvalidOperationException(label);
    Console.WriteLine("PASS "+label);
}
using var issuer=ECDsa.Create(ECCurve.NamedCurves.nistP256);
string pub=Convert.ToBase64String(issuer.ExportSubjectPublicKeyInfo());
string Sign(string machine,long expiry)
{
    byte[] privateBytes=issuer.ExportPkcs8PrivateKey();
    try { return License.Sign(new License.Info{Name="offline fixture",Machine=machine,Expiry=expiry},privateBytes); }
    finally { CryptographicOperations.ZeroMemory(privateBytes); }
}
var valid=Sign(License.MachineId(),0);
var expired=Sign("",1);
var different=Sign("not-this-computer",0);
byte[] output=new byte[512];
var strictUtf8=new UTF8Encoding(false,true);
foreach (var (message,expected) in new[]{
    ("授权到期","授权到期"),
    (new string('a',512),new string('a',512)),
    (new string('a',513),new string('a',512)),
    (new string('错',200),new string('错',170)),
    (new string('a',508)+"😀x",new string('a',508)+"😀"),
    (new string('a',509)+"😀x",new string('a',509))
})
{
    var n=Exports.WriteReason(message,output);
    Check(n is >=-512 and <0 && strictUtf8.GetString(output,0,-n)==expected,"UTF-8 error prefix "+(-n)+" bytes");
}
Check(Exports.Evaluate(valid,pub,0,output)==8 && BitConverter.ToInt64(output)==0,"V2 signed machine-bound perpetual license");
Check(Exports.Evaluate(Sign("",DateTimeOffset.UtcNow.ToUnixTimeSeconds()+3600),pub,0,output)==8,"V2 timed unbound license");
for(int id=1;id<=4;id++)
{
    Check(Exports.Evaluate(valid,pub,id,output)==32 &&
          Convert.ToHexString(output,0,32).Equals(GuardHashes.Values[id-1],StringComparison.OrdinalIgnoreCase),"manifest "+id);
    foreach (var denied in new[]{"",expired,different,valid+"!",valid[..^9]})
        if(Exports.Evaluate(denied,pub,id,output)>=0)throw new Exception("Invalid license accepted");
}
Check(Exports.Evaluate(valid,pub,5,output)==0 && output.All(b=>b==0),"unknown resource cleared");
unsafe
{
    delegate* unmanaged[Cdecl]<byte*,int,int,byte*,int,int> call=&Exports.Authorize;
    if(args.Length>0 && args[0]!="--managed")
    {
        string dll=Path.GetFullPath(args[0]);
        using var pe=new PEReader(File.OpenRead(dll));
        Check(!pe.HasMetadata && pe.PEHeaders.CorHeader==null && pe.PEHeaders.CoffHeader.Machine==Machine.Amd64,"native AMD64 guard without CLR metadata");
        var handle=NativeLibrary.Load(dll);
        call=(delegate* unmanaged[Cdecl]<byte*,int,int,byte*,int,int>)NativeLibrary.GetExport(handle,"bg_authorize_v1");
    }
    var bytes=Encoding.UTF8.GetBytes(valid);
    fixed(byte* p=bytes,r=output)
    {
        Check(call(null,0,1,r,512)==0 && call(p,bytes.Length,1,r,20)==0,"ABI invalid inputs rejected");
        for(int id=0;id<=4;id++)
            Check(call(p,bytes.Length,id,r,512)<0,"untrusted issuer denied without activation UI "+id);
    }
    CryptographicOperations.ZeroMemory(bytes);
}
if(args.Length>1)
{
    if (args[0]!="--managed")
    {
        var shell=System.Reflection.Assembly.LoadFile(Path.GetFullPath(args[1]));
        Check(shell.GetType("BeyondShell.GuardClient",true)!.GetMethod("Authorize",System.Reflection.BindingFlags.NonPublic|System.Reflection.BindingFlags.Static)!=null &&
              shell.GetType("BeyondShell.License",true)!.GetMethod("Verify")==null,"single-file host uses the native guard");
        var expected=shell.GetCustomAttributes(typeof(System.Reflection.AssemblyMetadataAttribute),false)
            .Cast<System.Reflection.AssemblyMetadataAttribute>().Single(a=>a.Key=="Beyond.Guard.SHA256").Value;
        Check(expected==Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(args[0]))),"guard identity pinned to host");
        string[] names=["bundle-isolated.js","bundle-main.js","signal-desktop.js","signal-desktop-green.js"];
        for(int i=0;i<names.Length;i++)
        {
            var bytes=File.ReadAllBytes(Path.Combine(args[2],names[i]));
            Check(Convert.ToHexString(SHA256.HashData(bytes)).Equals(GuardHashes.Values[i],StringComparison.OrdinalIgnoreCase),"staged "+names[i]);
        }
    }
    using var pe=new PEReader(File.OpenRead(args[1]));
    Check(!pe.ReadDebugDirectory().Any(d=>d.Type is DebugDirectoryEntryType.CodeView or DebugDirectoryEntryType.EmbeddedPortablePdb),"Release assembly has no embedded PDB or CodeView");
}
CryptographicOperations.ZeroMemory(output);
