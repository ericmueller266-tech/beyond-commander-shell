using System.Diagnostics;
using System.Text;

namespace BeyondShell;

// Constant program built into the executable. No commands, paths or switches from IPC.
// No elevation, policy override, network requests, profile, or user module imports.
internal static class SecurityInventory
{
    internal const string Script = """
    $ErrorActionPreference='Stop'
    $PSModuleAutoLoadingPreference='None'
    $enc=[Text.Encoding]::UTF8
    function emit($kind,$value) {
      [Console]::WriteLine($kind+'|'+[Convert]::ToBase64String($enc.GetBytes([string]$value)))
    }
    function beginPart($name) {
      $script:n=0;$script:miss=0
      $script:seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
      emit 'section' $name
    }
    function donePart { emit 'count' ([string]$script:n+','+$script:miss) }
    function candidate($path) {
      $path=$path.Trim([char]34)
      if($path.StartsWith('\??\')){$path=$path.Substring(4)}
      if($path -match '^\\SystemRoot\\'){$path=[Environment]::GetFolderPath('Windows')+$path.Substring(11)}
      if($path -match '^system32\\'){$path=[IO.Path]::Combine([Environment]::GetFolderPath('Windows'),$path)}
      if($path -notmatch '^[A-Za-z]:\\[^:\r\n"]+\.(exe|sys|dll|com|scr|ps1|bat|cmd|vbs|js)$' -or $path.Length -gt 2048){$script:miss++;return}
      if($script:seen.Add($path)){emit 'file' $path}
    }
    function item($raw,$command,$parameters='') {
      $script:n++
      $path=[Environment]::ExpandEnvironmentVariables([string]$raw).Trim()
      if ($command -and $path -match '^(?:"([^"]+)"|((?:powershell|pwsh)(?:\.exe)?|.+?\.(?:exe|sys|dll|com|scr|ps1|cmd|bat|vbs|js)))(?:\s+([\s\S]*))?$') {
        $parameters=$Matches[3]
        $path=if($Matches[1]){$Matches[1]}else{$Matches[2]}
      }
      candidate $path
      if($parameters -and $path.Trim([char]34) -match '(?:^|\\)(?:powershell|pwsh)(?:\.exe)?$'){
        # Read only a literal -File operand. Never expand expressions, execute or print arguments.
        if($parameters -match '^\s*(?:(?:-(?:NoProfile|NonInteractive|NoLogo|STA|MTA)\s+)|(?:-(?:ExecutionPolicy|WindowStyle)\s+(?:\w+|"\w+")\s+))*-File\s+(?:"([^"]+)"|([^\s"]+))(?:\s|$)'){
          $operand=if($Matches[1]){$Matches[1]}else{$Matches[2]}
          if($operand -match '\.ps1$'){candidate ([Environment]::ExpandEnvironmentVariables($operand))}else{$script:miss++}
        }else{$script:miss++}
      }
    }
    function Read-CommanderEventLog($name,$channel,$events,$rdp){
      beginPart $name
      try {
        $cfg=[Diagnostics.Eventing.Reader.EventLogConfiguration]::new($channel)
        if(!$cfg.IsEnabled){$script:miss++;emit 'limit' '日志已停用，停用期间缺少记录。'}
        $cfg.Dispose()
        $q=[Diagnostics.Eventing.Reader.EventLogQuery]::new($channel,[Diagnostics.Eventing.Reader.PathType]::LogName,('*[System[('+ $events +') and TimeCreated[timediff(@SystemTime)<=604800000]]]'))
        $q.ReverseDirection=$true
        $reader=[Diagnostics.Eventing.Reader.EventLogReader]::new($q)
        try {
          while($evt=$reader.ReadEvent()){
            try{
              if($script:n -ge 200){$script:miss++;break}
              $script:n++
              $extra=''
              if($rdp) {
                $xml=[xml]$evt.ToXml()
                $address=[string]$xml.Event.UserData.EventXML.Address
                if($address -eq 'LOCAL'){continue}
                $ip=$null
                if(![Net.IPAddress]::TryParse($address,[ref]$ip)){$script:miss++;continue}
                if([Net.IPAddress]::IsLoopback($ip)){continue}
                $extra=$ip.ToString()
              } elseif($evt.Id -eq 1116) {
                $xml=[xml]$evt.ToXml()
                foreach($entry in $xml.Event.EventData.Data){
                  if($entry.Name -eq 'Threat Name'){$extra=$entry.InnerText;break}
                }
              }
              emit 'event' ($evt.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss')+' #'+$evt.Id+' '+$extra)
            }finally{$evt.Dispose()}
          }
        }finally{$reader.Dispose()}
      }catch{$script:miss++;emit 'limit' '无法读取此日志，请核实日志组件和读取权限。'}
      donePart
    }
    beginPart '运行进程'
    $procs=@()
    $processListRead=$false
    try{$procs=[Diagnostics.Process]::GetProcesses();$processListRead=$true}
    catch{$script:miss++;emit 'limit' '无法读取进程列表。'}
    foreach($p in $procs){try{item $p.MainModule.FileName $false}catch{$script:miss++}}
    donePart
    beginPart '注册表启动项与启动目录'
    foreach($root in @([Microsoft.Win32.Registry]::CurrentUser,[Microsoft.Win32.Registry]::LocalMachine)){
      foreach($branch in @('SOFTWARE\','SOFTWARE\WOW6432Node\')){
        foreach($name in @('Run','RunOnce','Policies\Explorer\Run')){
          try{
            $k=$root.OpenSubKey($branch+'Microsoft\Windows\CurrentVersion\'+$name)
            if($k){try{foreach($v in $k.GetValueNames()){item ($k.GetValue($v)) $true}}finally{$k.Dispose()}}
          }catch{$script:miss++}
        }
      }
    }
    foreach($folder in @('Startup','CommonStartup')){
      try{
        $dir=[Environment]::GetFolderPath($folder,[Environment+SpecialFolderOption]::DoNotVerify)
        if($dir -notmatch '^[a-z]:\\' -or [IO.DriveInfo]::new($dir.Substring(0,3)).DriveType -ne 'Fixed'){throw 'skip'}
        $part=[IO.DirectoryInfo]::new($dir)
        while($part){if(([IO.File]::GetAttributes($part.FullName) -band 1024) -ne 0){throw 'skip'};$part=$part.Parent}
        foreach($f in [IO.Directory]::EnumerateFiles($dir)){
          if([IO.Path]::GetFileName($f) -ne 'desktop.ini'){item $f $false}
        }
      }catch [IO.DirectoryNotFoundException]{}catch [IO.FileNotFoundException]{}
      catch{$script:miss++;emit 'limit' '无法完整读取启动目录。'}
    }
    donePart
    beginPart '计划任务'
    function tasks($folder){
      try{
        foreach($task in $folder.GetTasks(1)){
          try{foreach($a in $task.Definition.Actions){if($a.Type -eq 0){item $a.Path $false $a.Arguments}else{$script:miss++}}}catch{$script:miss++}
        }
        foreach($sub in $folder.GetFolders(0)){tasks $sub}
      }catch{$script:miss++;emit 'limit' '无法完整枚举计划任务目录。'}
    }
    try{
      $sched=[Activator]::CreateInstance([type]::GetTypeFromProgID('Schedule.Service'))
      $sched.Connect()
      tasks ($sched.GetFolder('\'))
    }catch{$script:miss++;emit 'limit' '无法读取计划任务服务。'}
    donePart
    beginPart '服务、服务 DLL 与驱动'
    try{
      $services=[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Services')
      foreach($name in $services.GetSubKeyNames()){
        try{
          $k=$services.OpenSubKey($name)
          try{
            $path=$k.GetValue('ImagePath')
            if($path){item $path $true}
            $sub=$k.OpenSubKey('Parameters')
            if($sub){try{$dll=$sub.GetValue('ServiceDll');if($dll){item $dll $false}}finally{$sub.Dispose()}}
          }finally{$k.Dispose()}
        }catch{$script:miss++}
      }
      $services.Dispose()
    }catch{$script:miss++}
    donePart
    Read-CommanderEventLog 'Defender 告警与实时防护关闭' 'Microsoft-Windows-Windows Defender/Operational' 'EventID=1116 or EventID=1118 or EventID=1119 or EventID=5001' $false
    Read-CommanderEventLog '远程桌面登录与重连' 'Microsoft-Windows-TerminalServices-LocalSessionManager/Operational' 'EventID=21 or EventID=25' $true
    Read-CommanderEventLog '新装服务与系统日志清除' 'System' 'EventID=7045 or EventID=104' $false
    beginPart '已加载模块'
    if(!$processListRead){$script:miss++;emit 'limit' '无法取得进程列表以核对模块。'}
    foreach($p in $procs){
      try{foreach($module in $p.Modules){
        if(!$script:seen.Contains($module.FileName)){item $module.FileName $false}
      }}catch{$script:miss++}finally{$p.Dispose()}
    }
    donePart
    emit 'end' '1'
    """;

    internal static ProcessStartInfo StartInfo()
    {
        var system=Environment.SystemDirectory;
        var dir=Path.Combine(system,@"WindowsPowerShell\v1.0");
        var psi=new ProcessStartInfo(Path.Combine(dir,"powershell.exe")){
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=dir,
            RedirectStandardOutput=true,RedirectStandardError=true,RedirectStandardInput=true
        };
        foreach(var arg in new[]{"-NoLogo","-NoProfile","-NonInteractive","-Command",Script})psi.ArgumentList.Add(arg);
        psi.Environment["PSModulePath"]=Path.Combine(dir,"Modules");
        psi.Environment["PATH"]=system+";"+dir;
        return psi;
    }
    internal static async Task Collect(Action<string,string> receive,CancellationToken token)
    {
        using var child=Process.Start(StartInfo()) ?? throw new IOException();
        child.StandardInput.Close();
        using var limit=CancellationTokenSource.CreateLinkedTokenSource(token);
        limit.CancelAfter(TimeSpan.FromSeconds(60));
        var cancel=limit.Token;
        using var interrupt=cancel.Register(()=>{try{if(!child.HasExited)child.Kill();}catch{}});
        // Drain errors without displaying raw command data or blocking stdout.
        var errors=child.StandardError.BaseStream.CopyToAsync(Stream.Null,cancel);
        try{
            bool ended=false;
            int length=0;
            while(await child.StandardOutput.ReadLineAsync(cancel) is string line){
                int at=line.IndexOf('|');
                if(at<1||line.Length>16384||(length+=line.Length)>16000000)throw new InvalidDataException();
                var value=Encoding.UTF8.GetString(Convert.FromBase64String(line[(at+1)..]));
                if(line[..at]=="end")ended=value=="1";
                else receive(line[..at],value);
            }
            await child.WaitForExitAsync(cancel);
            await errors;
            if(!ended||child.ExitCode!=0)throw new IOException();
        }finally{
            try{if(!child.HasExited)child.Kill();}catch{}
            limit.Cancel();
        }
    }
}
