using BeyondShell;
using static BeyondShell.DeviceCheck;
using Net = BeyondShell.ConnectionWatch;

void Check(State expected, bool active=false,bool complete=true,bool protection=true,long age=0,long quick=1,long full=65535)
{
    if(Assess(active,complete,protection,age,quick,full)!=expected) throw new Exception(expected.ToString());
}
Check(State.Threat,true,false,false);
Check(State.Unknown,complete:false);
Check(State.ProtectionOff,protection:false);
Check(State.Stale,age:8);
Check(State.Unknown,age:-1);
Check(State.ScanDue,quick:65535);
Check(State.NoActiveReport,quick:-1,full:7);
Check(State.NoActiveReport);
Console.WriteLine("PASS device status");
if(args.Contains("--probe")) Console.WriteLine(await Query());
foreach(int radius in new[]{0,10,16,24,32}){
    nint region=BrowserRegion.Create(6,100,810,650,radius);
    try {
        if(region==0 || Contains(region,6,100)!=(radius==0) || Contains(region,809,649)!=(radius==0)
           || Contains(region,409,99) || Contains(region,810,370) || Contains(region,409,650)
           || !Contains(region,409,100) || !Contains(region,809,370) || !Contains(region,409,649))
            throw new Exception("Unexpected native browser bounds, radius "+radius);
    } finally { if(region!=0) DeleteObject(region); }
}
Console.WriteLine("PASS native rounded browser regions");
const string ip="192.0.2.1", role="超级眼管理端";
if(Net.Rate(Net.Samples.First(),"monitor",ip,443,role).Item1!=4 ||
   Net.Rate("abc","monitor","154.82.100.191",443,role).Item1!=3 ||
   Net.Rate("abc","monitor",ip,443,role).Item1!=0 ||
   Net.Rate("","monitor",ip,443,role).Item1!=1 ||
   Net.Rate("abc","monitor",ip,443,null).Item1!=1 ||
   Net.Key("one","abc",ip,443)==Net.Key("one","def",ip,443) ||
   Net.Key("one","abc",ip,443)==Net.Key("two","abc",ip,443) ||
   Net.Key("one","abc",ip,443)==Net.Key("one","abc",ip,80))
    throw new Exception("Unsafe network rule");
foreach(bool v6 in new[]{false,true}){
    var row=new byte[v6?56:24];
    row[v6?48:0]=5;row[v6?52:20]=37;row[v6?44:16]=1;row[v6?45:17]=187;
    var addr=System.Net.IPAddress.Parse(v6?"::ffff:192.0.2.1":ip);
    addr.GetAddressBytes().CopyTo(row,v6?24:12);
    if(Net.Parse(row,v6)!=new Net.Peer(37,ip,443))throw new Exception("TCP decode");
    row[v6?48:0]=2;
    if(Net.Parse(row,v6)!=null)throw new Exception("Listener is not a peer");
}
Console.WriteLine("PASS TCP parsing and network risk priority");
if(args.Contains("--net")){
    var s=await Net.Read();
    Console.WriteLine($"TCP read: partial={s.partial}, rows={s.rows.Length}, hashes pending={s.uncheckedFiles}, risk={s.rows.Count(x=>x.level>=3)}");
}
[System.Runtime.InteropServices.DllImport("gdi32.dll",EntryPoint="PtInRegion")]
static extern bool Contains(nint region,int x,int y);
[System.Runtime.InteropServices.DllImport("gdi32.dll")]
static extern bool DeleteObject(nint region);

namespace BeyondShell {
    static class Log { public static void Write(params object[] args) {} }
    static class BrandDialog {
        public static DialogResult Show(string m,string c,MessageBoxButtons b=0,MessageBoxIcon i=0,MessageBoxDefaultButton d=0,string[] labels=null)=>DialogResult.Cancel;
    }
}
