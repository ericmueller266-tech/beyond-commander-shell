$ErrorActionPreference='Stop'
$panelFile=if($args.Count){$args[0]}else{'payload/Signal-web/SignalPanel.ps1'}
$fixture=[IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ('beyond-tray-'+[guid]::NewGuid().ToString('N'))))
$path=Join-Path $fixture.FullName 'SignalPanel.ps1'
try {
    Copy-Item -LiteralPath $panelFile -Destination $path
    & "$PSScriptRoot/../installer/Update-SignalTrayTiming.ps1" -PanelPath $path
    $first=(Get-FileHash -LiteralPath $path).Hash
    & "$PSScriptRoot/../installer/Update-SignalTrayTiming.ps1" -PanelPath $path
    if ($first -ne (Get-FileHash -LiteralPath $path).Hash) { throw 'Repeated tray update changed the panel again' }
    $src=[IO.File]::ReadAllText($path)
} finally { if ([IO.File]::Exists($path)) { [IO.File]::Delete($path) }; $fixture.Delete() }
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($src,[ref]$null,[ref]$errors)
if($errors){throw $errors[0]}
foreach($name in 'Test-SignalProcess','Get-AccountNumber','Remove-AccountTray','Update-AccountTrays'){
    $definition=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
    . ([scriptblock]::Create($definition.Extent.Text))
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$compile = $ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' -and $n.Extent.Text.Contains('class AccountTrayBadge')},$true)
if (!$compile) { throw 'Native account badge implementation missing' }
. ([scriptblock]::Create($compile.Extent.Text))
$script:accountTrays=@{}
$script:accounts=@(4,40|ForEach-Object { [pscustomobject]@{name="Account$_";dataDir="C:\Test Data\Account$_"} })
function Get-Accounts { $script:accounts }
function Get-Process { param($Name,$ErrorAction)
    foreach($p in $script:procs){$item=[pscustomobject]@{Id=$p.ProcessId};$item|Add-Member ScriptMethod Dispose {}; $item}
}
function Get-CimInstance { param($ClassName,$Filter,$ErrorAction) $script:procs }
function Write-Log($message){throw $message}
function Proc($id,$argsLine){[pscustomobject]@{Name='Signal.exe';ProcessId=$id;CommandLine=$argsLine}}
function Tick { $script:trayNextPaint=$script:trayNextCheck=[datetime]::MinValue; Update-AccountTrays }
$script:procs=@((Proc 104 'Signal.exe --user-data-dir="C:\Test Data\Account4"'),
    (Proc 140 'Signal.exe --user-data-dir="C:\Test Data\Account40"'),
    (Proc 204 'Signal.exe --type=renderer --user-data-dir="C:\Test Data\Account4"'),
    (Proc 444 'Signal.exe --user-data-dir="C:\Test Data\Account444"'))
Tick
if($accountTrays.Count){throw 'unmanaged tray has a badge'}
$leases=@(104,140,304|ForEach-Object{[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,"Local\BeyondShell.Signal.$_")})
Tick
if($accountTrays.Count -ne 2 -or $accountTrays.Account4.ProcessId -ne 104 -or $accountTrays.Account40.Number -ne '40'){throw 'wrong mapping'}
$retired=$accountTrays.Account4.Badge
$script:procs=@($script:procs|Where-Object ProcessId -ne 104);Tick
if(!$retired.IsDisposed -or $accountTrays.ContainsKey('Account4') -or $accountTrays.Account40.Badge.IsDisposed){throw 'incorrect cleanup'}
$script:procs+=Proc 304 'Signal.exe --user-data-dir="C:\Test Data\Account4"';Tick
if($accountTrays.Account4.ProcessId -ne 304){throw 'failed rebinding'}
$from=$src.IndexOf('public sealed class SignalTrayPresenter');$to=$src.IndexOf('# ---- Lifecycle bound',$from)
if($src.Substring($from,$to-$from) -match 'NotifyIcon\s*$|Add_MouseClick|Start-Process|http://|NIM_ADD'){throw 'account tray owns a launcher'}
'PASS: two desktops, profile prefix collisions, renderer exclusion, account exit and restart.'
# 托盘图标画编号：未读数从 Signal 日志里读最后一次；图标是彩色圆底 + 编号，有未读时右上角是红点
$logDir=[IO.Directory]::CreateDirectory((Join-Path ([IO.Path]::GetTempPath()) ('beyond-tray-log-'+[guid]::NewGuid().ToString('N'))))
try {
    $log=Join-Path $logDir.FullName 'main.log'
    [IO.File]::WriteAllText($log,'{"msg":"System tray service: setting unread count to 3"}'+"`n"+'{"msg":"other"}'+"`n"+'{"msg":"System tray service: setting unread count to 12"}'+"`n")
    if([AccountTrayIcon]::LastUnread($log) -ne 12){throw 'unread count not read from the Signal log'}
    [IO.File]::WriteAllText($log,'{"msg":"started"}')
    if([AccountTrayIcon]::LastUnread($log) -ne -1){throw 'missing unread count must stay unknown'}
} finally { $logDir.Delete($true) }
$plain=[AccountTrayIcon]::Draw('4',0,24); $alert=[AccountTrayIcon]::Draw('4',5,24)
try {
    # 图标：Signal 官方图标（测试里没有 Signal，用退回的蓝色圆底）+ 右下角深色编号标签；有未读时右上角红点
    $edge=$plain.GetPixel(2,12)
    if($plain.Width -ne 24 -or $edge.A -lt 200 -or $edge.B -lt 180 -or $edge.R -gt 120){throw 'account icon base is missing'}
    $tag=$plain.GetPixel(12,17)
    if($tag.A -lt 200 -or $tag.R -gt 90 -or $tag.B -gt 120){throw 'account number tag missing in the bottom-right corner'}
    $corner=$alert.GetPixel(19,4)
    if($corner.R -lt 200 -or $corner.G -gt 90){throw 'unread dot missing'}
    if($plain.GetPixel(19,4).R -gt 150 -and $plain.GetPixel(19,4).G -lt 90){throw 'unread dot drawn without unread messages'}
    $official=New-Object System.Drawing.Bitmap 32,32
    $og=[System.Drawing.Graphics]::FromImage($official); $og.Clear([System.Drawing.Color]::FromArgb(255,0,200,0)); $og.Dispose()
    $withBase=[AccountTrayIcon]::Draw('4',0,24,$official)
    if($withBase.GetPixel(4,4).G -lt 180 -or $withBase.GetPixel(4,4).R -gt 60){throw 'official Signal icon is not used as the base'}
    $withBase.Dispose(); $official.Dispose()
} finally { $plain.Dispose(); $alert.Dispose() }
'PASS: tray icon (official Signal icon + number tag, unread dot from the Signal log)'
foreach($lease in $leases){$lease.Dispose()}
Tick
if($accountTrays.Count){throw 'released badge still present'}
foreach($name in @($script:accountTrays.Keys)){Remove-AccountTray $name}
[SignalTrayPresenter]::Shutdown()
$probe=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'signal-tray-timing.cs'))
$presenter=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../installer/SignalTrayPresenter.cs'))
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ($probe.Replace('/* production presenter */',$presenter))
[SignalTrayFixture.Regression]::Run()
