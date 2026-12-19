param([Parameter(Mandatory)][string]$PublishDir,[Parameter(Mandatory)][string]$Stage)
$ErrorActionPreference='Stop'
foreach ($root in @($PublishDir,$Stage)) {
    if (Get-ChildItem -LiteralPath $root -Filter '*.pdb' -Recurse -File) { throw "PDB present in $root" }
}
$dll = Join-Path $PublishDir 'BeyondGuard.dll'
if ((Get-FileHash -LiteralPath $dll).Hash -ne (Get-FileHash -LiteralPath (Join-Path $Stage 'BeyondGuard.dll')).Hash) { throw 'Guard mismatch' }
$assembly = 'obj/Release/net8.0-windows/win-x64/BeyondShell.dll'
dotnet run --project tests/native-guard -c Release --no-build -- $dll $assembly (Join-Path $Stage "resources/app/patch/inject")
if ($LASTEXITCODE) { throw 'Guard stage verification failed' }
