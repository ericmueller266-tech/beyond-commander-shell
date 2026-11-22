$ErrorActionPreference = 'Stop'
$file = Join-Path $PSScriptRoot 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
if (-not (Test-Path -LiteralPath $file)) {
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124701' -OutFile $file -UseBasicParsing
}
$signature = Get-AuthenticodeSignature -LiteralPath $file
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
    throw 'WebView2 安装文件未通过 Microsoft 发布者签名验证'
}
$product = (Get-Item -LiteralPath $file).VersionInfo
Write-Host "Validated Microsoft WebView2 installer $($product.FileVersion) SHA-256 $((Get-FileHash -LiteralPath $file).Hash)"
