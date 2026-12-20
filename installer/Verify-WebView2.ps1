$ErrorActionPreference = 'Stop'
# A PS7 launcher can pass its own module search path to Windows PowerShell.
if ($PSVersionTable.PSVersion.Major -le 5) {
    $systemModules = Join-Path $PSHOME 'Modules'
    if (($env:PSModulePath -split ';')[0] -ne $systemModules) { $env:PSModulePath = $systemModules + ';' + $env:PSModulePath }
}
$file = Join-Path $PSScriptRoot 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe'
$guard = [IO.File]::Open($file, "Open", "Read", "Read")
try {
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
        throw 'The downloaded WebView2 installer did not pass Microsoft signature verification.'
    }
    $product = (Get-Item -LiteralPath $file).VersionInfo
    Write-Host "Validated Microsoft WebView2 installer $($product.FileVersion) SHA-256 $((Get-FileHash -LiteralPath $file).Hash)"

    $process = Start-Process -FilePath $file -ArgumentList '/silent','/install' -WindowStyle Hidden -Wait -PassThru
    exit $process.ExitCode
} finally { $guard.Dispose() }
