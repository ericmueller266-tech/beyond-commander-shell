$ErrorActionPreference = 'Stop'
# 构建时覆盖 payload 里的同名脚本（见 build.yml「Stage files」）。
# 安装包不再自带微软 VC++ x64 安装器（26 MB）：有旧版留下的就用，没有就从微软官方地址下载，核对微软数字签名后再运行。
$downloaded = $null
try {
    $installer = Join-Path $PSScriptRoot 'bundled\prerequisites\vc_redist.x64.exe'
    if (-not (Test-Path -LiteralPath $installer)) {
        Write-Host '正在从微软下载 VC++ x64 运行库…'
        $dir = Join-Path ([IO.Path]::GetTempPath()) 'BeyondCommander'
        [void][IO.Directory]::CreateDirectory($dir)
        $downloaded = Join-Path $dir ([guid]::NewGuid().ToString('N') + '.exe')
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'
        try { Invoke-WebRequest -UseBasicParsing -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $downloaded }
        catch { throw ('没能从微软下载运行库，请检查网络后重试。' + $_.Exception.Message) }
        $installer = $downloaded
    }
    # 核对签名前拿住文件（只许读），核对完到安装结束文件不能被换掉
    $hold = [IO.File]::Open($installer, 'Open', 'Read', 'Read')
    try {
        $signature = Get-AuthenticodeSignature -LiteralPath $installer
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)O=Microsoft Corporation(,|$)') { throw '微软数字签名验证未通过，未启动安装器。请检查电脑日期、系统证书及安装器完整性。' }
        $process = Start-Process -FilePath $installer -ArgumentList '/install','/passive','/norestart' -Wait -PassThru
    } finally { $hold.Dispose() }
    if ($process.ExitCode -eq 3010) { Write-Host '运行库已安装，请重启电脑。' }
    elseif ($process.ExitCode -eq 0 -or $process.ExitCode -eq 1638) { Write-Host '运行库已就绪，请重新启动面板。' }
    else { throw ('运行库安装未完成，退出码：' + $process.ExitCode) }
} catch { Write-Host $_.Exception.Message }
finally { if ($downloaded -and (Test-Path -LiteralPath $downloaded)) { Remove-Item -LiteralPath $downloaded -Force -ErrorAction SilentlyContinue } }
Read-Host '按回车关闭'
