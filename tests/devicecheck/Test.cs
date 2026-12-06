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

namespace BeyondShell {
    static class Log { public static void Write(params object[] args) {} }
    static class BrandDialog {
        public static DialogResult Show(string m,string c,MessageBoxButtons b=0,MessageBoxIcon i=0,MessageBoxDefaultButton d=0,string[] labels=null)=>DialogResult.Cancel;
    }
}
