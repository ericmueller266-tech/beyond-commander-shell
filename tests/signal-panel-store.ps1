# Signal 面板读写账号 / 运行记录文件的测试：坏文件、全 0 字节（断电没写完）、空文件、用完好副本恢复。
# 直接取 SignalPanel.ps1 里的函数来测（不启动面板），在 Windows PowerShell 5.1 上跑（和面板运行环境一样）。
param([string]$PreparedPanel)
$ErrorActionPreference = 'Stop'
$panel = if ($PreparedPanel) { (Resolve-Path -LiteralPath $PreparedPanel).Path } else { (Resolve-Path 'payload/Signal-web/SignalPanel.ps1').Path }
$tokens = $null; $parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($panel, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw ('SignalPanel.ps1 has syntax errors: ' + (($parseErrors | ForEach-Object { $_.Message }) -join '; ')) }
$names = 'Write-Log', 'Read-JsonList', 'Read-LastGoodAccounts', 'Restore-Accounts', 'Write-AtomicText', 'Write-JsonList', 'Acquire-AccountsLock', 'Save-Accounts', 'Get-Accounts', 'Get-Runtime'
if ($PreparedPanel) { $names += 'Test-SignalProfileDir', 'Test-SignalBridgeData', 'New-Account', 'As-Int', 'Assert-AccountPorts' }
$defs = @($ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $names -contains $n.Name }, $true))
foreach ($name in $names) { if (-not ($defs | Where-Object { $_.Name -eq $name })) { throw "SignalPanel.ps1 no longer defines $name" } }
foreach ($d in $defs) { . ([scriptblock]::Create($d.Extent.Text)) }

$base = Join-Path ([IO.Path]::GetTempPath()) ('bt-panel-store-' + [Guid]::NewGuid().ToString('N'))
$DataRoot = Join-Path $base 'SignalData'
$storage = Join-Path $base 'signalwebapp'
$ConfigPath = Join-Path $storage 'accounts.json'
$RuntimePath = Join-Path $storage 'runtime.json'
$LogPath = Join-Path $storage 'panel.log'
New-Item -ItemType Directory -Force -Path $storage, (Join-Path $DataRoot 'Account2'), (Join-Path $DataRoot 'Account3') | Out-Null
$script:fails = 0
function Check($ok, $name) { if ($ok) { Write-Host "PASS $name" } else { Write-Host "FAIL $name"; $script:fails++ } }
function Zero($path, $n) { [IO.File]::WriteAllBytes($path, (New-Object byte[] $n)) }
function Broken($path) { @(Get-ChildItem -LiteralPath (Split-Path $path) -Filter ((Split-Path -Leaf $path) + '.broken-*')) }
function LogText { if (Test-Path -LiteralPath $LogPath) { [IO.File]::ReadAllText($LogPath) } else { '' } }
function Acct($name, $web, $cdp, $dir) { [pscustomobject]@{ name = $name; dataDir = $dir; webPort = $web; cdpPort = $cdp; showWindow = $false; autoStart = $true; note = '备注'; proxy = '' } }
$two = @((Acct 'Account2' 7802 9302 (Join-Path $DataRoot 'Account2')), (Acct 'Account3' 7803 9303 (Join-Path $DataRoot 'Account3')))

try {
    # 1. runtime.json 全是 0 字节（客户电脑上“无效的 JSON 基元”就是这种）：当作空的、改写成 []、备份一份、记日志
    Zero $RuntimePath 96
    $r = @(Get-Runtime)
    Check ($r.Count -eq 0) 'zero-filled runtime.json reads as empty'
    Check ((([IO.File]::ReadAllText($RuntimePath)).Trim()) -eq '[]') 'zero-filled runtime.json rewritten as []'
    Check ((Broken $RuntimePath).Count -eq 1) 'zero-filled runtime.json backed up once'
    Check ((LogText) -match 'runtime\.json 内容损坏') 'runtime corruption logged'

    # 2. runtime.json 是别的乱码
    [IO.File]::WriteAllText($RuntimePath, '<html>oops</html>')
    Check (@(Get-Runtime).Count -eq 0) 'garbage runtime.json reads as empty'
    Check ((([IO.File]::ReadAllText($RuntimePath)).Trim()) -eq '[]') 'garbage runtime.json rewritten'
    if ($PreparedPanel) { Check (@(Broken $RuntimePath).Count -eq 2) 'two corrupt files keep separate backups' }

    # 3. 完好的 accounts.json：照常读；旧版没有完好副本 → 第一次读成功时补一份
    Write-JsonList $ConfigPath $two
    $a = @(Get-Accounts)
    Check ($a.Count -eq 2 -and $a[0].name -eq 'Account2' -and $a[1].note -eq '备注') 'valid accounts.json reads'
    Check (Test-Path -LiteralPath ($ConfigPath + '.last-good')) 'last-good copy seeded on first good read'

    # 4. accounts.json 全是 0 字节：用完好副本恢复，并写回主文件
    Zero $ConfigPath 300
    $a = @(Get-Accounts)
    Check ($a.Count -eq 2 -and $a[1].name -eq 'Account3') 'zero-filled accounts.json restored from last-good'
    $back = @(([IO.File]::ReadAllText($ConfigPath)) | ConvertFrom-Json)
    if ($back.Count -eq 1 -and $back[0] -is [System.Array]) { $back = @($back[0]) }
    Check ($back.Count -eq 2) 'restored accounts written back to accounts.json'
    Check ((LogText) -match '完好副本恢复') 'accounts restore logged'

    # 5. accounts.json 变成空文件（0 字节）：同样恢复，不当成“没有账号”
    [IO.File]::WriteAllBytes($ConfigPath, (New-Object byte[] 0))
    Check (@(Get-Accounts).Count -eq 2) 'empty accounts.json restored from last-good'

    if ($PreparedPanel) {
        Remove-Item -LiteralPath $ConfigPath
        Check (@(Get-Accounts).Count -eq 2 -and (Test-Path -LiteralPath $ConfigPath)) 'missing primary restored from backup'
        foreach ($bad in 'null','{}','[null]') {
            [IO.File]::WriteAllText($ConfigPath,$bad)
            Check (@(Get-Accounts).Count -eq 2) "invalid account rows recovered: $bad"
        }
        $rejected = $false
        try { Save-Accounts @([pscustomobject]@{name='Incomplete'}) } catch { $rejected = $true }
        Check ($rejected -and @(Get-Accounts).Count -eq 2) 'invalid edit preserves accounts'
        $ledger = Join-Path $storage 'deleted-accounts.json'
        Write-JsonList $ledger $two
        Remove-Item -LiteralPath $ConfigPath
        $rejected = $false
        try { Get-Accounts | Out-Null } catch { $rejected = $true }
        Check ($rejected -and !(Test-Path -LiteralPath $ConfigPath)) 'retired accounts not restored from old backup'
        Remove-Item -LiteralPath $ledger
        Write-JsonList ($ConfigPath + '.last-good') @($two[0],$two[0])
        $rejected = $false
        try { Get-Accounts | Out-Null } catch { $rejected = $true }
        Check ($rejected -and !(Test-Path -LiteralPath $ConfigPath)) 'duplicate identities in a backup stop recovery'
        foreach ($field in 'cdpPort','webPort') {
            $duplicate = @($two[0],$two[1].PSObject.Copy())
            $duplicate[1].$field = $two[0].$field
            Save-Accounts $two
            $copy = $ConfigPath + '.last-good'
            $original = [IO.File]::ReadAllText($ConfigPath)
            $originalCopy = [IO.File]::ReadAllText($copy)
            $rejected = $false
            try { Save-Accounts $duplicate } catch { $rejected = $true }
            Check ($rejected -and [IO.File]::ReadAllText($ConfigPath) -ceq $original -and [IO.File]::ReadAllText($copy) -ceq $originalCopy) "prepared panel rejects duplicate $field save"
            Save-Accounts $two
            Write-JsonList $ConfigPath $duplicate
            $badMain = [IO.File]::ReadAllText($ConfigPath)
            $rejected = $false
            try { Get-Accounts | Out-Null } catch { $rejected = $true }
            Check ($rejected -and [IO.File]::ReadAllText($ConfigPath) -ceq $badMain -and [IO.File]::ReadAllText($copy) -ceq $originalCopy) "prepared panel rejects duplicate $field primary"
            Remove-Item -LiteralPath $ConfigPath
            Write-JsonList $copy $duplicate
            $badCopy = [IO.File]::ReadAllText($copy)
            $rejected = $false
            try { Get-Accounts | Out-Null } catch { $rejected = $true }
            Check ($rejected -and !(Test-Path -LiteralPath $ConfigPath) -and [IO.File]::ReadAllText($copy) -ceq $badCopy) "prepared panel rejects duplicate $field recovery"
        }
        $nested=$two[1].PSObject.Copy()
        $nested.dataDir=Join-Path $two[0].dataDir 'nested'
        foreach ($rows in @(@($two[0],$nested),@($nested,$two[0]))) {
            Save-Accounts $two
            $rejected=$false
            try { Save-Accounts $rows } catch { $rejected=$true }
            Check ($rejected -and @(Get-Accounts)[1].name -eq 'Account3') 'prepared panel refuses nested directory edit'
            Write-JsonList $ConfigPath $rows
            $rejected=$false
            try { Get-Accounts | Out-Null } catch { $rejected=$true }
            Check $rejected 'prepared panel refuses nested directory read'
        }
        foreach ($bom in $false,$true) {
            Save-Accounts $two
            $copy = $ConfigPath + '.last-good'
            $utf = [Text.UTF8Encoding]::new($bom)
            $good = [IO.File]::ReadAllBytes($copy)
            $json = [Text.Encoding]::UTF8.GetString($good).Replace('备注','sample')
            [byte[]]$bad = $utf.GetPreamble() + $utf.GetBytes($json)
            $offset = [Text.Encoding]::ASCII.GetString($bad).IndexOf('sample')
            if ($offset -lt 0) { throw 'missing fixture label' }
            $bad[$offset] = 255
            [IO.File]::WriteAllBytes($ConfigPath,$bad)
            $rejected=$false
            try {
                $accounts=@(Get-Accounts)
                $accounts[1].note='changed'
                Save-Accounts $accounts
            } catch { $rejected=$true }
            Check ($rejected -and [Convert]::ToBase64String([IO.File]::ReadAllBytes($ConfigPath)) -ceq [Convert]::ToBase64String($bad) -and
                [Convert]::ToBase64String([IO.File]::ReadAllBytes($copy)) -ceq [Convert]::ToBase64String($good)) "prepared panel encoding preserves primary and backup BOM=$bom"
            Remove-Item -LiteralPath $ConfigPath
            [IO.File]::WriteAllBytes($copy,$bad)
            $rejected=$false
            try { Get-Accounts | Out-Null } catch { $rejected=$true }
            Check ($rejected -and !(Test-Path -LiteralPath $ConfigPath)) "prepared panel encoding rejects bad backup BOM=$bom"
            if (Test-Path -LiteralPath $ConfigPath) { Remove-Item -LiteralPath $ConfigPath }
            [byte[]]$bytes = $utf.GetPreamble() + $good
            [IO.File]::WriteAllBytes($copy,$bytes)
            Check (@(Get-Accounts)[0].note -eq '备注') "prepared panel encoding valid retry BOM=$bom"
            [byte[]]$trailing = $bytes + @(0xe5)
            [IO.File]::WriteAllBytes($ConfigPath,$trailing)
            $blocked = $false
            try { Get-Accounts | Out-Null } catch { $blocked=$true }
            Check ($blocked -and [Convert]::ToBase64String([IO.File]::ReadAllBytes($ConfigPath)) -ceq [Convert]::ToBase64String($trailing)) "prepared panel encoding rejects incomplete suffix BOM=$bom"
            $text = $utf.GetString($bytes)
            $at = $text.IndexOf('备注')
            if ($at -lt 1) { throw 'missing split character fixture' }
            $cut = $utf.GetByteCount($text.Substring(0,$at))
            [byte[]]$piece = $bytes[0..$cut]
            [byte[]]$other = $piece.Clone()
            $other[$cut-1] = 32
            [IO.File]::WriteAllBytes($ConfigPath,$other)
            $blocked = $false
            try { Get-Accounts | Out-Null } catch { $blocked=$true }
            Check ($blocked -and [Convert]::ToBase64String([IO.File]::ReadAllBytes($ConfigPath)) -ceq [Convert]::ToBase64String($other)) "prepared panel encoding rejects different prefix BOM=$bom"
            [IO.File]::WriteAllBytes($ConfigPath,$piece)
            $restored = @(Get-Accounts)
            $kept = @(Broken $ConfigPath | Where-Object { [Convert]::ToBase64String([IO.File]::ReadAllBytes($_.FullName)) -ceq [Convert]::ToBase64String($piece) })
            Check ($restored.Count -eq 2 -and $restored[0].note -eq '备注' -and
                $kept.Count -gt 0 -and @(Get-Accounts)[1].name -eq 'Account3' -and
                [Convert]::ToBase64String([IO.File]::ReadAllBytes($copy)) -ceq [Convert]::ToBase64String($bytes)) "prepared panel encoding restores matching split prefix BOM=$bom"
        }
        Save-Accounts @()
        Check (@(Get-Accounts).Count -eq 0) 'intentional empty account list is still readable'
        $Root = $storage
        $PanelPort = 7790
        $number = 9223
        foreach ($folder in 'signalwebapp-main\contacts-v1','signalwebapp-main\notes-v2','translation-vault','transcription-data\results','lan-data') {
            $location = Join-Path $Root "$folder\$number"
            New-Item -ItemType Directory -Force -Path $location | Out-Null
            Check (Test-SignalBridgeData $number) "prepared panel reserves $folder"
            $number++
        }
        Check (!(Test-SignalBridgeData $number)) 'unclaimed account number remains available'
        $newName = New-Account -DesktopOnly
        $added = @(Get-Accounts)
        Check ($added.Count -eq 1 -and $added[0].name -eq $newName -and $added[0].cdpPort -ge $number) 'prepared panel excludes retained bridge data'
    }

    # 6. 只有一个账号：保存、弄坏、恢复后仍是一个账号（PowerShell 会把单元素数组拆开）
    Save-Accounts @($two[0])
    Zero $ConfigPath 120
    $a = @(Get-Accounts)
    Check ($a.Count -eq 1 -and $a[0].name -eq 'Account2') 'single-account last-good restore'

    # 7. 完好副本里的数据目录不在当前数据目录下（迁移过存储位置）：不能用它恢复，报出文件名
    Write-JsonList ($ConfigPath + '.last-good') @((Acct 'Account9' 7809 9309 'C:\Elsewhere\Account9'))
    Zero $ConfigPath 120
    $msg = ''
    try { Get-Accounts | Out-Null } catch { $msg = $_.Exception.Message }
    Check ($msg -match 'accounts\.json 内容损坏' -and $msg -match '\.broken-') 'stale last-good rejected; error names the file'
    # 同一个坏文件反复读：只备份一次
    $before = (Broken $ConfigPath).Count
    foreach ($i in 1..3) { try { Get-Accounts | Out-Null } catch { } }
    Check ((Broken $ConfigPath).Count -eq $before) 'same broken file is backed up only once'

    # 8. 写文件：内容完全一致、UTF-8 无 BOM、替换已有文件、不留临时文件
    $f = Join-Path $storage 'atomic.json'
    Write-AtomicText $f '{"a":"中文"}'
    Write-AtomicText $f '{"b":"第二次"}'
    $bytes = [IO.File]::ReadAllBytes($f)
    Check (($bytes[0] -ne 0xEF) -and ([Text.Encoding]::UTF8.GetString($bytes) -eq '{"b":"第二次"}')) 'atomic write: exact UTF-8 content, no BOM, replaces'
    # 注意：Windows 的通配符 atomic.json.* 也会匹配 atomic.json 本身，要排除掉
    $left = @(Get-ChildItem -LiteralPath $storage | Where-Object { $_.Name -like 'atomic.json?*' -and $_.Name -ne 'atomic.json' } | ForEach-Object { $_.Name })
    Check ($left.Count -eq 0) ('atomic write leaves no temp files ' + ($left -join ','))
}
catch {
    Write-Host "FAIL panel fixture line=$($_.InvocationInfo.ScriptLineNumber) type=$($_.Exception.GetType().Name) cause=$($_.Exception.GetBaseException().GetType().Name)"
    throw
}
finally { Remove-Item -LiteralPath $base -Recurse -Force -ErrorAction SilentlyContinue }
if ($script:fails) { throw "$($script:fails) Signal panel store test(s) failed" }
Write-Host 'ALL PASS'
