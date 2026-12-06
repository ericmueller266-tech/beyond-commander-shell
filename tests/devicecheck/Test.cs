using BeyondShell;
using static BeyondShell.DeviceCheck;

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
