    function Repair-BundledNode([string]$target) {
        $expected = '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e'
        if ([IO.File]::Exists($target) -and (Get-FileHash -LiteralPath $target -ErrorAction Stop).Hash -eq $expected) { return }
        $backup = Join-Path $Here 'bundled\repair\node.bin'
        if (-not [IO.File]::Exists($backup)) { throw "缺少 Node.js 修复副本：$backup" }
        $dir = [IO.Path]::GetDirectoryName($target)
        [void][IO.Directory]::CreateDirectory($dir)
        $temp = Join-Path $dir ([Guid]::NewGuid().ToString('N') + '.tmp')
        try {
            [IO.File]::Copy($backup, $temp)
            if ((Get-FileHash -LiteralPath $temp -ErrorAction Stop).Hash -ne $expected) { throw 'Node.js 修复副本校验失败' }
            try {
                if ([IO.File]::Exists($target)) { [IO.File]::Replace($temp, $target, [System.Management.Automation.Language.NullString]::Value) }
                else { [IO.File]::Move($temp, $target) }
            } catch [IO.IOException] {
                if (-not [IO.File]::Exists($target) -or (Get-FileHash -LiteralPath $target -ErrorAction Stop).Hash -ne $expected) { throw }
            }
        } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
    }

    function Test-NodeCandidate([string]$candidate) {
        try { return Invoke-NodeVersion $candidate 5000 }
        catch [TimeoutException] { return Invoke-NodeVersion $candidate 15000 }
    }
