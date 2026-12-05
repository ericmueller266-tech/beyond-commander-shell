param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$destinationPath = [IO.Path]::GetFullPath($Destination)
if (Test-Path $destinationPath) { throw "Choose a new output directory: $destinationPath" }
${translationCore} = Join-Path $destinationPath '../resources/app/patch/contentscript/bt-translate-core.js'
$translationCore = [IO.Path]::GetFullPath($translationCore)
$work = Join-Path ([IO.Path]::GetTempPath()) ('commander-signal-' + [guid]::NewGuid().ToString('N'))
if ($env:GITHUB_ACTIONS) { $work = Join-Path ([IO.Path]::GetPathRoot($env:GITHUB_WORKSPACE)) 'sn' }
git clone --branch v8.36.0 --depth 1 https://github.com/signalapp/Signal-Desktop.git $work
Push-Location $work
try {
  if ((git rev-parse HEAD).Trim() -ne '9825e3d4dd695eb1231f84f3598fdd4ee75416f7') { throw 'Unexpected upstream revision' }
  git apply --check (Join-Path $PSScriptRoot 'desktop-v8.36.0.patch')
  git apply (Join-Path $PSScriptRoot 'desktop-v8.36.0.patch')
  git apply (Join-Path $PSScriptRoot 'host-window.patch')
  git apply (Join-Path $PSScriptRoot 'identity.patch')
  git apply (Join-Path $PSScriptRoot 'chat-parity.patch')
  git apply (Join-Path $PSScriptRoot 'customer-followup.patch')
  Copy-Item -LiteralPath $translationCore -Destination 'app/bt-translate-core.cjs'
  node -e "const fs=require('fs'),p=require('./package.json'); delete p.build.win.signtoolOptions; fs.writeFileSync('package.json',JSON.stringify(p,null,2))"
  pnpm install --frozen-lockfile
  node --test app/commanderTranslation.test.node.ts
  node test/commander-storage.cjs
  if ($env:GITHUB_ACTIONS) {
    $env:CHROMIUM_PATH = Join-Path ${env:ProgramFiles(x86)} 'Microsoft/Edge/Application/msedge.exe'
    node test/commander-flow.e2e.cjs
  }
  pnpm run build:dev
  $patchRoot = Split-Path (Split-Path $translationCore)
  node (Join-Path $PSScriptRoot 'crm/build.cjs') $patchRoot $work
  if ($env:GITHUB_ACTIONS) { node (Join-Path $PSScriptRoot 'crm/test.cjs') }
  if ($env:GITHUB_ACTIONS) {
    $beforeNodeEnv = $env:NODE_ENV
    try {
      $env:NODE_ENV = 'production'
      pnpm exec mocha --timeout 240000 ts/test-mock/messaging/commander_translation_test.node.ts
    } finally { $env:NODE_ENV = $beforeNodeEnv }
  }
  pnpm run build:release --win dir --x64 --publish=never
  $app = Join-Path $work 'release/win-unpacked'
  if (!(Test-Path (Join-Path $app 'Beyond Signal Preview.exe'))) { throw 'Native executable missing' }
  Copy-Item $app $destinationPath -Recurse
} finally { Pop-Location }

