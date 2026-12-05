$ErrorActionPreference = 'Stop'
$path = (Resolve-Path 'payload/Signal-web/SignalPanel.ps1').Path
$tokens = $null; $errorsFound = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errorsFound)
if ($errorsFound.Count) { throw ($errorsFound -join '; ') }
$names = 'Get-AccountNumber','Remove-AccountTray','Update-AccountTrays','As-Int'
foreach ($f in $ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $names -contains $n.Name},$true)) {
    . ([scriptblock]::Create($f.Extent.Text))
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$compile = $ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' -and $n.Extent.Text.Contains('class SignalAccountBadge')},$true)
. ([scriptblock]::Create($compile.Extent.Text))
$accountTrays = @{}
$brandTrayIcon = New-Object Drawing.Icon -ArgumentList (Resolve-Path 'payload/Signal-web/bt-tray.ico').Path
$node = Start-Process node.exe -ArgumentList '-e "setInterval(()=>{},10000)"' -WindowStyle Hidden -PassThru
$rows = @('Account2','Account13')
function Get-Accounts { foreach($name in $rows){ [pscustomobject]@{name=$name;note='test';webPort=7701} } }
function Get-Runtime { foreach($name in $rows){ [pscustomobject]@{name=$name;bridgePid=$node.Id} } }
function Write-Log($msg) { throw $msg }
try {
    $trayNextCheck = [datetime]::MinValue
    Update-AccountTrays
    if ($accountTrays.Count -ne 2 -or !$accountTrays['Account2'].Visible -or $accountTrays['Account13'].Text -notmatch '#13' -or $accountTrays['Account13'].Tag -ne 'Account13') { throw 'Account badges not mapped correctly' }
    $rows = @('Account13')
    $trayNextCheck = [datetime]::MinValue
    Update-AccountTrays
    if ($accountTrays.Count -ne 1 -or $accountTrays.ContainsKey('Account2')) { throw 'Stopped account still has a tray entry' }
} finally {
    foreach($name in @($accountTrays.Keys)){ Remove-AccountTray $name }
    $brandTrayIcon.Dispose()
    Stop-Process -Id $node.Id -ErrorAction SilentlyContinue
}
