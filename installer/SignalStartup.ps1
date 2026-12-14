    # Signal 自己挑调试端口（--remote-debugging-port=0），启动后把实际端口写进账号目录的 DevToolsActivePort。
    # 账号设置里的 cdpPort 只当账号编号用（网页端的联系人、备注等按它分目录），不再拿来连接。
    function Get-SignalDebugPort($account, [int]$expectedPid = 0) {
        $file = Join-Path ([string]$account.dataDir) 'DevToolsActivePort'
        try { $first = @([IO.File]::ReadAllLines($file))[0] } catch { return 0 }
        $port = As-Int $first
        if ($port -lt 1024 -or $port -gt 65535) { return 0 }
        if ($expectedPid -gt 0) {
            $owners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty OwningProcess -Unique)
            if ($owners.Count -ne 1 -or [int]$owners[0] -ne $expectedPid) { return 0 }
        }
        return $port
    }
    function Clear-SignalDebugPort($account) {
        $file = Join-Path ([string]$account.dataDir) 'DevToolsActivePort'
        try { if ([IO.File]::Exists($file)) { [IO.File]::Delete($file) } } catch { throw ('无法清理上次留下的调试端口记录：' + $_.Exception.Message) }
    }
    function Wait-ExistingSignal($account, $signal) {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            $matched = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop | Where-Object {
                (Test-SignalProcess $_ $account.dataDir) -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)'
            })
            $valid = @($matched | Where-Object {
                $_.ExecutablePath -eq $signal -and $_.CommandLine -match '(?:^|\s)--remote-debugging-port=\d+(?=\s|$)'
            })
            if ($valid.Count -gt 1) { throw '此账号目录同时有两个 Signal 在运行，已停止连接。请从托盘退出多余的实例后重试。' }
            if ($valid.Count -eq 1) {
                $port = Get-SignalDebugPort $account ([int]$valid[0].ProcessId)
                if ($port -and (Test-Url "http://127.0.0.1:$port/json/version")) { return [int]$valid[0].ProcessId }
            }
            if ($timer.Elapsed.TotalSeconds -ge 3 -and !$valid.Count) {
                if (!$matched.Count) { throw '此账号的 Signal 主进程已退出或只剩辅助进程，请稍后重试。' }
                throw '此账号的 Signal 是从别处打开的（没有开调试端口，网页端连不上）。请从托盘退出这个 Signal，再用原账号重试。'
            }
            Start-Sleep -Milliseconds 650
        } while ($timer.Elapsed.TotalSeconds -lt 50)
        throw '此账号的 Signal 已运行，但 50 秒内没有准备好调试端口。请从托盘退出对应实例后重试，无需添加新账号。'
    }
