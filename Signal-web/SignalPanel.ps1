param([string]$WorkerAccount = "", [string]$WorkerResult = "", [switch]$SkipAutoStart)
# Signal account panel. Runs hidden. Failures are written to panel.log and a dialog.
$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}

try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$PanelPort = 7790
$script:BeyondExtensionOrigins = @('chrome-extension://ckimpoegidoklmlkmkccfmbdmfigmgfm', 'chrome-extension://cpkfemlfalbifibiffapobllbcekbgmc')
$panelInstanceMutex = $null
$panelInstanceOwned = $false
if (-not $WorkerAccount) {
    $panelInstanceMutex = New-Object System.Threading.Mutex($false, 'Local\SignalWebPanel_7790')
    try { $panelInstanceOwned = $panelInstanceMutex.WaitOne(0) }
    catch [System.Threading.AbandonedMutexException] { $panelInstanceOwned = $true }
    if (-not $panelInstanceOwned) { $panelInstanceMutex.Dispose(); exit 0 }
}
$PanelScript = $MyInvocation.MyCommand.Path
$panelFileHash = if ($panelInstanceOwned) { (Get-FileHash -LiteralPath $PanelScript -Algorithm SHA256).Hash }
$Here = Split-Path -Parent $PanelScript
$HtmlPath = Join-Path $Here 'panel.html'
$PanelTokenPath = Join-Path $env:LOCALAPPDATA 'SignalWebPanel\panel-token'
if ($panelInstanceOwned) {
    $tokenBytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($tokenBytes) } finally { $rng.Dispose() }
    $script:PanelToken = [Convert]::ToBase64String($tokenBytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    New-Item -ItemType Directory -Force -Path (Split-Path $PanelTokenPath) | Out-Null
    [IO.File]::WriteAllText($PanelTokenPath, $script:PanelToken, [Text.Encoding]::ASCII)
}
$StoragePointer = Join-Path $env:LOCALAPPDATA 'SignalWebPanel\storage-location.json'
$Root = Join-Path $env:USERPROFILE 'signalwebapp'
$DataRoot = Join-Path $env:USERPROFILE 'SignalData'
try {
    if (Test-Path -LiteralPath ($StoragePointer + '.migration-lock')) { throw '数据迁移尚未结束或上次迁移被中断。请勿启动账号，先检查迁移结果。' }
    if (Test-Path -LiteralPath $StoragePointer) {
        $location = Get-Content -Raw -Encoding UTF8 -LiteralPath $StoragePointer | ConvertFrom-Json
        if ($location.version -ne 1 -or -not $location.root -or -not $location.dataRoot) { throw '存储位置配置无效，未回退到旧目录。' }
        foreach ($dir in @([string]$location.root, [string]$location.dataRoot)) {
            if ($dir -notmatch '^[A-Za-z]:\\' -or -not (Test-Path -LiteralPath $dir -PathType Container)) { throw ('数据磁盘或目录不可用：' + $dir + '。请接好磁盘后再启动。') }
        }
        $Root = [string]$location.root
        $DataRoot = [string]$location.dataRoot
    }
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, '出海指挥舱 · Signal 数据位置') | Out-Null
    exit 1
}
$Work = Join-Path $Root 'signalwebapp-main' 
$ConfigPath = Join-Path $Root 'accounts.json'
$RuntimePath = Join-Path $Root 'runtime.json'
$SettingsPath = Join-Path $Root 'panel-settings.json'
$LogPath = Join-Path $Root 'panel.log'
New-Item -ItemType Directory -Force -Path $Root, $DataRoot | Out-Null

function Write-Log($msg) {
    $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $LogPath -Value $line -Encoding UTF8
}
function Show-Fail($msg) {
    Write-Log $msg
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($msg, '出海指挥舱 · Signal') | Out-Null
}

try {
    if (-not (Test-Path $HtmlPath)) { throw "Signal 账号面板缺少文件（panel.html），请重新运行出海指挥舱安装包修复。" }

    # 读 JSON 列表（accounts.json / runtime.json）。文件坏了不能只报“无效的 JSON 基元”：
    # 说清楚是哪个文件；runtime.json 只是运行记录，直接重建；accounts.json 用上次保存的完好副本恢复。
    function Read-JsonList($path) {
        if (-not (Test-Path -LiteralPath $path)) { return @() }
        $raw = Get-Content -Raw -Encoding UTF8 -LiteralPath $path
        if (-not $raw -or -not $raw.Trim()) {
            # accounts.json 正常保存时至少是 []：变成空文件只会是写到一半断电，用完好副本恢复
            if ($path -eq $ConfigPath) {
                $good = Read-LastGoodAccounts
                if ($null -ne $good -and @($good).Count -gt 0) {
                    Write-Log ('accounts.json 是空文件，用上次保存的完好副本恢复 ' + @($good).Count + ' 个账号')
                    Restore-Accounts $good
                    return @($good)
                }
            }
            return @()
        }
        $why = ''
        $data = $null
        # 断电 / 强制关机时没写完的文件常常是“长度对、内容全是 0 字节”
        if (-not $raw.Trim([char[]]@([char]0, ' ', "`t", "`r", "`n"))) { $why = '文件内容全是空字节（通常是断电或强制关机时没写完）' }
        else {
            try { $data = $raw | ConvertFrom-Json } catch { $why = $_.Exception.Message }
        }
        if ($why) {
            $leaf = Split-Path -Leaf $path
            # 同一个坏文件只备份、只记日志一次（面板每隔几秒就会读一次账号列表）
            $item = Get-Item -LiteralPath $path -ErrorAction SilentlyContinue
            $seenKey = $path + '|' + $(if ($item) { [string]$item.Length + '|' + [string]$item.LastWriteTimeUtc.Ticks } else { '' })
            if (-not $script:brokenSeen) { $script:brokenSeen = @{} }
            if (-not $script:brokenSeen.ContainsKey($seenKey)) {
                $broken = $path + '.broken-' + (Get-Date -Format 'yyyyMMddHHmmss')
                try { Copy-Item -LiteralPath $path -Destination $broken -Force } catch {}
                $script:brokenSeen[$seenKey] = Split-Path -Leaf $broken
                Write-Log ($leaf + ' 内容损坏，已备份为 ' + $script:brokenSeen[$seenKey] + '：' + $why)
            }
            $brokenName = $script:brokenSeen[$seenKey]
            if ($path -eq $RuntimePath) {
                # runtime.json 只是“哪些账号正在运行”的记录，可以重建：当作空的，账号照常启动
                try { Write-AtomicText $path '[]' } catch {}   # 重写成空列表：之后再读不会每次都报错
                return @()
            }
            if ($path -eq $ConfigPath) {
                $good = Read-LastGoodAccounts
                if ($null -ne $good) {
                    Write-Log ('accounts.json 用上次保存的完好副本恢复 ' + @($good).Count + ' 个账号')
                    Restore-Accounts $good
                    return @($good)
                }
            }
            throw ($leaf + ' 内容损坏（' + $why + '）。已备份为 ' + $brokenName + '，请把这个文件发给技术支持。')
        }
        if ($null -eq $data) { return @() }
        $list = @($data)
        if ($list.Count -eq 1 -and $list[0] -is [System.Array]) { $list = @($list[0]) }
        # 旧版本没有 accounts.json 的完好副本：第一次读成功时补一份
        if ($path -eq $ConfigPath -and -not (Test-Path -LiteralPath ($ConfigPath + '.last-good'))) {
            try { Write-JsonList ($ConfigPath + '.last-good') $list } catch {}
        }
        return $list
    }
    # accounts.json 的完好副本：每次保存账号时一起写。只在每个账号的数据目录都在
    # 当前数据目录下时才用（迁移存储位置后旧副本里的路径已经不对，不能拿来恢复）。
    function Read-LastGoodAccounts {
        $copy = $ConfigPath + '.last-good'
        if (-not (Test-Path -LiteralPath $copy)) { return $null }
        try {
            $raw = Get-Content -Raw -Encoding UTF8 -LiteralPath $copy
            if (-not $raw -or -not $raw.Trim([char[]]@([char]0, ' ', "`t", "`r", "`n"))) { return $null }
            $list = @($raw | ConvertFrom-Json)
            if ($list.Count -eq 1 -and $list[0] -is [System.Array]) { $list = @($list[0]) }
            $base = [IO.Path]::GetFullPath($DataRoot).TrimEnd('\') + '\'
            foreach ($a in $list) {
                if (-not $a -or -not $a.name -or -not $a.dataDir) { return $null }
                $dir = [IO.Path]::GetFullPath([string]$a.dataDir)
                if (-not $dir.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { return $null }
            }
            return ,@($list)   # 逗号：空列表 / 单个账号也按数组原样返回（PowerShell 默认会把数组拆开）
        } catch { return $null }
    }
    # 用完好副本写回 accounts.json：拿到账号配置锁再写，避免盖掉同时进行的保存；拿不到锁就只用不写
    function Restore-Accounts($good) {
        $lock = $null
        try { $lock = Acquire-AccountsLock; Write-JsonList $ConfigPath $good }
        catch { Write-Log ('accounts.json 恢复写回失败：' + $_.Exception.Message) }
        finally { if ($lock) { $lock.Dispose() } }
    }
    function Write-AtomicText($path, $text) {
        $temp = $path + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
        $bytes = (New-Object System.Text.UTF8Encoding $false).GetBytes([string]$text)
        try {
            # 先把内容真正写进磁盘（WriteThrough + Flush(true)）再替换原文件。只写进系统缓存就替换的话，
            # 断电 / 强制关机后可能留下“长度对、内容全是 0”的文件，之后一读就报“无效的 JSON 基元”。
            $fs = New-Object System.IO.FileStream($temp, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None, 4096, [System.IO.FileOptions]::WriteThrough)
            try { $fs.Write($bytes, 0, $bytes.Length); $fs.Flush($true) } finally { $fs.Dispose() }
            if (Test-Path -LiteralPath $path) {
                # Windows PowerShell can coerce $null to an empty string for this
                # .NET string argument. Use a real, unique backup path instead.
                $backup = $temp + '.bak'
                [System.IO.File]::Replace($temp, $path, $backup)
                # Remove the backup only after Replace succeeds. Cleanup failure
                # must not turn a successful save into a reported failure.
                Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
            }
            else { [System.IO.File]::Move($temp, $path) }
        } finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue } }
    }
    function Write-JsonList($path, $items) {
        $list = @($items | Where-Object { $_ })
        if ($list.Count -eq 0) { $json = '[]' }
        else {
            $json = ($list | ConvertTo-Json -Depth 6)
            if ($list.Count -eq 1) { $json = '[' + $json + ']' }
        }
        Write-AtomicText $path $json
    }
    function Get-Accounts { return @(Read-JsonList $ConfigPath) }
    # Per-account proxy. Accepts http://user:pass@host:port, socks5://..., user:pass@host:port,
    # host:port:user:pass (vendor format) or host:port. Returns a proxy URL or ''.
    function ConvertTo-ProxyUrl([string]$s) {
        $s = ([string]$s).Trim()
        if (-not $s) { return '' }
        if ($s.Length -gt 512) { throw '代理地址过长' }
        if ($s -match '^(?i)(https?|socks5h?|socks4)://\S+:\d{1,5}/?$') { return $s.TrimEnd('/') }
        if ($s -match '^([^:\s/@]+):(\d{1,5}):([^:\s]+):(\S+)$') { return 'http://' + [Uri]::EscapeDataString($Matches[3]) + ':' + [Uri]::EscapeDataString($Matches[4]) + '@' + $Matches[1] + ':' + $Matches[2] }
        if ($s -match '^\S+@[^:\s/@]+:\d{1,5}$') { return 'http://' + $s }
        if ($s -match '^[^:\s/@]+:\d{1,5}$') { return 'http://' + $s }
        throw '代理格式无法识别。示例：http://用户名:密码@1.2.3.4:8000 或 1.2.3.4:8000:用户名:密码'
    }
    function Acquire-AccountsLock {
        $lock = $null; $lockPath = $ConfigPath + '.lock'; $deadline = (Get-Date).AddSeconds(5)
        while (-not $lock) {
            try { $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
            catch { if ((Get-Date) -gt $deadline) { throw '账号配置正在保存，请稍后重试' }; Start-Sleep -Milliseconds 40 }
        }
        return $lock
    }
    function Quote-WindowsArgument([string]$value) {
        $s = [string]$value
        if ($s -notmatch '[\s"]') { return $s }
        return '"' + ($s -replace '(\\*)"', '$1$1\\"' -replace '(\\+)$', '$1$1') + '"'
    }
    function Save-Accounts($items) {
        $lock = Acquire-AccountsLock
        try {
            Write-JsonList $ConfigPath $items
            # 完好副本：accounts.json 以后万一坏了（断电等），用它恢复账号列表
            try { Write-JsonList ($ConfigPath + '.last-good') $items } catch { Write-Log ('accounts.json 副本保存失败：' + $_.Exception.Message) }
        } finally { $lock.Dispose() }
    }
    function Get-Runtime { return @(Read-JsonList $RuntimePath) }
    function Save-Runtime($items) { Write-JsonList $RuntimePath $items }
    function Update-Runtime($name, $row) {
        $lock = $null
        $deadline = (Get-Date).AddSeconds(5)
        while (-not $lock) {
            try { $lock = [System.IO.File]::Open(($RuntimePath + '.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
            catch { if ((Get-Date) -gt $deadline) { throw '运行记录正在保存，请稍后重试' }; Start-Sleep -Milliseconds 40 }
        }
        try {
            $items = @(Get-Runtime | Where-Object { $_.name -ne $name })
            if ($row) { $items += $row }
            Save-Runtime $items
        } finally { $lock.Dispose() }
    }
    function As-Int($value) {
        if ($null -eq $value) { return 0 }
        if ($value -is [System.Array]) { $value = $value | Select-Object -First 1 }
        return [int]$value
    }
    function Find-Signal {
        $candidates = @(
            (Join-Path $env:LOCALAPPDATA 'Programs\signal-desktop\Signal.exe'),
            (Join-Path $env:ProgramFiles 'Signal\Signal.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Signal\Signal.exe')
        )
        if ($env:SIGNAL_DESKTOP_EXE) { $candidates = @($env:SIGNAL_DESKTOP_EXE) + $candidates }
        $candidates += @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction SilentlyContinue | ForEach-Object { $_.ExecutablePath })
        foreach ($registry in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\Signal.exe', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\Signal.exe')) {
            $entry = Get-ItemProperty -LiteralPath $registry -ErrorAction SilentlyContinue
            if ($entry) { $candidates += $entry.'(default)' }
        }
        foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) { return $c } }
        foreach ($r in @(
            "$env:LOCALAPPDATA\Programs\signal-desktop",
            "$env:ProgramFiles\Signal",
            "${env:ProgramFiles(x86)}\Signal"
        )) {
            if ($r -and (Test-Path $r)) {
                $hit = Get-ChildItem -Path $r -Filter 'Signal.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
                if ($hit) { return $hit.FullName }
            }
        }
        return $null
    }
    function Test-NodeCandidate([string]$candidate) {
        $process = New-Object System.Diagnostics.Process
        try {
            $process.StartInfo.FileName = $candidate
            $process.StartInfo.Arguments = '--version'
            $process.StartInfo.WorkingDirectory = [IO.Path]::GetDirectoryName($candidate)
            $process.StartInfo.UseShellExecute = $false
            $process.StartInfo.CreateNoWindow = $true
            $process.StartInfo.RedirectStandardOutput = $true
            $process.StartInfo.RedirectStandardError = $true
            [void]$process.Start()
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            if (-not $process.WaitForExit(5000)) {
                try { $process.Kill(); [void]$process.WaitForExit(1000) } catch {}
                throw '版本检测超时'
            }
            $version = ([string]$stdout.GetAwaiter().GetResult()).Trim()
            if ($process.ExitCode -ne 0) { throw ('无法运行，退出码 ' + $process.ExitCode) }
            if ($version -notmatch '^v([0-9]+)\.[0-9]+\.[0-9]+$') { throw '未返回有效 Node.js 版本' }
            if ([int]$Matches[1] -lt 22) { throw ('当前版本 ' + $version + '，需要 Node.js 22 或以上') }
            return $version
        } finally { $process.Dispose() }
    }
    function Find-Node {
        # Reuse a recent successful probe; failed probes are retried on refresh.
        if ($script:nodeSelected -and $script:nodeCheckedAt -and
            ((Get-Date) - $script:nodeCheckedAt).TotalSeconds -lt 30 -and
            (Test-Path -LiteralPath $script:nodeSelected -PathType Leaf)) { return $script:nodeSelected }
        $script:nodeSelected = $null
        $script:nodeVersion = ''
        $script:nodeDiagnostic = ''
        $problems = New-Object 'System.Collections.Generic.List[string]'
        $bundledNode = Join-Path $Here 'bundled\node\node.exe'
        $candidates = @($bundledNode)
        if ($env:SIGNAL_NODE_EXE) { $candidates += $env:SIGNAL_NODE_EXE }
        $candidates += @(Get-Command node.exe -CommandType Application -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
        $candidates += @(
            "$env:ProgramFiles\nodejs\node.exe",
            "${env:ProgramFiles(x86)}\nodejs\node.exe",
            "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
        )
        if ($env:NVM_SYMLINK) { $candidates += Join-Path $env:NVM_SYMLINK 'node.exe' }
        $seen = @{}
        foreach ($candidate in $candidates) {
            if (-not $candidate -or $seen.ContainsKey($candidate)) { continue }
            $seen[$candidate] = $true
            if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
                if ($candidate -eq $bundledNode) { $problems.Add('包内 Node.js 不存在') }
                continue
            }
            try {
                if ($candidate -eq $bundledNode) {
                    $hash = (Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash
                    if ($hash -ne '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e') { throw '包内 Node.js 校验失败，已跳过' }
                }
                $version = Test-NodeCandidate $candidate
                $script:nodeSelected = $candidate
                $script:nodeVersion = $version
                $script:nodeCheckedAt = Get-Date
                $script:nodeDiagnostic = $problems -join '；'
                return $candidate
            } catch { $problems.Add($candidate + '：' + $_.Exception.Message) }
        }
        $script:nodeDiagnostic = ($problems -join '；') + '；未找到可运行的 Node.js 22 或以上版本'
        return $null
    }
    $script:transcriptionWorker = $null
    function Stop-TranscriptionCheck {
        $worker = $script:transcriptionWorker
        if ($worker) {
            try { if (-not $worker.process.HasExited) { $worker.process.Kill() } } catch {}
            try { $worker.process.Dispose() } catch {}
            $script:transcriptionWorker = $null
        }
    }
    function Update-TranscriptionCheck {
        $worker = $script:transcriptionWorker
        if (-not $worker) { return }
        try {
            if (((Get-Date) - $worker.started).TotalSeconds -gt 60) { throw '转写检测超时，请检查磁盘和安全软件后重试。' }
            if (-not $worker.process.HasExited -or -not $worker.stdout.IsCompleted -or -not $worker.stderr.IsCompleted) { return }
            $text = [string]$worker.stdout.GetAwaiter().GetResult()
            if (-not $text.Trim()) { throw ('检测程序未返回结果：' + [string]$worker.stderr.GetAwaiter().GetResult()) }
            $script:transcriptionCheck = $text | ConvertFrom-Json
            if ($worker.process.ExitCode -ne 0 -and $script:transcriptionCheck.ready) { throw '转写检测程序异常退出，请重试。' }
        } catch {
            $script:transcriptionCheck = [pscustomobject]@{ ready = $false; running = $false; error = $_.Exception.Message }
        }
        Stop-TranscriptionCheck
    }
    function Start-TranscriptionCheck {
        if ($script:transcriptionWorker) { return $script:transcriptionCheck }
        $node = Find-Node
        if (-not $node) { return [pscustomobject]@{ ready = $false; error = '未找到 Node.js 22 或以上，无法检查转写组件。' } }
        $helper = Join-Path $Work 'scripts\check-transcription.mjs'
        if (-not (Test-Path -LiteralPath $helper)) { return [pscustomobject]@{ ready = $false; error = '缺少转写检测程序，请完整覆盖升级包并重启面板。' } }
        $proc = New-Object System.Diagnostics.Process
        try {
            $proc.StartInfo.FileName = $node
            $proc.StartInfo.Arguments = '"' + $helper + '"'
            $proc.StartInfo.WorkingDirectory = $Work
            $proc.StartInfo.UseShellExecute = $false
            $proc.StartInfo.CreateNoWindow = $true
            $proc.StartInfo.RedirectStandardOutput = $true
            $proc.StartInfo.RedirectStandardError = $true
            $proc.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
            $proc.StartInfo.StandardErrorEncoding = [Text.Encoding]::UTF8
            $proc.StartInfo.EnvironmentVariables['SIGNAL_BUNDLED_TRANSCRIPTION'] = Join-Path $Here 'bundled\transcription'
            $proc.StartInfo.EnvironmentVariables['SIGNAL_TRANSCRIPTION_CHECK_ROOT'] = Join-Path $Root 'transcription-data'
            [void]$proc.Start()
            $stdout = $proc.StandardOutput.ReadToEndAsync()
            $stderr = $proc.StandardError.ReadToEndAsync()
            $script:transcriptionWorker = @{ process = $proc; stdout = $stdout; stderr = $stderr; started = Get-Date }
            return [pscustomobject]@{ ready = $false; running = $true }
        } catch {
            try { if (-not $proc.HasExited) { $proc.Kill() } } catch {}
            $proc.Dispose()
            return [pscustomobject]@{ ready = $false; running = $false; error = $_.Exception.Message }
        }
    }
    function Test-Url([string]$url) {
        try {
            $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 1
            return $r.StatusCode -ge 200 -and $r.StatusCode -lt 500
        } catch { return $false }
    }
    $script:bridgeViews = @{}
    function Get-BridgeStatus($account) {
        try {
            $status = Invoke-RestMethod -Uri "http://127.0.0.1:$($account.webPort)/api/status?light=1" -TimeoutSec 1
            if ([int]$status.cdpPort -ne [int]$account.cdpPort) { return 'disconnected' }
            $script:bridgeViews[[string]$account.webPort] = $status
            if ($status.loginAvailable -and $status.status -ne 'ready') { return 'linking' }
            return [string]$status.status
        } catch { return 'disconnected' }
    }
    function Find-BridgeZip {
        $places = @($Here, $Root, (Join-Path $env:USERPROFILE 'Downloads'), (Join-Path $env:USERPROFILE 'Desktop'), [Environment]::GetFolderPath('Desktop'))
        $hits = @()
        foreach ($dir in $places) {
            if (-not $dir -or -not (Test-Path $dir)) { continue }
            $hits += @(Get-ChildItem -Path $dir -Filter '*.zip' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'signalwebapp' })
        }
        $exact = Join-Path $Here 'signalwebapp-main.zip'
        if (Test-Path $exact) { return Get-Item $exact }
        return $hits | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    }
    function Test-BridgeReady {
        return ((Test-Path -LiteralPath (Join-Path $Work 'src\server.js')) -and
                (Test-Path -LiteralPath (Join-Path $Work 'src\bridge.js')) -and
                (Test-Path -LiteralPath (Join-Path $Work 'bundle-manifest.json')))
    }
    function Stop-BridgeNodes {
        foreach ($row in @(Get-Runtime)) { Stop-BridgeProcess $row }
    }
    function Install-BridgeZip($zipFile) {
        $stamp = Join-Path $Work '.bridge-stamp'
        $zipHash = (Get-FileHash -LiteralPath $zipFile.FullName -Algorithm SHA256).Hash
        if ((Test-BridgeReady) -and (Test-Path $stamp) -and ((Get-Content -Raw $stamp).Trim() -eq $zipHash)) {
            $script:bridgeError = ''
            return
        }
        $stage = Join-Path $Root ('_bridge_stage_' + [Guid]::NewGuid().ToString('N'))
        $backup = Join-Path $Root ('_bridge_backup_' + (Get-Date -Format 'yyyyMMdd_HHmmss_fff'))
        $oldMoved = $false
        $newMoved = $false
        try {
            try { Unblock-File -LiteralPath $zipFile.FullName -ErrorAction SilentlyContinue } catch {}
            New-Item -ItemType Directory -Path $stage | Out-Null
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            [System.IO.Compression.ZipFile]::ExtractToDirectory($zipFile.FullName, $stage)
            $server = Get-ChildItem -LiteralPath $stage -Filter 'server.js' -Recurse | Where-Object { $_.Directory.Name -eq 'src' } | Select-Object -First 1
            if (-not $server) { throw ('压缩包里没有 src\server.js: ' + $zipFile.FullName) }
            $srcRoot = $server.Directory.Parent.FullName
            foreach ($required in @('package.json', 'public\index.html', 'public\app.js', 'src\bridge.js', 'src\cdp.js', 'scripts\validate-bundle.mjs', 'bundle-manifest.json')) {
                if (-not (Test-Path -LiteralPath (Join-Path $srcRoot $required))) { throw ('Signal 网页端的文件不全（缺少 ' + $required + '），请重新运行指挥舱安装包修复。') }
            }
            $node = Find-Node
            if (-not $node) { throw '请先安装 Node.js 22 或更高版本，再更新 Signal 网页端。' }
            if ($node) {
                $check = & $node (Join-Path $srcRoot 'scripts\validate-bundle.mjs') 2>&1
                if ($LASTEXITCODE -ne 0) { throw ('Signal 网页端的文件检查没通过（文件不完整），请重新运行指挥舱安装包修复：' + ($check | Out-String)) }
                $check = & $node (Join-Path $srcRoot 'src\server.js') --self-test 2>&1
                if ($LASTEXITCODE -ne 0) { throw ('Signal 网页端自检没通过，请重新运行指挥舱安装包修复：' + ($check | Out-String)) }
                foreach ($file in @(Get-ChildItem (Join-Path $srcRoot 'src'), (Join-Path $srcRoot 'public') -Filter '*.js' -File)) {
                    $check = & $node --check $file.FullName 2>&1
                    if ($LASTEXITCODE -ne 0) { throw ('Signal 网页端的文件损坏（' + $file.Name + '），请重新运行指挥舱安装包修复：' + ($check | Out-String)) }
                }
            }
            Stop-BridgeNodes
            # Capture settings after writers stop, before replacing the live directory.
            foreach ($name in @('notes.json', 'notes-v2', 'contacts-v1', '.env', '.tldr-settings.json', 'adult-gif-recent.json')) {
                $saved = Join-Path $Work $name
                if (Test-Path -LiteralPath $saved) { Copy-Item -LiteralPath $saved -Destination (Join-Path $srcRoot $name) -Recurse -Force }
            }
            Write-AtomicText (Join-Path $srcRoot '.bridge-stamp') $zipHash
            if (Test-Path -LiteralPath $Work) {
                Move-Item -LiteralPath $Work -Destination $backup
                $oldMoved = $true
            }
            Move-Item -LiteralPath $srcRoot -Destination $Work
            $newMoved = $true
            $check = & $node (Join-Path $Work 'src\server.js') --self-test 2>&1
            if ($LASTEXITCODE -ne 0) { throw ('安装后模块检查失败: ' + ($check | Out-String)) }
            $script:bridgeError = ''
            Write-Log ('bridge updated from ' + $zipFile.FullName + '; previous code: ' + $backup)
        } catch {
            if ($newMoved -and (Test-Path -LiteralPath $Work)) {
                Move-Item -LiteralPath $Work -Destination (Join-Path $Root ('_bridge_failed_' + [Guid]::NewGuid().ToString('N')))
            }
            if ($oldMoved -and -not (Test-Path -LiteralPath $Work)) {
                Move-Item -LiteralPath $backup -Destination $Work
            }
            throw
        } finally {
            if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
        }
    }
    function Resolve-Bridge {
        $found = Find-BridgeZip
        if ($found) {
            try { Install-BridgeZip $found; return $true } catch { $script:bridgeError = $_.Exception.Message; Write-Log $script:bridgeError; return (Test-BridgeReady) }
        }
        if (Test-BridgeReady) { $script:bridgeError = ''; return $true }
        if (-not $found) {
            $script:bridgeError = '没找到 signalwebapp-main.zip。请确认它和 打开账户面板.bat 在同一层，然后重新打开面板。'
            return $false
        }
        try { Install-BridgeZip $found; return $true } catch { $script:bridgeError = $_.Exception.Message; Write-Log $script:bridgeError; return $false }
    }
    function Ensure-Bridge {
        if (-not (Resolve-Bridge)) { throw $script:bridgeError }
    }
    function Stop-PidQuiet([int]$procId) {
        if ($procId -le 0) { return }
        if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { return }
        try {
            Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
            Wait-Process -Id $procId -Timeout 2 -ErrorAction SilentlyContinue
        } catch {}
    }
    function Test-SignalProcess($p, $dataDir) {
        if (-not $p -or $p.Name -ne 'Signal.exe' -or -not $dataDir) { return $false }
        $pattern = '(?i)(?:^|\s)--user-data-dir=(?:"' + [Regex]::Escape($dataDir) + '"|' + [Regex]::Escape($dataDir) + '(?=\s|$))'
        return [Regex]::IsMatch([string]$p.CommandLine, $pattern)
    }
    function Stop-BridgeProcess($row) {
        $procId = As-Int $row.bridgePid
        if ($procId -le 0) { return }
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
        if (-not $p -or $p.Name -ne 'node.exe' -or $p.CommandLine -notmatch 'server\.js') { return }
        if ($row.PSObject.Properties.Name -contains 'bridgeStartedUtc') {
            if ($p.CreationDate.ToUniversalTime().Ticks -ne [long]$row.bridgeStartedUtc) { return }
        } else {
            # Legacy rows: accept only the process listening on this account's web port.
            $account = @(Get-Accounts | Where-Object { $_.name -eq $row.name }) | Select-Object -First 1
            if (-not $account) { return }
            $owners = @(Get-NetTCPConnection -LocalPort (As-Int $account.webPort) -State Listen -ErrorAction SilentlyContinue | ForEach-Object { [int]$_.OwningProcess })
            if ($owners -notcontains $procId) { return }
        }
        Stop-PidQuiet $procId
    }
    function Stop-One($name) {
        if (-not $WorkerAccount) { Cancel-QueuedStart $name }
        $account = @(Get-Accounts | Where-Object { $_.name -eq $name }) | Select-Object -First 1
        $old = @(Get-Runtime | Where-Object { $_.name -eq $name })
        foreach ($row in $old) {
            Stop-BridgeProcess $row
        }
        # A worker can be cancelled between starting Node and recording its PID.
        # The account tag identifies only the bridge process launched by this panel.
        foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue)) {
            $tag = '(?:^|\s)--signal-panel-account=' + [Regex]::Escape($name) + '(?=\s|$)'
            if ($p.CommandLine -match $tag -and $p.CommandLine.Contains((Join-Path $Work 'src\server.js'))) {
                Stop-PidQuiet (As-Int $p.ProcessId)
            }
        }
        if ($account -and $account.dataDir) {
            $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
                Test-SignalProcess $_ $account.dataDir
            })
            foreach ($p in $procs) { Stop-PidQuiet (As-Int $p.ProcessId) }
        }
        Update-Runtime $name $null
    }
    function Test-SignalOnDir($dataDir) {
        if (-not $dataDir) { return $false }
        $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
            Test-SignalProcess $_ $dataDir
        })
        return $procs.Count -gt 0
    }
    function Read-SignalError($dataDir) {
        $logs = Join-Path $dataDir 'logs'
        if (-not (Test-Path $logs)) { return '' }
        $file = Get-ChildItem $logs -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $file) { return '' }
        $text = Get-Content -Path $file.FullName -Tail 80 -ErrorAction SilentlyContinue | Out-String
        if ($text -match 'Database startup error|decrypt|无法打开') { return $text }
        return ''
    }
    function Test-Autostart {
        $startup = [Environment]::GetFolderPath('Startup')
        return ($startup -and (Test-Path -LiteralPath (Join-Path $startup 'SignalPanel.lnk')))
    }
    function Set-Autostart($enabled) {
        if (-not $enabled) {
            if (Test-Autostart) { Remove-Item -LiteralPath (Join-Path ([Environment]::GetFolderPath('Startup')) 'SignalPanel.lnk') -Force }
            return
        }
        $startup = [Environment]::GetFolderPath('Startup',[Environment+SpecialFolderOption]::Create)
        $lnk = Join-Path $startup 'SignalPanel.lnk'
        $wsh = New-Object -ComObject WScript.Shell
        $sc = $wsh.CreateShortcut($lnk)
        $sc.TargetPath = 'wscript.exe'
        $sc.Arguments = '//nologo "' + (Join-Path $Here 'start-hidden.vbs') + '"'
        $sc.WorkingDirectory = $Here
        $sc.WindowStyle = 7
        $sc.Description = 'Signal panel'
        $sc.Save()
    }
    function Start-One($account) {
        $signal = Find-Signal
        $node = Find-Node
        if (-not $signal) { throw '这台电脑还没装官方 Signal 桌面版。请先到 signal.org 下载安装，再回来启动账号。' }
        if (-not $node) { throw '缺少运行 Signal 网页服务需要的组件（Node.js）。请重新运行出海指挥舱安装包修复。' }
        $ver = & $node -v
        if ($ver -notmatch '^v(\d+)' -or [int]$Matches[1] -lt 22) { throw "运行 Signal 网页服务需要的组件（Node.js）版本太旧（现在是 $ver，需要 22 或更高）。请重新运行出海指挥舱安装包修复。" }
        if (-not (Test-BridgeReady)) { throw 'Signal 网页端还没装好，请重新打开 Signal 账号面板。' }
        if ((Get-BridgeStatus $account) -in @('ready', 'linking')) { return }
        $nativeRunning = Test-SignalOnDir $account.dataDir
        $signalPid = 0
        $startedSignal = $false
        $proc = $null
        try {
        if ($nativeRunning) {
            if (-not (Test-Url "http://127.0.0.1:$($account.cdpPort)/json/version")) {
                throw "$($account.name) 的 Signal 没有开放调试端口。请关闭该账号后重新启动。"
            }
            foreach ($row in @(Get-Runtime | Where-Object { $_.name -eq $account.name })) { Stop-BridgeProcess $row }
            $native = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" | Where-Object { Test-SignalProcess $_ $account.dataDir }) | Select-Object -First 1
            if ($native) { $signalPid = As-Int $native.ProcessId }
            if (Get-NetTCPConnection -LocalPort (As-Int $account.webPort) -State Listen -ErrorAction SilentlyContinue) {
                throw "网页端口 $($account.webPort) 已被占用，请先关闭该账号再启动。"
            }
        } else {
            Stop-One $account.name
            foreach ($port in @((As-Int $account.webPort), (As-Int $account.cdpPort))) {
                if ($port -lt 1 -or $port -gt 65535) { throw "无效端口: $port" }
                if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "端口 $port 已被占用。请关闭占用它的程序后重试。" }
            }
            New-Item -ItemType Directory -Force -Path $account.dataDir | Out-Null
            $argLine = '--remote-debugging-address=127.0.0.1 --user-data-dir=' + (Quote-WindowsArgument $account.dataDir) + ' --remote-debugging-port=' + $account.cdpPort
            # Tray mode (the normal case): no GPU process. Signal still renders in software if the window is opened.
            if (-not $account.showWindow) { $argLine += ' --start-in-tray --disable-gpu' } else { $argLine += ' --use-tray-icon' }
            # Keep the hidden (tray) renderer awake so new messages arrive without opening the window.
            # IntensiveWakeUpThrottling: after ~5 minutes hidden, Chromium only wakes chained timers once a minute,
            # which is what made a tray Signal look "stuck" until shown. Switching it off keeps sync real-time
            # without touching the window (the old off-screen "parking" is now opt-in, see below).
            $argLine += ' --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=IntensiveWakeUpThrottling'
            # Per-account proxy: Signal Desktop reads HTTPS_PROXY for its server connections.
            $proxyUrl = ConvertTo-ProxyUrl ([string]$account.proxy)
            $proxyVars = @('HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy', 'NO_PROXY')
            $savedEnv = @{}
            foreach ($v in $proxyVars) { $savedEnv[$v] = [Environment]::GetEnvironmentVariable($v, 'Process') }
            try {
                foreach ($v in $proxyVars) { [Environment]::SetEnvironmentVariable($v, $null, 'Process') }
                if ($proxyUrl) {
                    foreach ($v in @('HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY')) { [Environment]::SetEnvironmentVariable($v, $proxyUrl, 'Process') }
                    [Environment]::SetEnvironmentVariable('NO_PROXY', 'localhost,127.0.0.1', 'Process')
                }
                $sig = Start-Process -FilePath $signal -ArgumentList $argLine -PassThru
            } finally {
                foreach ($v in $proxyVars) { [Environment]::SetEnvironmentVariable($v, $savedEnv[$v], 'Process') }
            }
            $signalPid = $sig.Id
            $startedSignal = $true
            $deadline = (Get-Date).AddSeconds(50)
            $up = $false
            while ((Get-Date) -lt $deadline) {
                if (Test-Url "http://127.0.0.1:$($account.cdpPort)/json/version") { $up = $true; break }
                Start-Sleep -Seconds 1
            }
            if (-not $up) {
                $detail = Read-SignalError $account.dataDir
                if ($detail) { throw "$($account.name) 的数据库解不开。不要删除 SignalData 或 Signal 里的数据，请保留目录和日志后检查。" }
                throw "$($account.name) 的调试端口未就绪。请关闭该账号后重试，聊天数据目录会保留。"
            }
        }
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $node
        $psi.Arguments = (Quote-WindowsArgument (Join-Path $Work 'src\server.js')) + ' --signal-panel-account=' + (Quote-WindowsArgument $account.name)
        $psi.WorkingDirectory = $Work
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.EnvironmentVariables['SIGNAL_BUNDLED_TRANSCRIPTION'] = Join-Path $Here 'bundled\transcription'
        $psi.EnvironmentVariables['SIGNAL_CDP_PORT'] = [string]$account.cdpPort
        $psi.EnvironmentVariables['SIGNAL_ACCOUNT_DATA_DIR'] = [string]$account.dataDir
        $psi.EnvironmentVariables['PORT'] = [string]$account.webPort
        $giphy = Get-GiphyKey
        if ($giphy) { $psi.EnvironmentVariables['GIPHY_API_KEY'] = $giphy }
        $proc = New-Object System.Diagnostics.Process
        $proc.StartInfo = $psi
        [void]$proc.Start()
        $bridgeInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($proc.Id)"
        if (-not $bridgeInfo) { throw "$($account.name) 的网页端一启动就退出了（可能是端口被别的程序占用）。请点关闭按钮后再启动一次；还不行请把 panel.log 发给客服。" }
        Update-Runtime $account.name ([pscustomobject]@{ name = $account.name; signalPid = $signalPid; bridgePid = $proc.Id; bridgeStartedUtc = [string]$bridgeInfo.CreationDate.ToUniversalTime().Ticks })
        $webUp = $false
        $webDeadline = (Get-Date).AddSeconds(40)
        while ((Get-Date) -lt $webDeadline) {
            if ($proc.HasExited) { throw "$($account.name) 的网页端启动时退出了（可能是端口被别的程序占用）。请点关闭按钮后再启动一次；还不行请把 panel.log 发给客服。" }
            if ((Get-BridgeStatus $account) -in @('ready', 'linking')) { $webUp = $true; break }
            Start-Sleep -Milliseconds 400
        }
        if (-not $webUp) { throw "$($account.name) 的网页端启动太久没有反应，请点关闭按钮后再启动一次。" }
        } catch {
            if ($proc) { try { if (-not $proc.HasExited) { $proc.Kill(); [void]$proc.WaitForExit(2000) } } catch {} }
            if ($proc) { try { $proc.Dispose() } catch {} }
            try { Update-Runtime $account.name $null } catch {}
            if ($startedSignal -and $signalPid -gt 0) { Stop-PidQuiet $signalPid }
            throw
        } finally {
            if ($proc) { try { $proc.Dispose() } catch {} }
        }
    }
    function New-Account($workspace = $null) {
        $items = @(Get-Accounts)
        $retired = @(Read-JsonList (Join-Path $Root 'deleted-accounts.json'))
        $n = 2
        $names = @($retired | ForEach-Object { [string]$_.name })
        $names += @($items | ForEach-Object { [string]$_.name })
        while (($names -contains "Account$n") -or (Test-Path -LiteralPath (Join-Path $DataRoot "Account$n"))) { $n++ }
        $used = @($PanelPort, 7700, 9222)
        $used += @($retired | ForEach-Object { As-Int $_.webPort; As-Int $_.cdpPort })
        $used += @($items | ForEach-Object { As-Int $_.webPort; As-Int $_.cdpPort })
        $used += @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object { [int]$_.LocalPort })
        $web = 7701
        while ($used -contains $web) { $web++ }
        $used += $web
        $cdp = 9223
        while ($used -contains $cdp) { $cdp++ }
        if ($web -gt 65535 -or $cdp -gt 65535) { throw '没有可用端口' }
        $dir = Join-Path $DataRoot "Account$n"
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        $created = [pscustomobject]@{ name = "Account$n"; dataDir = $dir; cdpPort = $cdp; webPort = $web; showWindow = $false; note = ''; autoStart = $true }
        if ($workspace) { $created | Add-Member -NotePropertyName btWorkspace -NotePropertyValue $workspace }
        $items += $created
        Save-Accounts $items
        return "Account$n"
    }
    function Initialize-DesktopShortcut {
        if ('Beyond.SignalDesktopLink' -as [type]) { return }
        Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
namespace Beyond {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    class ShellLinkObject { }
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, IntPtr data, uint flags);
        void GetIDList(out IntPtr pidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder path, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }
    public static class SignalDesktopLink {
        public static string Description(string file) {
            var link = (IShellLinkW)new ShellLinkObject();
            try {
                ((IPersistFile)link).Load(file, 0);
                var value = new StringBuilder(260);
                link.GetDescription(value, value.Capacity);
                return value.ToString();
            } finally { Marshal.FinalReleaseComObject(link); }
        }
        public static void Write(string file, string target, string arguments, string description) {
            var link = (IShellLinkW)new ShellLinkObject();
            try {
                link.SetPath(target);
                link.SetArguments(arguments);
                link.SetWorkingDirectory(System.IO.Path.GetDirectoryName(target));
                link.SetIconLocation(target, 0);
                link.SetDescription(description);
                ((IPersistFile)link).Save(file, true);
            } finally { Marshal.FinalReleaseComObject(link); }
        }
    }
}
'@
    }
    function Save-DesktopShortcut($account, [string]$desktop, [switch]$UpdateExisting) {
        $name = [string]$account.name
        if ($name -cnotmatch '^Account[0-9]+$') { throw '请选择已有的多开账号' }
        if (!$desktop -or ![IO.Directory]::Exists($desktop)) { throw '无法找到当前 Windows 用户的桌面' }
        $fileName = "Signal - $name.lnk"
        $path = Join-Path $desktop $fileName
        $exists = [IO.File]::Exists($path)
        if ($UpdateExisting -and !$exists) { return }
        $marker = "BeyondCommander Signal Desktop - $name"
        Initialize-DesktopShortcut
        if ($exists -and [Beyond.SignalDesktopLink]::Description($path) -cne $marker) {
            if ($UpdateExisting) { return }
            throw "桌面已有同名快捷方式，请先重命名：$fileName"
        }
        $dir = [string]$account.dataDir
        if (!$dir -or ![IO.Directory]::Exists($dir) -or
            [IO.Path]::GetFullPath($dir) -ine [IO.Path]::GetFullPath((Join-Path $DataRoot $name))) {
            throw '找不到此账号的资料目录，请先核对面板中的存储位置'
        }
        $exe = Find-Signal
        if (!$exe -or [IO.Path]::GetFileName($exe) -ine 'Signal.exe' -or ![IO.File]::Exists($exe)) {
            throw '未找到官方 Signal Desktop，请先安装后重试'
        }
        $temp = Join-Path $desktop ('.signal-' + [guid]::NewGuid().ToString('N') + '.lnk')
        try {
            $arguments = '--user-data-dir=' + (Quote-WindowsArgument $dir)
            [Beyond.SignalDesktopLink]::Write($temp,$exe,$arguments,$marker)
            if ($exists) { [IO.File]::Replace($temp,$path,[Management.Automation.Language.NullString]::Value) }
            else { [IO.File]::Move($temp,$path) }
        } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
        return $fileName
    }
    function Remove-Account($name, $confirmName) {
        if ($name -cne $confirmName -or $name -notmatch '^Account[0-9]+$') { throw '请准确输入账号名称确认删除' }
        $accounts = @(Get-Accounts)
        $matches = @($accounts | Where-Object { $_.name -ceq $name })
        if ($matches.Count -ne 1) { throw '账号不存在或配置重复，已拒绝删除' }
        $account = $matches[0]
        $expected = [IO.Path]::GetFullPath((Join-Path $DataRoot $name))
        if ([IO.Path]::GetFullPath([string]$account.dataDir) -ine $expected) { throw '账号目录异常，已拒绝删除' }
        $helper = Join-Path $Here 'account-delete.mjs'
        if (-not (Test-Path -LiteralPath $helper)) { throw '缺少 account-delete.mjs，请完整覆盖补丁' }
        $node = Find-Node
        if (-not $node) { throw '缺少 Node.js，无法清理账号数据' }
        Stop-One $name
        # Do not erase data if cancellation or process shutdown failed.
        foreach ($p in @(Get-CimInstance Win32_Process -ErrorAction Stop)) {
            if (Test-SignalProcess $p $account.dataDir) { throw '账号进程尚未退出，请稍后重试删除' }
            $tag = '(?:^|\s)--signal-panel-account=' + [Regex]::Escape($name) + '(?=\s|$)'
            if ($p.Name -eq 'node.exe' -and $p.CommandLine -match $tag) { throw 'Signal 网页端还没退出，请过几秒再删除' }
        }
        $output = & $node $helper --root $Root --dataRoot $DataRoot --name $name --confirmName $confirmName
        $code = $LASTEXITCODE
        try { $result = ($output | Out-String) | ConvertFrom-Json } catch { throw '删除程序没有返回有效结果，请保留账号条目并反馈' }
        if ($code -ne 0 -or -not $result.ok) { throw ('清理未完成，账号条目已保留，可重试：' + [string]$result.error) }
        Save-Accounts @($accounts | Where-Object { $_.name -cne $name })
    }

    function Get-Settings {
        if (-not (Test-Path $SettingsPath)) { return $null }
        try { return (Get-Content -Raw -Encoding UTF8 $SettingsPath | ConvertFrom-Json) } catch { return $null }
    }
    function Save-AutoStartAccounts([bool]$enabled) {
        # Fail rather than overwrite other settings if this file is unreadable.
        $obj = [pscustomobject]@{}
        if (Test-Path -LiteralPath $SettingsPath) {
            $obj = Get-Content -LiteralPath $SettingsPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if (-not $obj -or $obj -isnot [pscustomobject]) { throw '面板设置文件无效，未覆盖原设置' }
        }
        $obj | Add-Member -NotePropertyName autoStartAccounts -NotePropertyValue $enabled -Force
        Write-AtomicText $SettingsPath ($obj | ConvertTo-Json -Depth 6)
    }
    function Get-GiphyKey {
        # The chat page's GIF picker saves the key into the bridge's .env; that copy wins.
        $envFile = Join-Path $Work '.env'
        if (Test-Path -LiteralPath $envFile) {
            foreach ($line in @(Get-Content -LiteralPath $envFile -Encoding UTF8)) {
                if ($line -match '^\s*(?:export\s+)?GIPHY_API_KEY\s*=\s*["'']?([^"'']*)["'']?\s*$') { return $Matches[1].Trim() }
            }
        }
        $s = Get-Settings
        if ($null -eq $s -or $null -eq $s.giphyKey) { return '' }
        return ([string]$s.giphyKey).Trim()
    }
    function Save-GiphyKey($key) {
        $key = ([string]$key).Trim()
        if ($key -match '[\r\n]') { throw 'GIF 密钥不能包含换行' }
        $obj = Get-Settings
        if (-not $obj) { $obj = [pscustomobject]@{} }
        $obj | Add-Member -NotePropertyName giphyKey -NotePropertyValue $key -Force
        Write-AtomicText $SettingsPath ($obj | ConvertTo-Json -Depth 6)
        $envFile = Join-Path $Work '.env'
        if (Test-Path $Work) {
            $lines = @()
            if (Test-Path -LiteralPath $envFile) { $lines = @(Get-Content -LiteralPath $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*(?:export\s+)?GIPHY_API_KEY\s*=' }) }
            $lines += 'GIPHY_API_KEY=' + $key
            Write-AtomicText $envFile (($lines -join "`n") + "`n")
        }
    }
    if ($WorkerAccount) {
        $result = @{ ok = $false; error = '' }
        try {
            $account = @(Get-Accounts | Where-Object { $_.name -eq $WorkerAccount }) | Select-Object -First 1
            if (-not $account) { throw '账户已从面板移除' }
            Start-One $account
            $result.ok = $true
        } catch { $result.error = $_.Exception.Message; Write-Log $result.error }
        if ($WorkerResult) { Write-AtomicText $WorkerResult ($result | ConvertTo-Json -Compress) }
        exit $(if ($result.ok) { 0 } else { 1 })
    }
    $script:startQueue = @()
    $script:startWorker = $null
    $script:accountErrors = @{}
    $script:pending = @()
    function Update-StartPending {
        $script:pending = @($script:startQueue)
        if ($script:startWorker) { $script:pending = @($script:startWorker.name) + $script:pending }
    }
    function Cancel-QueuedStart($name) {
        $script:startQueue = @($script:startQueue | Where-Object { $_ -ne $name })
        if ($script:startWorker -and $script:startWorker.name -eq $name) {
            $worker = $script:startWorker
            if (-not $worker.process.HasExited) { $worker.process.Kill(); [void]$worker.process.WaitForExit(2000) }
            $worker.process.Dispose()
            Remove-Item -LiteralPath $worker.resultPath -Force -ErrorAction SilentlyContinue
            $script:startWorker = $null
        }
        Update-StartPending
    }
    function Pump-StartQueue {
        if ($script:startWorker) {
            $worker = $script:startWorker
            if (-not $worker.process.HasExited) { return }
            $errorText = ''
            try {
                if (Test-Path -LiteralPath $worker.resultPath) {
                    $result = Get-Content -Raw -Encoding UTF8 $worker.resultPath | ConvertFrom-Json
                    if (-not $result.ok) { $errorText = [string]$result.error }
                } else { $errorText = '启动任务退出但未返回结果，请检查 panel.log。' }
            } catch { $errorText = $_.Exception.Message }
            $script:accountErrors[$worker.name] = $errorText
            if ($errorText) { $script:lastError = $worker.name + ': ' + $errorText }
            $worker.process.Dispose()
            Remove-Item -LiteralPath $worker.resultPath -Force -ErrorAction SilentlyContinue
            $script:startWorker = $null
        }
        if ($script:startQueue.Count -gt 0) {
            $name = $script:startQueue[0]
            $script:startQueue = @($script:startQueue | Select-Object -Skip 1)
            $resultPath = Join-Path $Root ('start-result-' + [Guid]::NewGuid().ToString('N') + '.json')
            try {
                if ($name -notmatch '^Account[0-9]+$') { throw '无效账户名称' }
                $psi = New-Object System.Diagnostics.ProcessStartInfo
                $psi.FileName = Join-Path $PSHOME 'powershell.exe'
                $psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PanelScript + '" -WorkerAccount "' + $name + '" -WorkerResult "' + $resultPath + '"'
                $psi.UseShellExecute = $false
                $psi.CreateNoWindow = $true
                $proc = New-Object System.Diagnostics.Process
                $proc.StartInfo = $psi
                [void]$proc.Start()
                $script:startWorker = @{ name = $name; process = $proc; resultPath = $resultPath }
            } catch { $script:accountErrors[$name] = $_.Exception.Message; $script:lastError = $name + ': ' + $_.Exception.Message }
        }
        Update-StartPending
    }
    function Move-Storage($target, $cleanup) {
        Stop-BTWebAudio492
        if (-not $target -or ([string]$target) -notmatch '^[A-Za-z]:\\' -or ([string]$target) -match '["\r\n]') { throw '请输入本机完整目录，例如 D:\SignalStorage' }
        $target = [System.IO.Path]::GetFullPath(([string]$target).Trim())
        $helper = Join-Path $Here 'storage-migrate.mjs'
        if (-not (Test-Path -LiteralPath $helper)) { throw '缺少迁移程序，请完整解压新版启动包' }
        $node = Find-Node
        if (-not $node) { throw '没有找到 Node.js，无法迁移' }
        $ver = & $node -v
        if ($ver -notmatch '^v(\d+)' -or [int]$Matches[1] -lt 22) { throw '迁移需要 Node.js 22 或以上' }
        if ($script:startWorker -or $script:startQueue.Count -gt 0) { throw '有账户正在启动，请先点击停止全部，再进行迁移' }
        foreach ($a in @(Get-Accounts)) { Stop-One $a.name }
        # Refuse copying live databases, including orphaned processes not in runtime.json.
        foreach ($proc in @(Get-CimInstance Win32_Process -ErrorAction Stop)) {
            if ($proc.Name -in @('Signal.exe', 'node.exe', 'whisper-cli.exe', 'ffmpeg.exe', 'powershell.exe')) {
                $cmd = [string]$proc.CommandLine
                if ($cmd.IndexOf($DataRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd.IndexOf($Work, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $cmd.IndexOf((Join-Path $Root 'transcription-data'), [StringComparison]::OrdinalIgnoreCase) -ge 0) { throw '仍有进程在使用原数据目录，请关闭对应账号后重试迁移' }
            }
        }
        $transcribeLock = Join-Path $Root 'transcription-data\worker.lock'
        if (Test-Path -LiteralPath $transcribeLock) {
            try { $lockInfo = Get-Content -LiteralPath $transcribeLock -Raw -Encoding UTF8 | ConvertFrom-Json }
            catch { throw '转写任务状态不完整，请先取消转写或下载任务后再迁移；请保留数据并反馈' }
            foreach ($nativeId in @($lockInfo.pid, $lockInfo.childPid)) {
                if ($nativeId -and (Get-Process -Id ([int]$nativeId) -ErrorAction SilentlyContinue)) { throw '还有本地转写或组件解压任务运行，请等待完成后再迁移' }
            }
        }
        $cleanupArg = if ($cleanup) { 'true' } else { 'false' }
        $output = & $node $helper --root $Root --dataRoot $DataRoot --target $target --pointer $StoragePointer --launcherDir $Here --cleanup $cleanupArg
        $code = $LASTEXITCODE
        try { $result = ($output | Out-String) | ConvertFrom-Json } catch { throw '迁移程序未返回有效结果，请检查存储目录；不要删除原数据' }
        if ($code -ne 0 -or -not $result.ok) { throw ([string]$result.error) }
        $script:Root = [string]$result.root
        $script:DataRoot = [string]$result.dataRoot
        $script:Work = Join-Path $script:Root 'signalwebapp-main'
        $script:ConfigPath = Join-Path $script:Root 'accounts.json'
        $script:RuntimePath = Join-Path $script:Root 'runtime.json'
        $script:SettingsPath = Join-Path $script:Root 'panel-settings.json'
        $script:LogPath = Join-Path $script:Root 'panel.log'
        $script:storageNotice = if ($result.cleaned) { '迁移完成，旧目录已清理。请重新启动账户并刷新聊天网页。' } else { '迁移完成，新位置已启用；旧目录仍保留，尚未释放原磁盘空间。' }
        if ($result.warnings.Count -gt 0) { $script:storageNotice += ' ' + ($result.warnings -join '；') }
        $desktop = [Environment]::GetFolderPath('DesktopDirectory')
        foreach ($a in @(Get-Accounts)) {
            if ($a.name -cnotmatch '^Account[0-9]+$') { continue }
            try { $null = Save-DesktopShortcut $a $desktop -UpdateExisting }
            catch { $script:storageNotice += " 请重新为 $($a.name) 创建桌面快捷方式。" }
        }
        Write-Log $script:storageNotice
        return $result
    }
    function Get-CockpitHealth {
        $running = @{}
        foreach ($item in @(Get-Runtime)) { $running[[string]$item.name] = $true }
        $rows = @(foreach ($a in @(Get-Accounts)) {
            [pscustomobject]@{
                webPort = [int]$a.webPort
                cdpPort = [int]$a.cdpPort
                starting = ($script:pending -contains $a.name)
                managed = $running.ContainsKey([string]$a.name)
                failed = [bool]$script:accountErrors[$a.name]
            }
        })
        return [pscustomobject]@{ schema = 'beyond.signal.health.v1'; accounts = $rows }
    }
    function Get-AccountNumber($account) {
        if ([string]$account.name -match '^Account(\d+)$') { return $Matches[1] }
        if ($account.webPort -eq 7700) { return '1' }
        return [string]$account.webPort
    }
    function Get-View {
        Update-TranscriptionCheck
        $signal = Find-Signal
        $node = Find-Node
        $nodeVer = [string]$script:nodeVersion
        $nodeOk = [bool]$node
        $rows = @()
        foreach ($a in @(Get-Accounts)) {
            $status = Get-BridgeStatus $a
            $rows += [pscustomobject]@{
                name = $a.name
                trayNumber = Get-AccountNumber $a
                dataDir = $a.dataDir
                cdpPort = $a.cdpPort
                webPort = $a.webPort
                showWindow = [bool]$a.showWindow
                autoStart = [bool]$a.autoStart
                note = [string]$a.note
                proxy = [string]$a.proxy
                url = "http://127.0.0.1:$($a.webPort)"
                running = ($status -in @('ready', 'linking'))
                starting = ($script:pending -contains $a.name)
                status = $status
                lan = $(if ($status -eq 'ready') { $script:bridgeViews[[string]$a.webPort].lan } else { $null })
                error = [string]$script:accountErrors[$a.name]
            }
        }
        return [pscustomobject]@{
            storageRoot = $Root
            storageDataRoot = $DataRoot
            storageNotice = [string]$script:storageNotice
            signal = $signal
            node = $node
            nodeVer = $nodeVer
            autoStartAccounts = ((Get-Settings).autoStartAccounts -eq $true)
            nodeOk = $nodeOk
            nodeDiagnostic = [string]$script:nodeDiagnostic
            panelBuild = 'signal-panel-media19'
            panelFileHash = $panelFileHash
            bridgeVersion = $(try { [string]((Get-Content -Raw -Encoding UTF8 (Join-Path $Work 'package.json') | ConvertFrom-Json).version) } catch { '' })
            bridgeReady = (Test-BridgeReady)
            bridgeError = [string]$script:bridgeError
            autostart = (Test-Autostart)
            lastError = [string]$script:lastError
            pending = @($script:pending)
            accounts = $rows
            transcriptionCheck = $script:transcriptionCheck
            giphySaved = [bool](Get-GiphyKey)
        }
    }

    . (Join-Path $Here 'bt-workspaces.ps1')
    . (Join-Path $Here 'bt-audio-panel.ps1')

    $prefix = "http://127.0.0.1:$PanelPort/"
    if (Test-Url $prefix) { exit 0 }
    if (Test-Autostart) { Set-Autostart $true }
    Resolve-Bridge | Out-Null

    $script:listener = New-Object System.Net.HttpListener
    $script:listener.Prefixes.Add($prefix)
    try { $script:listener.Start() } catch { throw "Signal 账号面板要用的端口 $PanelPort 被别的程序占用了。请重启电脑后再打开出海指挥舱。" }
    $script:exitRequested = $false
    # Start service only; the panel is already bookmarked in Wavebox.
    Write-Log 'panel started'
    # Startup-only queue: stopping an account never triggers an automatic restart.
    if (-not $SkipAutoStart -and (((Get-Settings).autoStartAccounts -eq $true) -or @(Get-Accounts | Where-Object { $_.autoStart -eq $true }).Count -gt 0)) {
        $script:startQueue = @(Get-Accounts | Where-Object { ((Get-Settings).autoStartAccounts -eq $true) -or $_.autoStart -eq $true } | ForEach-Object { [string]$_.name } | Select-Object -Unique)
        Update-StartPending
        Write-Log ('auto-start accounts queued: ' + $script:startQueue.Count)
    }

    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $script:notify = New-Object System.Windows.Forms.NotifyIcon
    $script:brandTrayIcon = New-Object System.Drawing.Icon -ArgumentList (Join-Path $Here 'bt-tray.ico')
    $script:notify.Icon = $script:brandTrayIcon
    # Tray icon hidden: the panel now lives and dies with Beyond Translator (see Test-TranslatorAlive).
    # Create Signal-web\show-tray-icon.flag to bring the icon back.
    $script:notify.Visible = (Test-Path -LiteralPath (Join-Path $Here 'show-tray-icon.flag'))
    $script:notify.Text = '出海指挥舱 · Signal'
    $menu = New-Object System.Windows.Forms.ContextMenuStrip
    $openItem = $menu.Items.Add('Signal 账号管理')
    $openItem.Add_Click({ Open-BTSignalManager })
    $menu.Items.Add('-') | Out-Null
    $quitItem = $menu.Items.Add('退出 Signal 网页端')
    $quitItem.Add_Click({ $script:exitRequested = $true })
    $script:notify.ContextMenuStrip = $menu
    $script:notify.Add_MouseDoubleClick({ Open-BTSignalManager })

    Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms,Accessibility -TypeDefinition @'
using System;
using Accessibility;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

// Paint just the number. Explorer and Signal retain the icon, unread artwork,
// callback window and context menu. No synthetic tray clicks are needed.
public sealed class AccountTrayBadge : Form {
    [StructLayout(LayoutKind.Sequential)]
    struct Identifier { public int size; public IntPtr window; public uint id; public Guid guid; }
    [StructLayout(LayoutKind.Sequential)]
    struct TrayBounds { public int left, top, right, bottom; }
    [DllImport("shell32")] static extern int Shell_NotifyIconGetRect(ref Identifier key, out TrayBounds bounds);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr previous, string type, string title);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr window,uint flags);
    [DllImport("user32")] static extern IntPtr GetWindow(IntPtr window,uint command);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder name,int length);
    [DllImport("user32")] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
    [DllImport("user32")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("oleacc")] static extern int AccessibleObjectFromPoint(Point point,
        [MarshalAs(UnmanagedType.Interface)] out IAccessible accessible, out object child);
    const string HostClass = "Electron_NotifyIconHostWindow";
    readonly int pid;
    readonly string number;
    IntPtr host;
    uint iconId;
    DateTime nextSearch;
    DateTime nextCheck;
    Point checkedPoint;
    IntPtr checkedSurface;
    bool isSignalItem;
    Rectangle last;
    // Explorer can raise its overflow flyout without changing a single icon's bounds.
    // A visible topmost badge can therefore be completely behind the flyout.
    static bool CoveredByTray(IntPtr badge, IntPtr tray) {
        IntPtr above=badge;
        for(int i=0;i<256;i++) {
            above=GetWindow(above,3); // GW_HWNDPREV: the next window above us
            if(above==IntPtr.Zero)return false;
            if(above==tray)return true;
        }
        return false;
    }

    public AccountTrayBadge(int pid,string number) {
        this.pid=pid; this.number=number;
        FormBorderStyle=FormBorderStyle.None; ShowInTaskbar=false; TopMost=true;
        StartPosition=FormStartPosition.Manual; AutoScaleMode=AutoScaleMode.None;
        BackColor=Color.FromArgb(36,78,184); Opacity=0.99; DoubleBuffered=true;
        AccessibleName="Signal #"+number;
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get {
        var cp=base.CreateParams;
        cp.ExStyle |= 0x08000000 | 0x80000 | 0x80 | 0x20; // no activate, layered, tool window, click-through
        return cp;
    }}
    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        using(var font=new Font("Segoe UI",Math.Max(6,ClientSize.Height-2),FontStyle.Bold,GraphicsUnit.Pixel))
            TextRenderer.DrawText(e.Graphics,number,font,ClientRectangle,Color.White,
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.NoPadding|TextFormatFlags.SingleLine);
    }
    static string ClassOf(IntPtr w) {
        var name=new StringBuilder(100);
        return GetClassName(w,name,name.Capacity)>0?name.ToString():"";
    }
    bool IsSignalButton(IntPtr surface,Point point) {
        if(surface==checkedSurface && point==checkedPoint && DateTime.UtcNow<nextCheck)return isSignalItem;
        checkedSurface=surface;checkedPoint=point;nextCheck=DateTime.UtcNow.AddSeconds(1);
        IAccessible item=null;object child;
        try {
            isSignalItem=AccessibleObjectFromPoint(point,out item,out child)==0 && item!=null &&
                (item.get_accName(child)??"").IndexOf("Signal",StringComparison.OrdinalIgnoreCase)>=0;
        } catch(COMException){isSignalItem=false;}
        finally {if(item!=null && Marshal.IsComObject(item))Marshal.ReleaseComObject(item);}
        return isSignalItem;
    }
    bool Locate(out TrayBounds bounds) {
        bounds=new TrayBounds();
        int owner;
        if(host!=IntPtr.Zero && GetWindowThreadProcessId(host,out owner)!=0 && owner==pid && ClassOf(host)==HostClass){
            var key=new Identifier{size=Marshal.SizeOf(typeof(Identifier)),window=host,id=iconId};
            if(Shell_NotifyIconGetRect(ref key,out bounds)==0)return true;
        }
        if(DateTime.UtcNow<nextSearch)return false;
        nextSearch=DateTime.UtcNow.AddSeconds(3);host=IntPtr.Zero;
        IntPtr w=IntPtr.Zero;
        while((w=FindWindowEx(IntPtr.Zero,w,HostClass,null))!=IntPtr.Zero) {
            GetWindowThreadProcessId(w,out owner);
            if(owner!=pid)continue;
            var key=new Identifier{size=Marshal.SizeOf(typeof(Identifier)),window=w};
            // Electron starts at 2; re-enabling its tray allocates the next ID.
            for(uint id=2;id<66;id++){
                key.id=id;
                int result=Shell_NotifyIconGetRect(ref key,out bounds);
                if(result==0){host=w;iconId=id;return true;}
            }
        }
        return false;
    }
    public void RefreshPosition() {
        IntPtr previous=IntPtr.Zero;
        try {
            try { previous=SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch(EntryPointNotFoundException){}
            TrayBounds b;
            if(!Locate(out b)||b.right<=b.left||b.bottom<=b.top){if(Visible)Hide();return;}
            var center=new Point((b.left+b.right)/2,(b.top+b.bottom)/2);
            Point sample=new Point(center.X,b.top+(b.bottom-b.top)/4);
            IntPtr surface=GetAncestor(WindowFromPoint(sample),2);
            string type=ClassOf(surface);
            if(type!="Shell_TrayWnd" && type!="Shell_SecondaryTrayWnd" && type!="NotifyIconOverflowWindow" && type!="TopLevelWindowForOverflowXamlIsland"){
                if(Visible)Hide();return;
            }
            // Some shells return the overflow chevron bounds for collapsed icons.
            if((type=="Shell_TrayWnd" || type=="Shell_SecondaryTrayWnd") && !IsSignalButton(surface,sample)){
                if(Visible)Hide();return;
            }
            uint dpi=96;try { dpi=GetDpiForWindow(surface); } catch(EntryPointNotFoundException){}
            int scale=(int)Math.Max(96u,dpi);
            int icon=Math.Min(Math.Min(b.right-b.left,b.bottom-b.top),16*scale/96);
            int height=Math.Min(icon,Math.Max(8,9*scale/96));
            int width=Math.Min(b.right-b.left,Math.Max(height,(number.Length*6+2)*scale/96));
            var rect=new Rectangle(center.X+(icon+1)/2-width,center.Y+(icon+1)/2-height,width,height);
            if(!Visible || last!=rect || CoveredByTray(Handle,surface)) {
                if(!Visible){Bounds=rect;Show();}
                // HWND_TOP explicitly raises the existing topmost window within its band.
                if(SetWindowPos(Handle,IntPtr.Zero,rect.X,rect.Y,rect.Width,rect.Height,0x10))
                    last=rect;
            }
        } finally { if(previous!=IntPtr.Zero)SetThreadDpiAwarenessContext(previous); }
    }
}

'@
    $script:accountTrays = @{}
    $script:trayNextCheck = [datetime]::MinValue
    $script:trayLastSignature = $null
    $script:trayNextPaint = [datetime]::MinValue
    function Remove-AccountTray($name) {
        $script:accountTrays[$name].Badge.Dispose()
        $script:accountTrays.Remove($name)
    }
    function Update-AccountTrays {
        $now = [datetime]::UtcNow
        if ($now -lt $script:trayNextPaint) { return }
        $script:trayNextPaint = $now.AddMilliseconds(220)
        if ($now -ge $script:trayNextCheck) {
            $script:trayNextCheck = $now.AddSeconds(4)
            try {
                $accounts = @(Get-Accounts)
                $tasks = @(Get-Process -Name Signal -ErrorAction SilentlyContinue)
                try {
                    $ids = @($tasks | ForEach-Object { $_.Id } | Sort-Object)
                } finally { foreach ($task in $tasks) { $task.Dispose() } }
                $profiles = @($accounts | ForEach-Object { @($_.name,$_.dataDir,(Get-AccountNumber $_)) -join '|' })
                $signature = ($ids -join ',') + ';' + ($profiles -join ';')
                if ($script:trayLastSignature -ne $signature) {
                    $processes = @()
                    if ($ids.Count -and $accounts.Count) {
                        $processes = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop |
                            Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '(?:^|\s)--type=' })
                    }
                    $live = @{}
                    foreach ($account in $accounts) {
                        $matchesForAccount = @($processes | Where-Object { Test-SignalProcess $_ $account.dataDir })
                        if ($matchesForAccount.Count -ne 1) { continue }
                        $name = [string]$account.name
                        $number = Get-AccountNumber $account
                        $processId = [int]$matchesForAccount[0].ProcessId
                        $live[$name] = $true
                        $entry = $script:accountTrays[$name]
                        if ($entry -and ($entry.ProcessId -ne $processId -or $entry.Number -ne $number)) {
                            Remove-AccountTray $name
                            $entry = $null
                        }
                        if (!$entry) {
                            $script:accountTrays[$name] = @{
                                ProcessId = $processId; Number = $number
                                Badge = [AccountTrayBadge]::new($processId,[string]$number)
                            }
                        }
                    }
                    foreach ($name in @($script:accountTrays.Keys)) {
                        if (!$live.ContainsKey($name)) { Remove-AccountTray $name }
                    }
                    $script:trayLastSignature = $signature
                }
            } catch {
                $script:trayNextCheck = $now.AddSeconds(30)
                Write-Log ('Signal tray account lookup: ' + $_.Exception.Message)
            }
        }
        foreach ($entry in $script:accountTrays.Values) {
            $entry.Badge.RefreshPosition()
        }
    }


    # ---- Lifecycle bound to Beyond Translator ----
    # Once Beyond Translator (Application\wavebox.exe in this install) has been seen running, the panel
    # exits after it has been gone for ~8 seconds, stopping every Signal account and bridge it started.
    # Opened on its own (account management only), the panel keeps running until Beyond Translator starts.
    # Create Signal-web\panel-standalone.flag to switch this off.
    $script:translatorExe = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $Here) 'Application\wavebox.exe'))
    $script:bindToTranslator = -not (Test-Path -LiteralPath (Join-Path $Here 'panel-standalone.flag'))
    $script:translatorSeen = $false
    $script:stopAccountsOnExit = $false
    $script:translatorGoneSince = $null
    $script:translatorNextCheck = [DateTime]::MinValue
    $script:workbenchPidFile = Join-Path $env:LOCALAPPDATA 'BeyondTranslator\workbench.pid'
    function Test-TranslatorRunning {
        # Beyond workbench (Chrome / AdsPower launcher) writes its PID here while it runs.
        try {
            if (Test-Path -LiteralPath $script:workbenchPidFile) {
                $wbPid = [int]((Get-Content -Raw -LiteralPath $script:workbenchPidFile).Trim())
                $wb = Get-Process -Id $wbPid -ErrorAction SilentlyContinue
                if ($wb -and $wb.ProcessName -eq 'node') { return $true }
            }
        } catch {}
        foreach ($p in @(Get-Process -Name 'wavebox' -ErrorAction SilentlyContinue)) {
            try { if ($p.Path -and ([IO.Path]::GetFullPath($p.Path) -ieq $script:translatorExe)) { return $true } } catch {}
        }
        return $false
    }
    function Test-TranslatorAlive {
        if (-not $script:bindToTranslator) { return }
        $now = Get-Date
        if ($now -lt $script:translatorNextCheck) { return }
        $script:translatorNextCheck = $now.AddSeconds(2)
        if (Test-TranslatorRunning) { $script:translatorSeen = $true; $script:translatorGoneSince = $null; return }
        if (-not $script:translatorSeen) { return }
        if (-not $script:translatorGoneSince) { $script:translatorGoneSince = $now; return }
        if (($now - $script:translatorGoneSince).TotalSeconds -ge 8) {
            Write-Log 'Beyond Translator exited; stopping Signal accounts and panel'
            $script:stopAccountsOnExit = $true
            $script:exitRequested = $true
        }
    }
    Test-TranslatorAlive

    # ---- Keep tray-mode Signal awake ----
    # Real-time sync now comes from launch switches (no background throttling, no intensive
    # wake-up throttling), so the Signal window is left alone and behaves like normal Signal.
    # The old "parking" (shown off-screen with no taskbar button) made Signal believe its window
    # was visible: the tray icon toggled it away, opening it jumped from off-screen a second later,
    # and it interfered with normal desktop use. It is OFF by default and only kept as a fallback:
    # create Signal-web\signal-park.flag to switch it back on.
    # When parking is off, windows that an older panel left parked are handed back as normal
    # hidden tray windows (centered on screen for the next time they are opened).
    if (-not ('BtSignalPark' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class BtSignalPark {
    delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetLong(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetLong(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    const int GWL_EXSTYLE = -20;
    const long WS_EX_APPWINDOW = 0x00040000L, WS_EX_TOOLWINDOW = 0x00000080L;
    const uint NOSIZE = 0x0001, NOZORDER = 0x0004, NOACTIVATE = 0x0010, FRAMECHANGED = 0x0020, SHOWWINDOW = 0x0040;

    public static IntPtr[] MainWindows(int[] pids) {
        var set = new HashSet<int>(pids);
        var list = new List<IntPtr>();
        EnumWindows(delegate (IntPtr h, IntPtr l) {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (!set.Contains((int)pid) || GetWindow(h, 4) != IntPtr.Zero) return true;
            var c = new StringBuilder(256); GetClassName(h, c, 256);
            if (!c.ToString().StartsWith("Chrome_WidgetWin")) return true;
            var t = new StringBuilder(256); GetWindowText(h, t, 256);
            if (t.ToString().IndexOf("Signal", StringComparison.OrdinalIgnoreCase) < 0) return true;
            list.Add(h); return true;
        }, IntPtr.Zero);
        return list.ToArray();
    }
    public static bool IsForeground(IntPtr h) { return GetForegroundWindow() == h; }
    public static bool IsMinimized(IntPtr h) { return IsIconic(h); }
    // Show off-screen, behind everything, without activating it or giving it a taskbar button.
    public static long Park(IntPtr h, long knownEx) {
        long ex = knownEx != 0 ? knownEx : GetLong(h, GWL_EXSTYLE).ToInt64();
        SetLong(h, GWL_EXSTYLE, new IntPtr((ex & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW));
        SetWindowPos(h, new IntPtr(1), -32000, -32000, 0, 0, NOSIZE | NOACTIVATE | FRAMECHANGED | SHOWWINDOW);
        return ex;
    }
    // Back on screen as a normal window (the user opened it from the tray).
    public static void Unpark(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | FRAMECHANGED | SHOWWINDOW);
    }
    // Panel exiting: hand the window back to Signal exactly as a hidden tray window.
    public static void Restore(IntPtr h, long ex, int x, int y) {
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
    }
    public static int[] Size(IntPtr h) { RECT r; GetWindowRect(h, out r); return new int[] { r.Right - r.Left, r.Bottom - r.Top }; }
    // A window an older panel parked: visible, not minimized, far off-screen, with the tool-window
    // style the park added. Hand it back as a hidden tray window, centered for the next open.
    public static bool ReleaseIfParked(IntPtr h, int x, int y) {
        if (!IsWindowVisible(h) || IsIconic(h)) return false;
        RECT r; if (!GetWindowRect(h, out r) || r.Left > -30000 || r.Top > -30000) return false;
        long ex = GetLong(h, GWL_EXSTYLE).ToInt64();
        if ((ex & WS_EX_TOOLWINDOW) == 0) return false;
        ShowWindow(h, 0);
        SetLong(h, GWL_EXSTYLE, new IntPtr(ex & ~WS_EX_TOOLWINDOW));
        SetWindowPos(h, IntPtr.Zero, x, y, 0, 0, NOSIZE | NOZORDER | NOACTIVATE | FRAMECHANGED);
        return true;
    }
}
'@ -Language CSharp
    }
    $script:parkEnabled = Test-Path -LiteralPath (Join-Path $Here 'signal-park.flag')
    $script:releaseUntil = (Get-Date).AddSeconds(40)
    $script:releaseNext = [DateTime]::MinValue
    $script:parkState = @{}
    $script:parkPids = @()
    $script:parkPidsAt = [DateTime]::MinValue
    $script:parkNext = [DateTime]::MinValue
    function Get-ParkCenter([IntPtr]$h) {
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
        $size = [BtSignalPark]::Size($h)
        $w = [Math]::Min($size[0], $area.Width); $hh = [Math]::Min($size[1], $area.Height)
        return @([int]($area.X + ($area.Width - $w) / 2), [int]($area.Y + ($area.Height - $hh) / 2))
    }
    function Release-ParkedSignalWindows {
        # Only for the first ~40 seconds after the panel starts: undo parking left by an older panel.
        $now = Get-Date
        if ($now -gt $script:releaseUntil -or $now -lt $script:releaseNext) { return }
        $script:releaseNext = $now.AddSeconds(5)
        try {
            $procs = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction SilentlyContinue)
            $ids = New-Object System.Collections.Generic.List[int]
            foreach ($a in @(Get-Accounts)) { foreach ($p in $procs) { if (Test-SignalProcess $p $a.dataDir) { $ids.Add([int]$p.ProcessId) } } }
            if (-not $ids.Count) { return }
            foreach ($h in [BtSignalPark]::MainWindows([int[]]$ids.ToArray())) {
                $c = Get-ParkCenter $h
                if ([BtSignalPark]::ReleaseIfParked($h, $c[0], $c[1])) { Write-Log ('signal window released from off-screen parking: ' + $h.ToInt64()) }
            }
        } catch { Write-Log ('signal unpark: ' + $_.Exception.Message) }
    }
    function Update-SignalParking {
        if ($WorkerAccount) { return }
        if (-not $script:parkEnabled) { Release-ParkedSignalWindows; return }
        $now = Get-Date
        if ($now -lt $script:parkNext) { return }
        $script:parkNext = $now.AddSeconds(1)
        try {
            if (($now - $script:parkPidsAt).TotalSeconds -ge 10) {
                $script:parkPidsAt = $now
                $procs = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction SilentlyContinue)
                $ids = New-Object System.Collections.Generic.List[int]
                foreach ($a in @(Get-Accounts)) { foreach ($p in $procs) { if (Test-SignalProcess $p $a.dataDir) { $ids.Add([int]$p.ProcessId) } } }
                $script:parkPids = $ids.ToArray()
            }
            $seen = @{}
            if ($script:parkPids.Count) {
                foreach ($h in [BtSignalPark]::MainWindows([int[]]$script:parkPids)) {
                    $k = $h.ToInt64(); $seen[$k] = $true
                    $st = $script:parkState[$k]
                    if ($st -and $st.Parked) {
                        if ([BtSignalPark]::IsForeground($h)) {
                            $c = Get-ParkCenter $h
                            [BtSignalPark]::Unpark($h, $st.Ex, $c[0], $c[1]); $st.Parked = $false
                        } elseif (-not [BtSignalPark]::IsWindowVisible($h)) {
                            [void][BtSignalPark]::Park($h, $st.Ex)
                        }
                    } elseif (-not [BtSignalPark]::IsWindowVisible($h)) {
                        $ex = [BtSignalPark]::Park($h, $(if ($st) { $st.Ex } else { 0 }))
                        $script:parkState[$k] = @{ Parked = $true; Ex = $ex }
                    }
                }
            }
            foreach ($k in @($script:parkState.Keys)) { if (-not $seen.ContainsKey($k)) { $script:parkState.Remove($k) } }
        } catch { Write-Log ('signal parking: ' + $_.Exception.Message) }
    }
    function Restore-SignalParking {
        foreach ($k in @($script:parkState.Keys)) {
            $st = $script:parkState[$k]
            if (-not $st.Parked) { continue }
            try { $h = [IntPtr]$k; $c = Get-ParkCenter $h; [BtSignalPark]::Restore($h, $st.Ex, $c[0], $c[1]) } catch {}
        }
        $script:parkState = @{}
    }

    function Send-Json($res, $obj, $code) {
        if (-not $code) { $code = 200 }
        $bytes = [System.Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Depth 6 -Compress))
        $res.StatusCode = $code
        $res.ContentType = 'application/json; charset=utf-8'
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
        $res.Close()
    }
    function Send-Html($res, [string]$template = $HtmlPath) {
        $html = [IO.File]::ReadAllText($template, [Text.Encoding]::UTF8)
        $safeToken = [System.Net.WebUtility]::HtmlEncode($script:PanelToken)
        $res.Headers['Cache-Control'] = 'no-store'
        $html = $html.Replace('</head>', ('<meta name="bt-panel-token" content="' + $safeToken + '"></head>'))
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($html)
        $res.StatusCode = 200
        $res.ContentType = 'text/html; charset=utf-8'
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
        $res.Close()
    }
    function Test-PanelToken($req) {
        $value = [string]$req.Headers['Authorization']
        return $value -ceq ('Bearer ' + $script:PanelToken)
    }
    function Read-Body($req) {
        if ($req.ContentLength64 -lt 0 -or $req.ContentLength64 -gt 1048576) { throw '请求体过大或缺少长度' }
        $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
        try {
            $text = $reader.ReadToEnd()
            if ([Text.Encoding]::UTF8.GetByteCount($text) -gt 1048576) { throw '请求体过大' }
            if (-not $text) { return $null }
            return $text | ConvertFrom-Json
        } finally { $reader.Dispose() }
    }

    # Read-only: where Beyond keeps its data on this computer (for the data page in the browser).
    function Invoke-BeyondDataLocations($req, $res) {
        $origin = [string]$req.Headers['Origin']
        # Wavebox build and the Chrome/AdsPower patch build of Beyond.
        $extensionOrigin = if ($script:BeyondExtensionOrigins -ccontains $origin) { $origin } else { $script:BeyondExtensionOrigins[0] }
        if (-not [System.Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -or [string]$req.Headers['Host'] -ne '127.0.0.1:7790' -or $origin -ne $extensionOrigin) {
            Send-Json $res @{ error = '仅供本机指挥舱读取' } 403
            return
        }
        $res.Headers['Access-Control-Allow-Origin'] = $origin
        $res.Headers['Vary'] = 'Origin'
        if ($req.HttpMethod -ne 'GET') { Send-Json $res @{ error = '只读接口' } 405; return }
        $web = @()
        $roots = @()
        if ($env:BT_PROFILE) { $roots += $env:BT_PROFILE }
        $roots += (Join-Path $env:LOCALAPPDATA 'BeyondTranslator-Test\User Data')
        foreach ($r in ($roots | Select-Object -Unique)) {
            if (-not (Test-Path -LiteralPath $r)) { continue }
            foreach ($d in @(Get-ChildItem -LiteralPath $r -Directory -ErrorAction SilentlyContinue)) {
                $ext = Join-Path $d.FullName 'Local Extension Settings\ckimpoegidoklmlkmkccfmbdmfigmgfm'
                if (Test-Path -LiteralPath $ext) {
                    $size = (Get-ChildItem -LiteralPath $ext -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
                    $web += [pscustomobject]@{ profile = $d.Name; path = $ext; userData = $r; bytes = [int64]$size; modified = (Get-Item -LiteralPath $ext).LastWriteTime.ToString('yyyy-MM-dd HH:mm') }
                }
            }
        }
        $accounts = @(Get-Accounts | ForEach-Object { [pscustomobject]@{ name = [string]$_.name; note = [string]$_.note; dataDir = [string]$_.dataDir } })
        Send-Json $res @{ web = $web; signalRoot = $Root; signalDataRoot = $DataRoot; signalBridge = $Work; signalNotes = (Join-Path $Work 'notes-v2'); accounts = $accounts }
    }

    function Invoke-BeyondTranslationLibrary($req, $res) {
        $libraryOrigin = 'http://127.0.0.1:7790'
        $origin = [string]$req.Headers['Origin']
        $extensionOrigin = if ($script:BeyondExtensionOrigins -ccontains $origin) { $origin } else { $script:BeyondExtensionOrigins[0] }
        $site = [string]$req.Headers['Sec-Fetch-Site']
        $trustedOrigin = $origin -eq $libraryOrigin -or $origin -eq $extensionOrigin
        $trustedClient = (-not $origin) -and ((-not $site) -or $site -eq 'none')
        if (-not [System.Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -or
            [string]$req.Headers['Host'] -ne '127.0.0.1:7790' -or
            (-not $trustedOrigin -and -not $trustedClient)) {
            Send-Json $res @{ error='统一通道库仅供本机指挥舱使用' } 403
            return
        }
        if ($trustedOrigin) {
            $res.Headers['Access-Control-Allow-Origin'] = $origin
            $res.Headers['Vary'] = 'Origin'
        }
        if ($req.HttpMethod -eq 'OPTIONS') {
            $requestedHeaders = ([string]$req.Headers['Access-Control-Request-Headers']).ToLowerInvariant().Split(',')
            if (-not $trustedOrigin -or $req.Headers['Access-Control-Request-Method'] -ne 'POST' -or
                @($requestedHeaders | Where-Object { $_.Trim() -and $_.Trim() -notin @('content-type','x-beyond-channels') }).Count -gt 0) {
                Send-Json $res @{ error='统一库预检来源无效' } 403
                return
            }
            $res.Headers['Access-Control-Allow-Methods'] = 'POST'
            $res.Headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Beyond-Channels'
            $res.StatusCode = 204
            $res.Close()
            return
        }
        if ($req.HttpMethod -ne 'POST' -or $req.Headers['X-Beyond-Channels'] -ne '1') {
            Send-Json $res @{ error='统一库请求无效' } 403
            return
        }
        if ($req.ContentLength64 -gt 2097152) {
            Send-Json $res @{ error='统一库请求过大' } 413
            return
        }
        $reader = New-Object System.IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8)
        $buffer = New-Object char[] 8192
        $builder = New-Object Text.StringBuilder
        try {
            while (($count = $reader.Read($buffer,0,$buffer.Length)) -gt 0) {
                [void]$builder.Append($buffer,0,$count)
                if ($builder.Length -gt 2097152) { throw '统一库请求过大' }
            }
        } finally { $reader.Dispose() }
        $payload = $builder.ToString()
        $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
        if ($bytes.Length -gt 2097152) { Send-Json $res @{ error='统一库请求过大' } 413; return }
        $node = Find-Node
        if (-not $node) { Send-Json $res @{ error='统一库需要 Node.js 22 或以上，请检查运行环境' } 503; return }
        $scriptPath = Join-Path $Here 'bt-channel-library.cjs'
        $storePath = Join-Path $Root 'translation-channels-v1.json'
        if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) { Send-Json $res @{ error='统一库程序缺失，请重新安装补丁' } 503; return }
        $process = New-Object Diagnostics.Process
        $process.StartInfo.FileName = $node
        $process.StartInfo.Arguments = '"' + $scriptPath + '" "' + $storePath + '"'
        $process.StartInfo.UseShellExecute = $false
        $process.StartInfo.CreateNoWindow = $true
        $process.StartInfo.RedirectStandardInput = $true
        $process.StartInfo.RedirectStandardOutput = $true
        $process.StartInfo.RedirectStandardError = $true
        $process.StartInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
        try {
            [void]$process.Start()
            $stdout = $process.StandardOutput.ReadToEndAsync()
            $stderr = $process.StandardError.ReadToEndAsync()
            $process.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
            $process.StandardInput.BaseStream.Close()
            if (-not $process.WaitForExit(10000)) { try { $process.Kill() } catch {}; throw '统一库响应超时，原数据保留' }
            $result = ([string]$stdout.GetAwaiter().GetResult()) | ConvertFrom-Json
            if ($process.ExitCode -ne 0 -or $null -eq $result) { throw '统一库响应无效，原数据保留' }
            if ($result.ok -eq $true) { Send-Json $res $result.value; return }
            $code = 500
            if ([int]$result.status -in @(400,409,413,423)) { $code=[int]$result.status }
            Send-Json $res @{ error=[string]$result.error } $code
        } finally { $process.Dispose() }
    }


    while ($script:listener.IsListening -and -not $script:exitRequested) {
        Update-TranscriptionCheck
        Pump-StartQueue
        Update-AccountTrays
        $async = $script:listener.BeginGetContext($null, $null)
        while (-not $async.IsCompleted -and -not $script:exitRequested) {
            Update-AccountTrays
            Test-TranslatorAlive
            Update-SignalParking
            Update-TranscriptionCheck
            Pump-StartQueue
            [System.Windows.Forms.Application]::DoEvents()
            # Wake at once when a request arrives; otherwise tick slowly while nothing is starting.
            $busyTick = $script:startWorker -or $script:transcriptionWorker -or @($script:startQueue).Count -gt 0
            [void]$async.AsyncWaitHandle.WaitOne($(if ($busyTick) { 80 } else { 250 }))
        }
        if ($script:exitRequested) { break }
        $ctx = $script:listener.EndGetContext($async)
        $req = $ctx.Request
        $res = $ctx.Response
        try {
            $path = $req.Url.AbsolutePath
            $res.Headers['Cache-Control'] = 'no-store'
            $res.Headers['X-Content-Type-Options'] = 'nosniff'
            # 只认本机地址：HttpListener 不检查 Host，挡住 DNS 重绑定（恶意网站把自己的域名解析到 127.0.0.1 来读面板）
            $reqHost = [string]$req.Headers['Host']
            if (-not ($reqHost -ceq "127.0.0.1:$PanelPort" -or $reqHost -eq "localhost:$PanelPort")) {
                $res.Headers['X-Frame-Options'] = 'DENY'
                Send-Json $res @{ error = '拒绝其他网站访问本机账户面板' } 403
                continue
            }
            $settingsFrame = $req.HttpMethod -ceq 'GET' -and $req.RawUrl -ceq '/?manage=1&embed=cockpit' -and
                $req.Headers['Host'] -ceq '127.0.0.1:7790' -and [Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -and
                $req.Headers['Sec-Fetch-Mode'] -ceq 'navigate' -and $req.Headers['Sec-Fetch-Dest'] -ceq 'iframe' -and
                $req.Headers['Referer'] -ceq 'https://beyond.ui/'
            if ($settingsFrame) {
                $res.Headers['Content-Security-Policy'] = 'frame-ancestors https://beyond.ui'
            } else {
                $res.Headers['X-Frame-Options'] = 'DENY'
            }
            if ($path -eq '/api/bt-web-audio') { Invoke-BTWebAudio492 $req $res; continue }
            if ($path -eq '/api/bt-translation-library') { Invoke-BeyondTranslationLibrary $req $res; continue }
            if ($path -eq '/api/bt-media-bridges') {
                $origin = [string]$req.Headers['Origin']
                $site = [string]$req.Headers['Sec-Fetch-Site']
                $extension = $script:BeyondExtensionOrigins -ccontains $origin
                $localClient = !$origin -and $site -ne 'cross-site' -and $req.Headers['X-Beyond-Media'] -eq '1'
                if ($req.HttpMethod -ne 'GET' -or [string]$req.Headers['Host'] -ne '127.0.0.1:7790' -or ![Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address) -or (!$extension -and !$localClient)) {
                    Send-Json $res @{ error='local-extension-only' } 403; continue
                }
                if ($extension) { $res.Headers['Access-Control-Allow-Origin'] = $origin; $res.Headers['Vary'] = 'Origin' }
                $bridges = @(foreach ($account in (Get-Accounts)) {
                    if ((Get-BridgeStatus $account) -in @('ready','linking')) {
                        [pscustomobject]@{ name=[string]$account.name; url=('http://127.0.0.1:' + $account.webPort) }
                    }
                })
                Send-Json $res @{ bridges=$bridges }; continue
            }
            if ($path -eq '/api/bt-data-locations') { Invoke-BeyondDataLocations $req $res; continue }
            $origin = [string]$req.Headers['Origin']
            $entryNavigation = $req.HttpMethod -eq 'GET' -and $path -eq '/' -and
                $req.Headers['Sec-Fetch-Mode'] -eq 'navigate' -and $req.Headers['Sec-Fetch-Dest'] -eq 'document'
            if (-not $entryNavigation -and -not $settingsFrame -and (($origin -and $origin -ne $prefix.TrimEnd('/')) -or $req.Headers['Sec-Fetch-Site'] -eq 'cross-site')) {
                Send-Json $res @{ error = '拒绝其他网站访问本机账户面板' } 403
                continue
            }
            $isPanelToken = Test-PanelToken $req
            $readOnlyApi = $path -in @('/api/state','/api/cockpit-health')
            if ($path -notin @('/','/bt-signal.js','/bt-signal.css','/bt-logo.png') -and $path.StartsWith('/api/') -and -not $readOnlyApi -and -not $isPanelToken) {
                Send-Json $res @{ error = '面板会话无效，请刷新账户面板' } 401
                continue
            }
            if ($path.StartsWith('/api/') -and $req.HttpMethod -ne 'GET' -and $req.Headers['X-Signal-Panel'] -ne '1') {
                Send-Json $res @{ error = '请刷新账户面板后重试' } 403
                continue
            }
            if ($path -eq '/' -and $req.HttpMethod -eq 'GET') {
                if ($req.QueryString['manage'] -eq '1' -or $req.QueryString['wait'] -or $req.QueryString['workspace']) { Send-Html $res } else { Send-Html $res (Join-Path $Here 'bt-signal.html') }
                continue
            }
            if ($path -in @('/bt-signal.js','/bt-signal.css','/bt-logo.png') -and $req.HttpMethod -eq 'GET') { Send-BTSignalAsset $res $path.Substring(1); continue }
            if ($path -eq '/api/bt-workspace' -and $req.HttpMethod -eq 'POST') {
                if ($req.ContentLength64 -gt 16384 -or $req.ContentLength64 -lt 0) { Send-Json $res @{ error='请求内容过大或缺少长度' } 413; continue }
                Send-Json $res (Invoke-BTWorkspace (Read-Body $req)); continue
            }
            if ($path -eq '/api/cockpit-health' -and $req.HttpMethod -eq 'GET') { Send-Json $res (Get-CockpitHealth); continue }
            if ($path -eq '/api/state' -and $req.HttpMethod -eq 'GET') { Send-Json $res (Get-View); continue }
            if ($path -eq '/api/storage' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                if (-not $body -or -not $body.target) { throw '请选择新存储目录' }
                Stop-TranscriptionCheck
                $script:transcriptionCheck = $null
                Move-Storage ([string]$body.target) ([bool]$body.cleanup) | Out-Null
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/transcription-check' -and $req.HttpMethod -eq 'POST') {
                $script:transcriptionCheck = Start-TranscriptionCheck
                Send-Json $res $script:transcriptionCheck
                continue
            }
            if ($path -match '^/api/lan/(Account[0-9]+)(/firewall)?$' -and $req.HttpMethod -eq 'POST') {
                $name = $Matches[1]
                $firewall = [bool]$Matches[2]
                $account = @(Get-Accounts | Where-Object { $_.name -ceq $name }) | Select-Object -First 1
                if (-not $account) { throw '账号不存在' }
                if ((Get-BridgeStatus $account) -ne 'ready') { throw '请先启动此账号，再设置局域网共享' }
                $body = Read-Body $req
                $originUrl = 'http://127.0.0.1:' + $account.webPort
                $route = '/api/lan'
                if ($firewall) { $route += '/firewall' }
                $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))
                try {
                    $result = Invoke-RestMethod -Uri ($originUrl + $route) -Method Post -Headers @{ Origin=$originUrl } -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 90
                } catch {
                    $detail = $_.ErrorDetails.Message
                    if ($detail) { try { $detail = ($detail | ConvertFrom-Json).message } catch {} }
                    if (-not $detail) { $detail = '共享设置失败，请检查账号是否运行及 Node.js 是否已更新' }
                    throw $detail
                }
                Send-Json $res $result
                continue
            }
            if ($path -eq '/api/accounts' -and $req.HttpMethod -eq 'POST') {
                $newName = New-Account
                $script:lastError = ''
                $script:accountErrors[$newName] = ''
                $script:startQueue += $newName
                Update-StartPending
                Pump-StartQueue
                $view = Get-View
                $view | Add-Member -NotePropertyName addedAccountName -NotePropertyValue $newName -Force
                Send-Json $res $view
                continue
            }
            if ($path -eq '/api/desktop-shortcut' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                $found = @(Get-Accounts | Where-Object { $_.name -ceq $body.name })
                if ($found.Count -ne 1) { Send-Json $res @{ error='找不到唯一对应的账号，请刷新面板后重试' } 400; continue }
                $file = Save-DesktopShortcut $found[0] ([Environment]::GetFolderPath('DesktopDirectory'))
                Send-Json $res @{ fileName=$file; usesPanelProxy=[bool]$found[0].proxy }
                continue
            }
            if ($path -eq '/api/start' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                $targets = @(Get-Accounts)
                if ($body -and $body.name) { $targets = @($targets | Where-Object { $_.name -eq $body.name }) }
                $script:lastError = ''
                foreach ($a in $targets) {
                    $script:accountErrors[$a.name] = ''
                    if ($script:pending -notcontains $a.name) { $script:startQueue += $a.name }
                }
                Update-StartPending
                Pump-StartQueue
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/stop' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                $targets = @(Get-Accounts)
                if ($body -and $body.name) { $targets = @($targets | Where-Object { $_.name -eq $body.name }) }
                foreach ($a in $targets) { Stop-One $a.name }
                Send-Json $res (Get-View)
                continue
            }
            if ($path -match '^/api/accounts/([^/]+)$' -and $req.HttpMethod -eq 'DELETE') {
                $name = [Uri]::UnescapeDataString($Matches[1])
                $body = Read-Body $req
                Remove-Account $name ([string]$body.confirmName)
                Send-Json $res (Get-View)
                continue
            }
            if ($path -match '^/api/accounts/([^/]+)$' -and $req.HttpMethod -eq 'PATCH') {
                $name = [Uri]::UnescapeDataString($Matches[1])
                $body = Read-Body $req
                $items = @()
                foreach ($a in @(Get-Accounts)) {
                    if ($a.name -eq $name -and $body) {
                        $props = @($body.PSObject.Properties.Name)
                        if ($props -contains 'autoStart') {
                            if ($body.autoStart -isnot [bool]) { throw '自动启动选项必须为布尔值' }
                            $a | Add-Member -NotePropertyName autoStart -NotePropertyValue $body.autoStart -Force
                        }
                        if ($props -contains 'showWindow') { $a.showWindow = [bool]$body.showWindow }
                        if ($props -contains 'note') { $a | Add-Member -NotePropertyName note -NotePropertyValue ([string]$body.note) -Force }
                        if ($props -contains 'proxy') { $a | Add-Member -NotePropertyName proxy -NotePropertyValue (ConvertTo-ProxyUrl ([string]$body.proxy)) -Force }
                    }
                    $items += $a
                }
                Save-Accounts $items
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/giphy' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                Save-GiphyKey $(if ($body) { $body.key } else { '' })
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/auto-start-accounts' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                if (-not $body -or $body.enabled -isnot [bool]) { throw '自动启动选项必须为布尔值' }
                Save-AutoStartAccounts $body.enabled
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/autostart' -and $req.HttpMethod -eq 'POST') {
                $body = Read-Body $req
                Set-Autostart ([bool]$body.enabled)
                Send-Json $res (Get-View)
                continue
            }
            if ($path -eq '/api/exit' -and $req.HttpMethod -eq 'POST') {
                Send-Json $res @{ ok = $true }
                $script:exitRequested = $true
                continue
            }
            Send-Json $res @{ error = 'not found' } 404
        } catch {
            Write-Log $_.Exception.Message
            try { Send-Json $res @{ error = $_.Exception.Message } 500 } catch {}
        }
    }
    try { Restore-SignalParking } catch {}
    if ($script:stopAccountsOnExit) {
        $script:startQueue = @()
        foreach ($row in @(Get-Runtime)) { try { Stop-One ([string]$row.name) } catch { Write-Log ('stop on exit: ' + $_.Exception.Message) } }
    }
    Stop-TranscriptionCheck
    Stop-BTWebAudio492
    if ($script:accountTrays) { foreach ($name in @($script:accountTrays.Keys)) { Remove-AccountTray $name } }
    try { $script:notify.Visible = $false; $script:notify.Dispose(); $script:brandTrayIcon.Dispose() } catch {}
    try { $script:listener.Stop() } catch {}
    Write-Log 'panel exited'
} catch {
    Show-Fail $_.Exception.Message
    exit 1
}
finally {
    if(Get-Command Stop-BTWebAudio492 -ErrorAction SilentlyContinue){Stop-BTWebAudio492}
    try { if ($panelInstanceOwned -and (Test-Path -LiteralPath $PanelTokenPath)) { Remove-Item -LiteralPath $PanelTokenPath -Force -ErrorAction SilentlyContinue } } catch {}
    if ($panelInstanceMutex) {
        if ($panelInstanceOwned) { try { $panelInstanceMutex.ReleaseMutex() } catch {} }
        $panelInstanceMutex.Dispose()
    }
}
