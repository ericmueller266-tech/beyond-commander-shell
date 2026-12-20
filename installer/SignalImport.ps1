    # 导入其他方式多开的 Signal（BT_IMPORT_ACCOUNT_V1）：资料留在原文件夹，只记下位置；面板里删除只移出列表，不删资料。
    function Test-SignalProfileDir([string]$dir) {
        if (-not $dir) { return $false }
        try { $dir = [IO.Path]::GetFullPath($dir.Trim().Trim('"')) } catch { return $false }
        if (-not [IO.Directory]::Exists($dir)) { return $false }
        return [IO.File]::Exists((Join-Path $dir 'config.json')) -or [IO.File]::Exists((Join-Path $dir 'sql\db.sqlite'))
    }
    # Empty means no switch. Null means ambiguous or malformed; never treat it as the default.
    function Get-SignalArgDir([string]$text) {
        if ($text -notmatch '(?i)--user-data-dir') { return '' }
        if ([regex]::Matches($text,'(?i)--user-data-dir').Count -ne 1) { return $null }
        $pattern = '(?i)(?:^|\s)(?:"--user-data-dir=([^"]+)"|"?--user-data-dir"?\s+(?:"([^"]+)"|([^\s"]+))|--user-data-dir=(?:"([^"]+)"|([^\s"]+)))(?=\s|$)'
        $m = [regex]::Match($text,$pattern)
        if (-not $m.Success) { return $null }
        $dir = ($m.Groups | Select-Object -Skip 1 | Where-Object Success | Select-Object -First 1).Value
        if ($dir -notmatch '^(?:[a-zA-Z]:\\|\\\\[^\\]+\\[^\\]+)' -or $dir -match '[*?]') { return $null }
        try { return [IO.Path]::GetFullPath($dir).TrimEnd('\') } catch { return $null }
    }
    function Get-ExternalSignalDir($process) {
        $cmd = [string]$process.CommandLine
        if (-not $cmd -or $cmd -match '(?:^|\s)"?--type(?:=|\s)') { return $null }
        $dir = Get-SignalArgDir $cmd
        if ($null -eq $dir) { return $null }
        if (!$dir) { return (Join-Path $env:APPDATA 'Signal') }
        return $dir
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
            $dir = Get-ExternalSignalDir $p
            if (!$dir) { continue }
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
    function Get-ExternalOwners([string]$dir) {
        foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='Signal.exe'" -ErrorAction Stop)) {
            if ((Get-ExternalSignalDir $p) -ieq $dir) { $p }
        }
    }
    function Stop-ExternalSignal([string]$dir) {
        $owners = @(Get-ExternalOwners $dir)
        if (!$owners.Count) { return }
        $hint = '请先从托盘退出这个 Signal 账号，再点导入。资料仍保留在原文件夹。'
        if ($owners.Count -ne 1) { throw $hint }
        $owner = $owners[0]
        $proc = Get-Process -Id ([int]$owner.ProcessId) -ErrorAction SilentlyContinue
        if (!$proc) { return }
        try {
            # A reused PID, a different binary or a tray-only window must not be closed.
            if (!$owner.CreationDate -or !$owner.ExecutablePath -or $proc.Path -ine $owner.ExecutablePath -or
                $proc.ProcessName -ine 'Signal' -or
                [Math]::Abs(($proc.StartTime.ToUniversalTime() - $owner.CreationDate.ToUniversalTime()).Ticks) -ge 10000) { throw $hint }
            if (!$proc.CloseMainWindow() -or !$proc.WaitForExit(5000)) { throw $hint }
        } finally { $proc.Dispose() }
    }
    function Import-ExternalAccount($body) {
        $dir = [string]$body.dataDir
        if ([string]::IsNullOrWhiteSpace($dir)) { throw '请选择 Signal 资料文件夹。' }
        try { $dir = [IO.Path]::GetFullPath($dir.Trim()).TrimEnd('\') }
        catch { throw 'Signal 资料文件夹路径无效。' }
        $match = @(Find-ExternalProfiles | Where-Object { $_.dataDir -ieq $dir }) | Select-Object -First 1
        if (-not $match) { throw '没有找到这个 Signal 资料文件夹，或它已经在账号列表里了。请刷新后重试。' }
        if ($match.running) {
            if ($body.close -isnot [bool] -or !$body.close) { throw '这个 Signal 正开着，需要先关掉一次再由指挥舱打开。' }
            Stop-ExternalSignal $match.dataDir
        }
        if (@(Get-ExternalOwners $match.dataDir).Count) { throw '该 Signal 仍在运行，请先从托盘退出后重试。' }
        return New-Account -ExistingDir $match.dataDir
    }
