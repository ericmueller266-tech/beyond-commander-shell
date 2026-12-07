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
{
    var now=DateTimeOffset.Now;
    var watch=new DesktopSession();
    foreach(bool remoteLogin in new[]{false,true}){
        var ordinary=DesktopSession.Classify(false,remoteLogin);
        if(ordinary!=(remoteLogin?DesktopSession.Mode.RemoteLogin:DesktopSession.Mode.NoSignal))
            throw new Exception("Remote login classification");
        watch.Update(ordinary,now);
        if(watch.TakeNotice()!=null)throw new Exception("Ordinary session reported as shared");
        watch.Update(DesktopSession.Classify(true,remoteLogin),now);
        if(watch.TakeNotice()!=DesktopSession.SharedMessage)throw new Exception("Missing active sharing notice");
        watch.Update(DesktopSession.Mode.Unavailable,now);
        watch.Update(DesktopSession.Mode.Shared,now);
        if(watch.TakeNotice()!=null)throw new Exception("Repeated notice for uninterrupted sharing");
    }
    watch.Update(DesktopSession.Mode.NoSignal,now);
    watch.Update(DesktopSession.Mode.Shared,now);
    watch.Update(DesktopSession.Mode.NoSignal,now);
    if(watch.TakeNotice(true)!=null || watch.TakeNotice()?.Contains("曾被远程")!=true || watch.TakeNotice()!=null)
        throw new Exception("Sharing during lock must produce one historical notice after unlock");
    Console.WriteLine("PASS desktop sharing, remote login, repeated and ended sessions; Windows reports "+DesktopSession.Read());
}
{
    var consent=new RiskConsent();
    if(consent.Confirm(true,_=>false)||consent.Confirm(true,step=>step==1)||consent.Accepted(true))
        throw new Exception("Cancelled threat confirmation was accepted");
    var prompts=new List<int>();
    if(!consent.Confirm(false,step=>{prompts.Add(step);return true;})||
       !prompts.SequenceEqual([1,2])||consent.Accepted(true))
        throw new Exception("Unverified coverage authorized a confirmed threat");
    prompts.Clear();
    if(!consent.Confirm(true,step=>{prompts.Add(step);return true;})||
       !prompts.SequenceEqual([1,2])||new RiskConsent().Accepted(true))
        throw new Exception("Confirmed threat must require two session-only decisions");
    if(!TrustedUi.IsPage("https://beyond.ui/index.html","index.html")||
       new[]{"https://beyond.ui/other.html","https://beyond.ui:434/index.html","https://example.org/index.html",
       "https://beyond.ui/index.html.extra","http://beyond.ui/index.html"}.Any(url=>TrustedUi.IsPage(url,"index.html")))
        throw new Exception("Untrusted document reached the workbench");
    var assembly=System.Reflection.Emit.AssemblyBuilder.DefineDynamicAssembly(new("UiFixture"),System.Reflection.Emit.AssemblyBuilderAccess.Run);
    var ctor=typeof(System.Reflection.AssemblyMetadataAttribute).GetConstructor([typeof(string),typeof(string)]);
    string dir=Directory.CreateTempSubdirectory("CommanderUiFixture-").FullName;
    try{
        foreach(var name in new[]{"index.html","menu.html","app.js"}){
            byte[] bytes=System.Text.Encoding.UTF8.GetBytes(name);
            File.WriteAllBytes(Path.Combine(dir,name),bytes);
            assembly.SetCustomAttribute(new System.Reflection.Emit.CustomAttributeBuilder(ctor,
                ["Beyond.Ui/"+name,Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes))]));
        }
        TrustedUi.Verify(dir,assembly);
        File.WriteAllText(Path.Combine(dir,"app.js"),"changed fixture");
        try{TrustedUi.Verify(dir,assembly);throw new Exception("Modified UI accepted");}catch(InvalidDataException){}
        File.Delete(Path.Combine(dir,"app.js"));
        try{TrustedUi.Verify(dir,assembly);throw new Exception("Missing UI accepted");}catch(FileNotFoundException){}
    }finally{Directory.Delete(dir,true);}
    Console.WriteLine("PASS session risk confirmations and UI integrity");
}
{
    var file=Path.GetTempFileName();
    var data=Guid.NewGuid().ToByteArray();
    var digest=Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(data));
    try{
        File.WriteAllBytes(file,data);
        Net.Samples.Add(digest);
        var r=new SecurityReport();
        r.Add("section","test");r.Add("file",file);r.Add("file",file);
        r.Add("file",@"\\invalid\share\x.exe");r.Add("count","3,0");
        int alarms=0;
        r.CheckFiles(default,_=>{},()=>alarms++);
        if(!r.high||!r.partial||alarms!=1||r.checkedFiles!=1||r.Detail(false).Contains(file))
            throw new Exception("Risk, deduplication or privacy regression");
        if(!r.StartupSummary().Contains("立即断网")||!r.StartupSummary().Contains(digest))
            throw new Exception("Startup summary hid the confirmed threat or its evidence");
    }finally{Net.Samples.Remove(digest);File.Delete(file);}
    var psi=SecurityInventory.StartInfo();
    psi.ArgumentList[4]=SecurityInventory.Script[..SecurityInventory.Script.IndexOf("beginPart '运行进程'",StringComparison.Ordinal)] + """

        beginPart 'fixture'
        item '"C:\example name.exe" -flag' $true
        item 'C:\Tools\powershell.exe' $false '-NoLogo -NoProfile -File "C:\demo folder\task.ps1" ignored'
        item 'pwsh -File C:\demo\startup.ps1' $true
        item 'C:\Tools\pwsh.exe' $false '-Command "example -File C:\private\inline.ps1"'
        item 'C:\Tools\pwsh.exe' $false '-File \\example.invalid\share\remote.ps1'
        donePart
        Read-CommanderEventLog 'missing fixture' 'BeyondCommander-NoSuchFixtureChannel' 'EventID=1' $false
        beginPart 'after missing channel'
        item 'C:\test\remaining.exe' $false
        donePart
        """;
    using var process=System.Diagnostics.Process.Start(psi);
    var stdout=await process.StandardOutput.ReadToEndAsync();
    await process.WaitForExitAsync();
    if(process.ExitCode!=0)throw new Exception("PowerShell fixture failed");
    var parsed=new SecurityReport();
    foreach(var line in stdout.Split('\n',StringSplitOptions.RemoveEmptyEntries)){
        var fields=line.TrimEnd('\r').Split('|',2);
        parsed.Add(fields[0],System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(fields[1])));
    }
    if(!parsed.files.Keys.ToHashSet(StringComparer.OrdinalIgnoreCase).SetEquals([
        @"C:\example name.exe",@"C:\Tools\powershell.exe",@"C:\Tools\pwsh.exe",
        @"C:\demo folder\task.ps1",@"C:\demo\startup.ps1",@"C:\test\remaining.exe"])||
        parsed.parts["missing fixture"].limit==null||!parsed.partial||parsed.warnings.Count!=0)
        throw new Exception("PowerShell path extraction or missing log handling failed");
    parsed.SetProtection(State.Unknown);
    if(!parsed.Summary.Contains("无法确认"))throw new Exception("Unknown protection not disclosed");
    if(!parsed.StartupSummary().Contains("missing fixture")||!parsed.StartupSummary().Contains("未能读取"))
        throw new Exception("Startup summary hid incomplete checks or unavailable protection");
    parsed.SetProtection(State.ProtectionOff);
    if(!parsed.Summary.Contains("未开启"))throw new Exception("Inactive protection not disclosed");
    foreach(var state in new[]{State.Unknown,State.ProtectionOff}){
        parsed.SetProtection(state,true);
        if(!parsed.Summary.Contains("安全中心报告防护正常")||!parsed.partial||parsed.AdmissionIssue==null||
            parsed.Detail().Contains("请管理员确认本机有可用的杀毒软件"))
            throw new Exception("Incorrect alternate protection or incomplete inventory guidance");
        parsed.high=true;
        if(!parsed.Summary.StartsWith("高风险"))throw new Exception("Alternate protection hid a confirmed threat");
        parsed.high=false;
    }
    var persistence=new SecurityReport();
    foreach(var group in new[]{"运行进程","计划任务"}){
        persistence.Add("section",group);
        persistence.Add("file",@"C:\Users\demo\Temp\both.exe");
        persistence.Add("file",@"C:\Users\demo\TempFiles\elsewhere.exe");
        persistence.Add("file",@"C:\Users\demo\Temp\..\elsewhere.exe");
        persistence.Add("file",group=="运行进程"?@"C:\Users\demo\Temp\running.exe":@"C:\Users\demo\Temp\task.exe");
    }
    persistence.ReviewTemporaryPrograms(@"C:\Users\demo\Temp");
    if(persistence.warnings.Count!=1||!persistence.warnings[0].Contains("both.exe")||
        persistence.high||persistence.Detail(false).Contains("both.exe"))
        throw new Exception("Unexpected temporary program finding");
    Console.WriteLine("PASS safety report and PowerShell fixture");
}
if(args.Contains("--inventory")){
    var r=new SecurityReport();
    await SecurityInventory.Collect(r.Add,CancellationToken.None);
    if(r.parts.Count!=8||r.parts.Values.Any(x=>!x.complete)||r.files.Count==0||
       r.parts["运行进程"].inspected==0||r.parts["服务、服务 DLL 与驱动"].inspected==0)
        throw new Exception("Windows inventory incomplete");
    Console.WriteLine($"PASS Windows inventory: {r.parts.Count} categories, {r.files.Count} unique candidates");
}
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
