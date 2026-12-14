    # 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1）：资料留在原文件夹，只记下位置；面板里删除只移出列表，不删资料。
    function Test-SignalProfileDir([string]$dir) {
        if (-not $dir) { return $false }
        try { $dir = [IO.Path]::GetFullPath($dir.Trim().Trim('"')) } catch { return $false }
        if (-not [IO.Directory]::Exists($dir)) { return $false }
        return [IO.File]::Exists((Join-Path $dir 'config.json')) -or [IO.File]::Exists((Join-Path $dir 'sql\db.sqlite'))
    }
    function Get-SignalArgDir([string]$text) {
        if ($text -match '(?i)(?:^|\s)--user-data-dir=(?:"([^"]+)"|(\S+))') { if ($Matches[1]) { return $Matches[1] } else { return $Matches[2] } }
        return ''
    }
    function Find-ExternalProfiles {
        $known = @{}
        foreach ($a in @(Get-Accounts)) { try { $known[[IO.Path]::GetFullPath([string]$a.dataDir).TrimEnd('\').ToUpperInvariant()] = $true } catch {} }
        $root = ''
        try { $root = [IO.Path]::GetFullPath([string]$DataRoot).TrimEnd('\').ToUpperInvariant() + '\' } catch {}
        $found = [ordered]@{}
        $defaultDir = Join-Path $env:APPDATA 'Signal'
        function Add-Found([string]$dir, [string]$source, [bool]$running) {
            if (-not (Test-SignalProfileDir $dir)) { return }
            $full = [IO.Path]::GetFullPath($dir.Trim().Trim('"')).TrimEnd('\')
            $id = $full.ToUpperInvariant()
            if ($known.ContainsKey($id) -or ($root -and ($id + '\').StartsWith($root))) { return }
            if ($found.Contains($id)) { if ($running) { $found[$id].running = $true }; return }
            $found[$id] = [pscustomobject]@{ dataDir = $full; source = $source; running = $running; isDefault = ($id -eq $defaultDir.TrimEnd('\').ToUpperInvariant()) }
        }
        foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction SilentlyContinue)) {
            $cmd = [string]$p.CommandLine
            if (-not $cmd -or $cmd -match '(?:^|\s)--type(?:=|\s)') { continue }
            $dir = Get-SignalArgDir $cmd
            if (-not $dir) { $dir = $defaultDir }
            Add-Found $dir 'running' $true
        }
        Add-Found $defaultDir 'default' $false
        try {
            $shell = New-Object -ComObject WScript.Shell
            $places = @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('CommonDesktopDirectory'),
                [Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))
            foreach ($place in $places) {
                if (-not $place -or -not (Test-Path -LiteralPath $place)) { continue }
                foreach ($lnk in @(Get-ChildItem -LiteralPath $place -Filter '*.lnk' -Recurse -Depth 2 -ErrorAction SilentlyContinue | Select-Object -First 400)) {
                    try {
                        $s = $shell.CreateShortcut($lnk.FullName)
                        if ([IO.Path]::GetFileName([string]$s.TargetPath) -ine 'Signal.exe') { continue }
                        $dir = Get-SignalArgDir ([string]$s.Arguments)
                        if ($dir) { Add-Found $dir ('shortcut:' + $lnk.BaseName) $false }
                    } catch {}
                }
            }
        } catch {}
        return @($found.Values)
    }
    function Stop-ExternalSignal([string]$dir) {
        $full = [IO.Path]::GetFullPath($dir).TrimEnd('\')
        $isDefault = $full -ieq (Join-Path $env:APPDATA 'Signal').TrimEnd('\')
        $mains = @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction SilentlyContinue | Where-Object {
            $cmd = [string]$_.CommandLine
            $cmd -and $cmd -notmatch '(?:^|\s)--type(?:=|\s)' -and (
                ((Get-SignalArgDir $cmd) -and ([IO.Path]::GetFullPath((Get-SignalArgDir $cmd)).TrimEnd('\') -ieq $full)) -or
                ($isDefault -and -not (Get-SignalArgDir $cmd)))
        })
        foreach ($p in $mains) { try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction Stop; Write-Log ('导入前关闭外部 Signal（进程 ' + $p.ProcessId + '）') } catch {} }
        for ($i = 0; $i -lt 30 -and $mains.Count; $i++) {
            Start-Sleep -Milliseconds 200
            if (-not @($mains | Where-Object { Get-Process -Id ([int]$_.ProcessId) -ErrorAction SilentlyContinue }).Count) { break }
        }
    }
    function Import-ExternalAccount($body) {
        $dir = [string]$body.dataDir
        $match = @(Find-ExternalProfiles | Where-Object { $_.dataDir -ieq ([IO.Path]::GetFullPath($dir.Trim()).TrimEnd('\')) }) | Select-Object -First 1
        if (-not $match) { throw '没有找到这个 Signal 资料文件夹，或它已经在账号列表里了。请刷新后重试。' }
        if ($match.running) {
            if (-not $body.close) { throw '这个 Signal 正开着，需要先关掉一次再由指挥舱打开。' }
            Stop-ExternalSignal $match.dataDir
        }
        return New-Account -ExistingDir $match.dataDir
    }
