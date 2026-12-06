using System.Security.Cryptography;
using System.Text;
using BeyondShell;

using var issuer = ECDsa.Create(ECCurve.NamedCurves.nistP256);
string pub = Convert.ToBase64String(issuer.ExportSubjectPublicKeyInfo());
string Encode(byte[] value) => Convert.ToBase64String(value).TrimEnd('=').Replace('+','-').Replace('/','_');
string Token(string payload)
{
    var bytes = Encoding.UTF8.GetBytes(payload);
    return Encode(bytes) + "." + Encode(issuer.SignData(bytes,HashAlgorithmName.SHA256));
}
void Check(bool ok,string caseName) { if (!ok) throw new Exception(caseName); }
string old = Token("1|QQ||0|1");
Check(License.VerifySigned(old,pub,out var oldReason)==null && oldReason.Contains("重新激活"),"reject previously signed generation");
var info = new License.Info { Name="模拟客户",Machine=License.MachineId() };
string current=License.Sign(info,issuer.ExportPkcs8PrivateKey());
Check(License.VerifySigned(current,pub,out _)?.Name==info.Name,"new code activates");
Check(License.VerifySigned(current,pub,out _)!=null,"saved new code remains valid");
Check(License.Verify(current,out _)==null,"unauthorized issuer");
Check(License.VerifySigned(Token("2|QQ|different-machine|0|1"),pub,out _)==null,"machine binding");
Check(License.VerifySigned(Token("2|QQ||1|1"),pub,out _)==null,"expiry");
Check(License.VerifySigned(Token("2|QQ||invalid|1"),pub,out _)==null,"malformed expiry");
Check(License.VerifySigned(Token("2|QQ||0|1").Split('.')[0]+"."+old.Split('.')[1],pub,out _)==null,"unsigned generation edit");
Console.WriteLine("License generation, persistence, tamper, issuer, expiry and binding checks passed.");
