# Beyond Translator Signal integration v4.9. Loaded by SignalPanel.ps1.
function ConvertTo-BTPart([string]$value) {
    return [Uri]::EscapeDataString($value).Replace('%21','!').Replace('%27',"'").Replace('%28','(').Replace('%29',')').Replace('%2A','*').Replace('%7E','~')
}
function Get-BTWorkspace($value) {
    if (-not $value -or $value.profileId -isnot [string] -or $value.partitionId -isnot [string] -or $value.identityId -isnot [string] -or
        $value.profileId.Length -lt 1 -or $value.profileId.Length -gt 256 -or $value.partitionId.Length -gt 256 -or $value.identityId.Length -gt 256) { throw '工作区信息无效，请从翻译器工作台进入 Signal。' }
    $scope = 'bt49:' + (ConvertTo-BTPart $value.profileId) + ':' + (ConvertTo-BTPart $value.partitionId)
    if ($value.scope -cne $scope) { throw '工作区标识不匹配，未更改账号。' }
    $label = [string]$value.label
    if ($label.Length -gt 120) { $label = $label.Substring(0,120) }
    return [pscustomobject]@{ version=1; scope=$scope; profileId=$value.profileId; identityId=$value.identityId; partitionId=$value.partitionId; label=$label }
}
function Get-BTBound($workspace) {
    $found = @(Get-Accounts | Where-Object { $_.btWorkspace -and $_.btWorkspace.scope -ceq $workspace.scope })
    if ($found.Count -gt 1) { throw '当前工作区关联了多个账号，请在账号管理中检查；未自动切换账号。' }
    if ($found.Count -eq 1) {
        if ($found[0].btWorkspace.profileId -cne $workspace.profileId -or $found[0].btWorkspace.partitionId -cne $workspace.partitionId) { throw '账号工作区记录不一致。' }
        return $found[0]
    }
    return $null
}
function Get-BTWorkspaceView($workspace) {
    $account = Get-BTBound $workspace
    $row = $null
    if ($account) {
        $status = Get-BridgeStatus $account
        $row = [pscustomobject]@{ name=$account.name; url="http://127.0.0.1:$($account.webPort)"; note=[string]$account.note;
            autoStart=[bool]$account.autoStart; showWindow=[bool]$account.showWindow; status=$status;
            starting=($script:pending -contains $account.name); error=[string]$script:accountErrors[$account.name] }
    }
    $available = @(Get-Accounts | Where-Object { -not $_.btWorkspace } | ForEach-Object {
        [pscustomobject]@{ name=$_.name; note=[string]$_.note; url="http://127.0.0.1:$($_.webPort)"; dataDir=[string]$_.dataDir }
    })
    $node = Find-Node
    return [pscustomobject]@{ workspace=$workspace; account=$row; available=$available; signalReady=[bool](Find-Signal);
        nodeReady=[bool]$node; nodeDiagnostic=[string]$script:nodeDiagnostic; bridgeReady=(Test-BridgeReady); bridgeError=[string]$script:bridgeError }
}
function Invoke-BTWorkspace($body) {
    $workspace = Get-BTWorkspace $body.workspace
    $account = Get-BTBound $workspace
    switch -CaseSensitive ([string]$body.op) {
        'resolve' { }
        'create' {
            # Repeated requests after a lost response resolve the same persisted binding.
            if (-not $account) { $name = New-Account $workspace; $account = Get-BTBound $workspace }
        }
        'bind' {
            if ($account -and $account.name -cne [string]$body.name) { throw '当前工作区已有账号，未覆盖原关联。' }
            if (-not $account) {
                $items = @(Get-Accounts)
                $target = @($items | Where-Object { $_.name -ceq [string]$body.name })
                if ($target.Count -ne 1 -or $target[0].btWorkspace) { throw '账号不存在或已属于其他工作区。' }
                $account = $target[0]
                if ($body.legacy -and ($body.legacy.name -cne $account.name -or $body.legacy.url.TrimEnd('/') -cne "http://127.0.0.1:$($account.webPort)" -or $body.legacy.dataDir -cne $account.dataDir)) { throw '旧账号记录与当前配置不同，未自动迁移。请手动核对后选择。' }
                $account | Add-Member -Force -NotePropertyName btWorkspace -NotePropertyValue $workspace
                if ($account.PSObject.Properties.Name -notcontains 'autoStart') { $account | Add-Member -NotePropertyName autoStart -NotePropertyValue $true }
                Save-Accounts $items
            }
        }
        'start' {
            if (-not $account) { throw '当前工作区还没有 Signal 账号。' }
            if ((Get-BridgeStatus $account) -notin @('ready','linking') -and $script:pending -notcontains $account.name) {
                [void]$script:accountErrors.Remove([string]$account.name)
                $script:startQueue += [string]$account.name
                Update-StartPending
            }
        }
        'stop' { if ($account) { Stop-One $account.name } }
        'settings' {
            if (-not $account -or $body.autoStart -isnot [bool]) { throw '账号设置无效。' }
            $items = @(Get-Accounts)
            foreach ($item in $items) { if ($item.name -ceq $account.name) { $item | Add-Member -Force -NotePropertyName autoStart -NotePropertyValue $body.autoStart } }
            Save-Accounts $items
        }
        default { throw '未知的工作区请求。' }
    }
    return Get-BTWorkspaceView $workspace
}
function Open-BTSignalManager {
    $appRoot = Split-Path $Here -Parent
    $exe = Join-Path $appRoot 'Application\wavebox.exe'
    if (-not (Test-Path -LiteralPath $exe)) { Write-Log 'translator executable not found'; return }
    $profile = Join-Path $env:LOCALAPPDATA 'BeyondTranslator-Test\User Data'
    if ($env:BT_PROFILE) { $profile = $env:BT_PROFILE }
    Start-Process -FilePath $exe -ArgumentList @('--no-first-run','--no-default-browser-check',('--user-data-dir="' + $profile + '"'),'http://127.0.0.1:7790/?manage=1')
}
function Send-BTSignalAsset($res, [string]$name) {
    $types = @{ 'bt-signal.html'='text/html; charset=utf-8'; 'bt-signal.js'='text/javascript; charset=utf-8';
        'bt-signal.css'='text/css; charset=utf-8'; 'bt-logo.png'='image/png' }
    if (-not $types.ContainsKey($name)) { throw '资源不存在' }
    $bytes = [IO.File]::ReadAllBytes((Join-Path $Here $name))
    $res.StatusCode=200; $res.ContentType=$types[$name]
    $res.OutputStream.Write($bytes,0,$bytes.Length); $res.Close()
}
