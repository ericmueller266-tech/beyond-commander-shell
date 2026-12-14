    function Invoke-OfficialProcess($info) {
        $client = [Diagnostics.Process]::Start($info)
        try { return $client.Id } finally { $client.Dispose() }
    }

    function Start-OfficialClient($account, $signal) {
        # NATIVE_ARGUMENTS
        $info = [Diagnostics.ProcessStartInfo]::new()
        $info.FileName = $signal
        $info.Arguments = $argLine
        $info.UseShellExecute = $false
        foreach ($key in 'HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY') {
            $info.EnvironmentVariables.Remove($key)
        }
        if ($proxyUrl) {
            foreach ($key in 'HTTPS_PROXY','HTTP_PROXY','ALL_PROXY') {
                $info.EnvironmentVariables[$key] = $proxyUrl
            }
            $info.EnvironmentVariables['NO_PROXY'] = 'localhost,127.0.0.1'
        }
        return (Invoke-OfficialProcess $info)
    }

    # Only the account registry and the official client are needed for desktop mode.
    # 指挥舱会反复查桌面端状态；扫进程慢，3 秒内的重复查询直接用上一次结果，免得面板被占住、网页端排队
    function Get-DesktopView {
        if ($script:desktopView -and ([datetime]::UtcNow - $script:desktopViewAt).TotalSeconds -lt 3) { return $script:desktopView }
        $native = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop |
            Where-Object { $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)' })
        $rows = @(foreach ($a in @(Get-Accounts)) {
            $live = @($native | Where-Object { Test-SignalProcess $_ $a.dataDir })
            [pscustomobject]@{
                name = $a.name
                dataDir = $a.dataDir
                note = [string]$a.note
                cdpPort = [int]$a.cdpPort
                webPort = [int]$a.webPort
                running = ($live.Count -gt 0)
            }
        })
        $script:desktopView = [pscustomobject]@{ signal = Find-Signal; accounts = $rows }
        $script:desktopViewAt = [datetime]::UtcNow
        return $script:desktopView
    }

    function Start-DesktopAccount($request) {
        $script:desktopView = $null
        $matchesForAccount = @(Get-Accounts | Where-Object {
            $_.name -ceq $request.name -and $_.dataDir -eq $request.dataDir -and
            [int]$_.cdpPort -eq [int]$request.cdpPort
        })
        if ($matchesForAccount.Count -ne 1 -or $request.name -cnotmatch '^Account[0-9]+$') {
            throw '账号已变化，请重新选择。'
        }
        $account = $matchesForAccount[0]
        $signal = Find-Signal
        if (!$signal) { throw '请先安装官方 Signal Desktop。' }
        $port = As-Int $account.cdpPort
        if ($port -lt 1024 -or $port -gt 65535) { throw '账号连接端口无效。' }
        # A web worker may already be starting this exact client. Never launch a second copy.
        if ($script:startWorker -and $script:startWorker.name -eq $account.name) {
            return @{ pending = $true }
        }
        $live = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop | Where-Object {
            (Test-SignalProcess $_ $account.dataDir) -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)'
        })
        if ($live.Count) {
            if ($live.Count -ne 1 -or $live[0].ExecutablePath -ne $signal -or
                $live[0].CommandLine -notmatch "(?:^|\s)--remote-debugging-port=$port(?=\s|$)") {
                throw '此账号已有不同的 Signal 实例在运行，请从托盘退出对应实例后重试。'
            }
            return @{ pending = $false }
        }
        if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
            throw "本机端口 $port 已被其他程序占用，未接管。"
        }
        $signalPid = Start-OfficialClient $account $signal
        Update-Runtime $account.name ([pscustomobject]@{ name=$account.name; signalPid=$signalPid; bridgePid=0 })
        return @{ pending = $false }
    }
