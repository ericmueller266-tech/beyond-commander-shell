    # 官方 Signal 自动更新后的自动恢复（BT_SIGNAL_UPDATE_WATCH_V1）。
    # 官方更新要替换所有账号共用的 Signal.exe：它会关掉所有正在运行的 Signal，装完后只用默认资料目录重新打开一个
    # （没有账号目录、没有调试端口，看起来像要重新登录）。这里在面板里盯着：
    #   1. 每 4 秒记下哪些账号的 Signal 开着、网页端是否开着；默认资料目录的 Signal 是否本来就开着。
    #   2. 发现 Signal.exe 版本变了，等安装程序结束、文件稳定 10 秒。
    #   3. 关掉更新顺带打开的默认资料目录 Signal（只在它更新前没开着、且是更新后才出现时）。
    #   4. 用原来的账号目录、带调试端口重新打开更新前开着的账号；网页端按 DevToolsActivePort 自己重连，
    #      45 秒还没连上的，再走一次正常的“启动”。账号数据都在各自目录里，不需要重新登录。
    function Get-SignalUpdateStamp([string]$exe) {
        if (-not $exe -or -not [IO.File]::Exists($exe)) { return $null }
        try {
            $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
            return ([string]$info.FileVersion) + '|' + [IO.File]::GetLastWriteTimeUtc($exe).Ticks
        } catch { return $null }
    }
    function Test-SignalInstallerRunning {
        $setup = @(Get-Process -ErrorAction SilentlyContinue | Where-Object {
            $_.ProcessName -match '(?i)^signal.*(setup|install|-win-)' -or $_.ProcessName -match '(?i)^(un)?install.*signal'
        })
        foreach ($p in $setup) { $p.Dispose() }
        return $setup.Count -gt 0
    }
    function Watch-SignalUpdate {
        if ($WorkerAccount) { return }
        $now = if ($script:updClock) { $script:updClock } else { [datetime]::UtcNow }   # updClock 只给测试用
        if ($script:updNext -and $now -lt $script:updNext) { return }
        $script:updNext = $now.AddSeconds(4)
        try {
            if (-not $script:updLive) { $script:updLive = @{}; $script:updBridge = @{} }
            if (-not $script:updExe -or -not $script:updExeAt -or ($now - $script:updExeAt).TotalSeconds -ge 60) {
                $found = Find-Signal
                if ($found) { $script:updExe = $found }
                $script:updExeAt = $now
            }
            $exe = $script:updExe
            if (-not $exe) { return }
            $accounts = @(Get-Accounts | Where-Object { [string]$_.name -cmatch '^Account[0-9]+$' })
            # Restoring a list can replace the profile behind an existing name.
            # Keep independent values, not references to mutable account rows.
            $profiles = @{}
            foreach ($a in $accounts) {
                $profiles[[string]$a.name] = [string]$a.dataDir + '|' + [string]$a.cdpPort + '|' + [string]$a.webPort
            }
            foreach ($name in $script:updProfiles.Keys) {
                if ($profiles[$name] -ceq $script:updProfiles[$name]) { continue }
                $script:updLive.Remove($name)
                $script:updBridge.Remove($name)
                if ($script:updPending) {
                    $script:updPending.names = @($script:updPending.names | Where-Object { $_ -cne $name })
                    $script:updPending.bridges = @($script:updPending.bridges | Where-Object { $_ -cne $name })
                }
            }
            $script:updProfiles = $profiles
            $procs = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe' OR Name='node.exe'" -ErrorAction SilentlyContinue)
            $mains = @($procs | Where-Object { $_.Name -eq 'Signal.exe' -and $_.CommandLine -and $_.CommandLine -notmatch '(?:^|\s)--type(?:=|\s)' })
            if ('BeyondUpdateIndex' -as [type]) {
                $index = [BeyondUpdateIndex]::new()
                foreach ($p in $mains) { $index.AddMain([string]$p.CommandLine) }
                foreach ($p in $procs) {
                    if ($p.Name -eq 'node.exe') { $index.AddBridge([string]$p.CommandLine) }
                }
                foreach ($a in $accounts) {
                    $name = [string]$a.name
                    if ($index.HasMain([string]$a.dataDir)) { $script:updLive[$name] = $now }
                    if ($index.HasBridge($name)) { $script:updBridge[$name] = $now }
                }
            } else {
                foreach ($a in $accounts) {
                    $name = [string]$a.name
                    if (@($mains | Where-Object { Test-SignalProcess $_ $a.dataDir }).Count) { $script:updLive[$name] = $now }
                    $tag = '(?:^|\s)--signal-panel-account=' + [Regex]::Escape($name) + '(?=\s|$)'
                    if (@($procs | Where-Object { $_.Name -eq 'node.exe' -and [string]$_.CommandLine -match $tag }).Count) { $script:updBridge[$name] = $now }
                }
            }
            $defaults = @($mains | Where-Object { $_.CommandLine -notmatch '--user-data-dir' })

            $stamp = Get-SignalUpdateStamp $exe
            if ($defaults.Count -and !$script:updPending -and $stamp -and (!$script:updStamp -or $stamp -eq $script:updStamp)) { $script:updDefaultAt = $now }
            if (-not $script:updPending) {
                if ($stamp -and $script:updStamp -and $stamp -ne $script:updStamp) {
                    $since = $now.AddMinutes(-3)
                    $names = @($script:updLive.Keys | Where-Object { $script:updLive[$_] -ge $since } | Sort-Object)
                    $script:updPending = @{
                        at = $now; names = $names; stable = $now; stamp = $stamp
                        bridges = @($names | Where-Object { $script:updBridge[$_] -and $script:updBridge[$_] -ge $since })
                        keepDefault = [bool]($script:updDefaultAt -and $script:updDefaultAt -ge $now.AddMinutes(-3))   # 用户自己本来就开着默认资料目录的 Signal：不动它
                    }
                    Write-Log ('检测到 Signal 已更新：' + $script:updStamp.Split('|')[0] + ' → ' + $stamp.Split('|')[0] + '；更新前开着的账号：' + ($(if ($names.Count) { $names -join ', ' } else { '无' })))
                }
                if ($stamp) { $script:updStamp = $stamp }
            } else {
                $job = $script:updPending
                if (-not $stamp -or $stamp -ne $job.stamp) { $job.stamp = $stamp; $job.stable = $now; return }
                if (Test-SignalInstallerRunning) { $job.stable = $now; return }
                if (($now - $job.stable).TotalSeconds -lt 10) { return }
                if (-not $job.restored) {
                    $script:updStamp = $stamp
                    if ($job.names.Count -eq 0) { $script:updPending = $null; return }
                    if (-not $job.keepDefault) {
                        foreach ($p in $defaults) {
                            if ($p.ExecutablePath -ine $exe -or !$p.CreationDate -or $p.CreationDate.ToUniversalTime() -lt $job.at.AddMinutes(-3)) { continue }
                            # 只认独立的启动标志。普通启动和打开会话链接不代表安装器重启。
                            if ($p.CommandLine -cnotmatch '^(?:"[^"]+"|\S+)\s+(?:--updated|--start-in-tray)\s*$') { continue }
                            try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop; Write-Log ('已关闭更新后自动打开的默认 Signal（进程 ' + $p.ProcessId + '）') }
                            catch { Write-Log ('关闭更新后打开的默认 Signal 失败：' + $_.Exception.Message) }
                        }
                    }
                    $job.restored = $now
                    foreach ($name in $job.names) {
                        $a = @($accounts | Where-Object { $_.name -ceq $name }) | Select-Object -First 1
                        if (-not $a) { continue }
                        if ($script:startWorker -and $script:startWorker.name -eq $name) { continue }
                        if (@($script:startQueue) -contains $name) { continue }
                        if (@($mains | Where-Object { Test-SignalProcess $_ $a.dataDir }).Count) { continue }
                        try {
                            $pidStarted = Start-OfficialClient $a $exe
                            Update-Runtime $name ([pscustomobject]@{ name=$name; signalPid=$pidStarted; bridgePid=0 })
                            Write-Log ('Signal 更新后已重新打开 ' + $name)
                        } catch {
                            $script:accountErrors[$name] = 'Signal 更新后没能自动重新打开：' + $_.Exception.Message
                            Write-Log ('Signal 更新后重新打开 ' + $name + ' 失败：' + $_.Exception.Message)
                        }
                    }
                    $script:desktopView = $null
                    if ($job.bridges.Count -eq 0) { $script:updPending = $null }
                    return
                }
                if (($now - $job.restored).TotalSeconds -lt 45) { return }
                foreach ($name in $job.bridges) {
                    $a = @($accounts | Where-Object { $_.name -ceq $name }) | Select-Object -First 1
                    if (-not $a -or (Get-BridgeStatus $a) -in @('ready', 'linking')) { continue }
                    if ($script:startWorker -and $script:startWorker.name -eq $name) { continue }
                    if (@($script:startQueue) -notcontains $name) {
                        $script:accountErrors[$name] = ''
                        $script:startQueue += $name
                        Write-Log ('Signal 更新后 ' + $name + ' 的网页端没有自己连上，重新启动网页端')
                    }
                }
                Update-StartPending
                $script:updPending = $null
            }
        } catch { Write-Log ('Signal 更新检查出错：' + $_.Exception.Message) }
    }
