$ErrorActionPreference='Stop'
$asm=[Reflection.Assembly]::LoadFrom((Resolve-Path ./bin/Release/net8.0-windows/win-x64/BeyondShell.dll))
$pt=$asm.GetType('BeyondShell.Pin')
$compose=$asm.GetType('BeyondShell.PinnedTabs').GetMethod('Compose')
$pool=[Activator]::CreateInstance([System.Collections.Generic.List`1].MakeGenericType($pt))
$pin=[Activator]::CreateInstance($pt)
$pin.id='p'
$pin.url='https://example.org/chat?id=1'
$pin.lastUrl='https://example.org/chat?id=2'
$pin.target='old'
$pool.Add($pin)
$bound=[Collections.Generic.HashSet[string]]::new()
function Test-PinRestore($urls,$expected,$size){
$pages=[Collections.Generic.List[System.Text.Json.Nodes.JsonObject]]::new()
foreach($url in $urls){$pages.Add([System.Text.Json.Nodes.JsonNode]::Parse((@{url=$url;id="tab$($pages.Count)"}|ConvertTo-Json)))}
$rows=$compose.Invoke($null,@($pool,$pages,[Action]{},$bound))
if([string]$rows[0]['id'] -ne $expected -or $rows.Count -ne $size){throw "unexpected result $rows"}
Write-Output "PASS target=$expected count=$size"
}
Test-PinRestore @('https://example.org/chat?id=3') '' 2
Test-PinRestore @($pin.url,$pin.url) '' 3
Test-PinRestore @($pin.url,$pin.lastUrl) 'tab1' 2
Test-PinRestore @($pin.url) '' 2
$bound.Clear()
Test-PinRestore @($pin.url) '' 2
$start=$asm.GetType('BeyondShell.PinnedTabs').GetMethod('StartUrl')
$pin.lastUrl='https://other.example.org/chat?itemId=a%2Bb#thread'
if($start.Invoke($null,@($pin)) -ne $pin.lastUrl){throw 'lost final URL'}
foreach($bad in @('about:blank','javascript:void(0)','https://user:pass@example.org','')){
  $pin.lastUrl=$bad
  if($start.Invoke($null,@($pin)) -ne $pin.url){throw 'unsafe startup URL'}
}
$pin.lastUrl=$pin.url
Test-PinRestore @($pin.url) 'tab0' 1
Test-PinRestore @($pin.url,$pin.url) 'tab0' 2
$folder=Join-Path ([IO.Path]::GetTempPath()) ('CommanderCheck-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($folder)|Out-Null
try{
  $config=Join-Path $folder 'config.json'
  $type=$asm.GetType('BeyondShell.Config')
  $load=$type.GetMethod('Load')
  [IO.File]::WriteAllText($config,'{"groups":[],"sidebarOrder":{},"lastOpen":["chrome:local"],"future":17}')
  $obj=$load.Invoke($null,@([string]$config))
  $pin.id=[Guid]::NewGuid().ToString()
  $last='https://example.net/conversation?item=A%2BB&view=chat#msg-31'
  $pin.target='tab0'
  $bound.Clear()
  Test-PinRestore @($last) 'tab0' 1
  Test-PinRestore @('about:blank') 'tab0' 1
  foreach($browser in 'chrome','ads','bit'){ $obj.pinnedTabs[$browser+':local']=$pool }
  $body=$type.GetMethod('Serialize').Invoke($obj,@())
  [IO.File]::WriteAllText($config,$body)
  $restart=$load.Invoke($null,@([string]$config))
  foreach($browser in 'chrome','ads','bit'){
    $restoredPin=$restart.pinnedTabs[$browser+':local'][0]
    if($start.Invoke($null,@($restoredPin)) -cne $last){throw "lost $browser pin after restart"}
  }
  Write-Output 'PASS chrome, ads and bit restore query and fragment after config round trip'
  if(($body|ConvertFrom-Json).future -ne 17){throw 'lost unknown config field'}
  [IO.File]::WriteAllText($config+'.bak',$body)
  [IO.File]::WriteAllText($config,'[]')
  $restored=$load.Invoke($null,@([string]$config))
  if($restored.lastOpen[0] -ne 'chrome:local' -or !(Get-ChildItem $folder -Filter '*.unreadable-*')){throw 'bad configuration recovery'}
  [IO.File]::WriteAllText($config,'{')
  [IO.File]::WriteAllText($config+'.bak','broken')
  $snapshot=Join-Path $folder 'backups/daily/2026-01-01'
  [IO.Directory]::CreateDirectory($snapshot)|Out-Null
  [IO.File]::WriteAllText((Join-Path $snapshot 'config.json'),$body)
  if($load.Invoke($null,@([string]$config)).lastOpen[0] -ne 'chrome:local'){throw 'daily config recovery failed'}
  Write-Output 'PASS schema, unknown fields, malformed primary, fallback and daily snapshot'
}finally{
  if((Split-Path $folder -Leaf) -match '^CommanderCheck-[a-f0-9]{32}$' -and (Split-Path $folder -Parent) -eq [IO.Path]::GetTempPath().TrimEnd([IO.Path]::DirectorySeparatorChar)){Remove-Item -LiteralPath $folder -Recurse -Force}
}
$errors=$null
[void][Management.Automation.Language.Parser]::ParseFile((Resolve-Path installer/Restore-Previous.ps1),[ref]$null,[ref]$errors)
if($errors){throw $errors[0]}