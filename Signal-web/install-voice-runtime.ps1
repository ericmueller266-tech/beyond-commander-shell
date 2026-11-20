$ErrorActionPreference = 'Stop'
try {
    $installer = Join-Path $PSScriptRoot 'bundled\prerequisites\vc_redist.x64.exe'
    if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne 'cc0ff0eb1dc3f5188ae6300faef32bf5beeba4bdd6e8e445a9184072096b713b') { throw '运行库安装器校验失败，请重新完整解压。' }
    $signature = Get-AuthenticodeSignature -LiteralPath $installer
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw '微软数字签名验证未通过，未启动安装器。请检查电脑日期、系统证书及安装器完整性。' }
    $process = Start-Process -FilePath $installer -ArgumentList '/install','/passive','/norestart' -Wait -PassThru
    if ($process.ExitCode -eq 3010) { Write-Host '运行库已安装，请重启电脑。' }
    elseif ($process.ExitCode -eq 0 -or $process.ExitCode -eq 1638) { Write-Host '运行库已就绪，请重新启动面板。' }
    else { throw ('运行库安装未完成，退出码：' + $process.ExitCode) }
} catch { Write-Host $_.Exception.Message }
Read-Host '按回车关闭'
