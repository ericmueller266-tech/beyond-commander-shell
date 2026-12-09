# 构建时把 PowerShell 脚本里的 `Add-Type -TypeDefinition @'...'@`（现场编译一段 C#）提前编译成 DLL。
# 为什么：客户电脑上 PowerShell 现场编译 C#（调用编译器、在临时文件夹生成程序再加载）是杀毒软件盯得最紧的写法之一。
# 做法：用 Windows PowerShell 5.1 自己的 Add-Type 原样编译（同一个编译器、同样的引用），输出到脚本旁边的 precompiled 文件夹；
#       脚本里这一句换成「有预编译 DLL 就直接加载，没有才照旧现场编译」，功能不变、万一缺文件也不会坏。
# DLL 文件名带 C# 源码的指纹：源码变了名字就变，升级时新旧文件不会互相覆盖（正在运行的面板锁着旧 DLL 也不影响安装）。
# 必须用 Windows PowerShell 5.1（powershell.exe）运行：编出来的是 .NET Framework 程序集，和客户电脑上跑脚本的 PowerShell 一致。
param([Parameter(Mandatory)][string[]]$Files)
$ErrorActionPreference = 'Stop'
# 用 powershell.exe -File 调用时，逗号分隔的列表会变成一个字符串：拆开
$Files = @($Files | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
if ($PSVersionTable.PSEdition -ne 'Desktop') { throw 'Run this with Windows PowerShell 5.1 (powershell.exe), not pwsh' }
$utf8Bom = New-Object Text.UTF8Encoding $true
$total = 0
foreach ($file in $Files) {
    $path = (Resolve-Path -LiteralPath $file).Path
    $dir = Split-Path -Parent $path
    $base = [IO.Path]::GetFileNameWithoutExtension($path)
    $bytes = [IO.File]::ReadAllBytes($path)
    $hadBom = $bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191
    $text = [IO.File]::ReadAllText($path)
    $tokens = $null; $errors = $null
    $ast = [Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$errors)
    if ($errors.Count) { throw "$file has syntax errors before precompiling: $($errors[0].Message)" }
    $commands = @($ast.FindAll({ param($n)
        $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Add-Type' -and
        @($n.CommandElements | Where-Object { $_ -is [Management.Automation.Language.CommandParameterAst] -and $_.ParameterName -eq 'TypeDefinition' }).Count -eq 1
    }, $true))
    if (-not $commands.Count) { Write-Host "$file : no Add-Type -TypeDefinition"; continue }
    $outDir = Join-Path $dir 'precompiled'
    New-Item -ItemType Directory -Force $outDir | Out-Null
    $edits = @()
    $i = 0
    foreach ($cmd in $commands) {
        $i++
        $els = @($cmd.CommandElements)
        $k = -1
        for ($j = 0; $j -lt $els.Count; $j++) { if ($els[$j] -is [Management.Automation.Language.CommandParameterAst] -and $els[$j].ParameterName -eq 'TypeDefinition') { $k = $j; break } }
        if ($k -lt 0 -or $k + 1 -ge $els.Count) { throw "$file Add-Type #$i : -TypeDefinition has no value" }
        $src = $els[$k + 1]
        if ($src -isnot [Management.Automation.Language.StringConstantExpressionAst]) { throw "$file Add-Type #$i : source is not a literal string" }
        foreach ($e in $els) { if ($e -is [Management.Automation.Language.VariableExpressionAst] -or $e -is [Management.Automation.Language.ExpandableStringExpressionAst]) { throw "$file Add-Type #$i : uses variables" } }
        $sha = [Security.Cryptography.SHA256]::Create()
        $hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($cmd.Extent.Text)) | Select-Object -First 6 | ForEach-Object { $_.ToString('x2') })
        $name = "$base-$i-$hash.dll"
        $dll = Join-Path $outDir $name
        # 每段在单独的 Windows PowerShell 里编译：同名类型不会在同一个会话里打架
        $compile = $cmd.Extent.Text + " -OutputAssembly '" + $dll.Replace("'", "''") + "' -OutputType Library"
        $script = Join-Path $env:TEMP ("precompile-" + [guid]::NewGuid().ToString('N') + '.ps1')
        [IO.File]::WriteAllText($script, "`$ErrorActionPreference='Stop'`n" + $compile + "`n", $utf8Bom)
        try {
            & (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File $script
            if ($LASTEXITCODE -or -not (Test-Path -LiteralPath $dll)) { throw "$file Add-Type #$i failed to compile" }
        } finally { Remove-Item -LiteralPath $script -Force -ErrorAction SilentlyContinue }
        $passThru = @($els | Where-Object { $_ -is [Management.Automation.Language.CommandParameterAst] -and $_.ParameterName -eq 'PassThru' }).Count -gt 0
        $load = "Add-Type -Path `$__btDll" + $(if ($passThru) { ' -PassThru' } else { '' })
        $replacement = "`$(`$__btDll = if (`$PSScriptRoot) { Join-Path `$PSScriptRoot 'precompiled\$name' } else { '' }; if (`$__btDll -and (Test-Path -LiteralPath `$__btDll)) { $load } else { " + $cmd.Extent.Text + " })"
        $edits += [pscustomobject]@{ Start = $cmd.Extent.StartOffset; End = $cmd.Extent.EndOffset; Text = $replacement }
        Write-Host ("{0} : Add-Type #{1} -> precompiled\{2} ({3:n0} bytes)" -f $file, $i, $name, (Get-Item -LiteralPath $dll).Length)
        $total++
    }
    # 从后往前替换，前面的位置不变
    foreach ($e in ($edits | Sort-Object Start -Descending)) { $text = $text.Substring(0, $e.Start) + $e.Text + $text.Substring($e.End) }
    $check = $null; [void][Management.Automation.Language.Parser]::ParseInput($text, [ref]$null, [ref]$check)
    if ($check.Count) { throw "$file has syntax errors after precompiling: $($check[0].Message) @ line $($check[0].Extent.StartLineNumber)" }
    if ($hadBom) { [IO.File]::WriteAllText($path, $text, $utf8Bom) } else { [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding $false)) }
}
Write-Host "precompiled $total Add-Type block(s)"
