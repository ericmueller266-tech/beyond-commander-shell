        foreach ($c in $candidates) {
            $exe = ([string]$c).Trim().Trim('"')
            if ($exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) { return $exe }
        }
        # Other official installation directories, including custom drives.
        $paths = @()
        foreach ($baseDir in @($env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:LOCALAPPDATA)) {
            if ($baseDir) { $paths += (Join-Path $baseDir 'signal-desktop\Signal.exe') }
        }
        foreach ($rootKey in @('HKCU:\Software','HKLM:\Software','HKLM:\Software\WOW6432Node')) {
            foreach ($app in @(Get-ItemProperty -Path "$rootKey\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue)) {
                if ($app.DisplayName -notmatch '^Signal( Desktop)?( \d.*)?$') { continue }
                if ($app.InstallLocation) { $paths += [IO.Path]::Combine($app.InstallLocation.Trim('"'), 'Signal.exe') }
                if ($app.DisplayIcon) { $paths += ($app.DisplayIcon -replace ',\s*-?\d+$','').Trim('"') }
            }
        }
        foreach ($candidate in $paths) {
            try {
                $exe = [Environment]::ExpandEnvironmentVariables($candidate)
                if ($exe -notmatch '^[A-Za-z]:\\.+\\Signal\.exe$' -or !(Test-Path -LiteralPath $exe -PathType Leaf)) { continue }
                $sig = Get-AuthenticodeSignature -LiteralPath $exe -ErrorAction Stop
                if ($sig.Status -eq 'Valid' -and $sig.SignerCertificate.Subject -match '(?:^|,\s*)CN="?(?:Signal Messenger|Open Whisper Systems)(?:,? LLC)?"?(?:,|$)') { return $exe }
            } catch { continue }
        }
