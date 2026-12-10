$ErrorActionPreference='Stop'
$src=Get-Content (Join-Path $PSScriptRoot '../src/Core/Core.V_Main.cs') -Raw
$a=$src.IndexOf('    static Mutex singleInstance;')
$b=$src.IndexOf('    [DllImport',$a)
$segment=$src.Substring($a,$b-$a).Replace('Local\BeyondCommanderShell','Local\BeyondFixture-'+[Guid]::NewGuid().ToString('N'))
$segment=[regex]::Replace($segment,'(MessageBox|BrandDialog)\.Show\([^\n]+\);','throw new Exception("handoff timeout");')
$fixture=@'
using System;
using System.Threading;
public static class TestSingleton {
 BODY
 public static void Check() {
   using var old = new Mutex(true, ClosingEvent.Replace("-Closing",""));
   // The secondary launch arrives before the owner starts listening.
   bool claimed = true;
   var normal = new Thread(()=>{ claimed=claimInstance(); });
   normal.Start();normal.Join();
   using var show = EventWaitHandle.OpenExisting(SHOW_EVENT);
   if(claimed||!show.WaitOne(500))throw new Exception("existing owner did not receive activation");
   markClosing();
   var started=new ManualResetEventSlim(false);
   var waiter=new Thread(()=>{started.Set();claimed=claimInstance();if(claimed)singleInstance.ReleaseMutex();});
   waiter.Start();started.Wait();
   if(waiter.Join(500))throw new Exception("request lost while previous owner was closing");
   old.ReleaseMutex();
   if(!waiter.Join(2000)||!claimed)throw new Exception("new window never obtained mutex");
 }
}
'@
Add-Type -TypeDefinition ($fixture.Replace(' BODY',$segment)) -IgnoreWarnings
[TestSingleton]::Check()
Write-Output 'PASS active instance restore, closing instance waits, new process claims released mutex'
