    function Wait-ExistingSignal($account, $signal) {
        $port = As-Int $account.cdpPort
        if ($port -lt 1024 -or $port -gt 65535) { throw '账号连接端口无效。' }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        do {
            $owners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty OwningProcess -Unique)
            $matched = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop | Where-Object {
                (Test-SignalProcess $_ $account.dataDir) -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)'
            })
            $valid = @($matched | Where-Object {
                $_.ExecutablePath -eq $signal -and $_.CommandLine -match "(?:^|\s)--remote-debugging-port=$port(?=\s|$)"
            })
            if ($owners.Count) {
                if ($owners.Count -ne 1 -or $valid.Count -ne 1 -or $owners[0] -ne $valid[0].ProcessId) {
                    throw "连接端口 $port 与此账号的 Signal 不匹配，已停止连接。请检查其他翻译器是否同时运行。"
                }
                if (Test-Url "http://127.0.0.1:$port/json/version") { return [int]$valid[0].ProcessId }
            }
            if ($timer.Elapsed.TotalSeconds -ge 3 -and !$valid.Count) {
                if (!$matched.Count) { throw '此账号的 Signal 主进程已退出或只剩辅助进程，请稍后重试。' }
                throw '此账号目录已有 Signal 在使用，启动参数或程序路径不匹配。请从托盘退出对应实例，再用原账号重试。'
            }
            Start-Sleep -Milliseconds 650
        } while ($timer.Elapsed.TotalSeconds -lt 50)
        throw "此账号的 Signal 已运行，但本机端口 $port 等待 50 秒仍未就绪。请从托盘退出对应实例后重试，无需添加新账号。"
    }
