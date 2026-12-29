param([Parameter(Mandatory)][string]$BundleDirectory)
$ErrorActionPreference = 'Stop'
$directory = (Resolve-Path -LiteralPath $BundleDirectory).Path
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'start-panel.vbs') -Destination (Join-Path $directory 'start-hidden.vbs') -Force
[IO.File]::WriteAllText((Join-Path $directory 'panel-cs1.flag'), '1')
& (Join-Path $PSScriptRoot 'Update-SignalTrayTiming.ps1') -PanelPath (Join-Path $directory 'SignalPanel.ps1')
node (Join-Path $PSScriptRoot '../tools/prepare-signal-node.cjs') $directory
if ($LASTEXITCODE) { throw 'Signal Node recovery preparation failed' }
node (Join-Path $PSScriptRoot '../tests/signal-prepared-storage.mjs') $directory
if ($LASTEXITCODE) { throw 'Signal storage migration regression' }
$patch = Join-Path $PSScriptRoot 'signal-image-names.patch'
$seven = (Get-Command 7z.exe -ErrorAction SilentlyContinue).Source
if (!$seven) { $seven = Join-Path $env:ProgramFiles '7-Zip/7z.exe' }
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$work = Join-Path $tempRoot ('beyond-signal-package-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$previousCeiling = $env:GIT_CEILING_DIRECTORIES
try {
    # TEMP 可能位于源码树内。禁止 git apply 从外层仓库推断前缀，否则 --no-index 也会静默跳过整份补丁。
    $env:GIT_CEILING_DIRECTORIES = $work
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $directory 'signalwebapp-main.zip'), $work)
    $app = Join-Path $work 'signalwebapp-main'
    Push-Location $app
    try {
        node scripts/validate-bundle.mjs
        if ($LASTEXITCODE) { throw 'Source bundle validation failed' }
        # 通知索引记录字体中图片的字节位置。换字库时必须同步重建索引。
        $emojiIndex = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot '..\frontend\fonts\notification-emoji.idx'))
        $emojiHash = [BitConverter]::ToString($emojiIndex, 0, 32).Replace('-', '')
        if ((Get-FileHash -LiteralPath (Join-Path $app 'public/fonts/NotoColorEmoji.ttf') -Algorithm SHA256).Hash -ne $emojiHash) {
            throw 'Signal emoji font changed. Regenerate the notification index per frontend/fonts/README.md.'
        }
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn $patch
        if ($LASTEXITCODE) { throw 'Signal image filename patch does not match the source bundle' }
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-overlay.patch')
        if ($LASTEXITCODE) { throw 'Signal overlay update does not match the source bundle' }
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'media-format.js') -Destination (Join-Path $app 'src/media-format.js') -Force
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'media-result.patch')
        if ($LASTEXITCODE) { throw 'Signal media result patch does not match source bundle' }
        # R81：客户跟进面板打开时消息区让位（窄窗口时面板盖住自己发的消息右半边）
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-followup-layout.patch')
        if ($LASTEXITCODE) { throw 'Signal follow-up layout patch does not match source bundle' }
        # R81：引用里的中文不拦（引用的是对方已经看到的消息，否则没法单独回复对方发来的中文）
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-quote-chinese.patch')
        if ($LASTEXITCODE) { throw 'Signal quote Chinese patch does not match source bundle' }
        # 客户跟进 / 备注写盘前先落盘（fsync）：断电或强制关机后不会留下全 0 字节的坏文件
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-durable-writes.patch')
        if ($LASTEXITCODE) { throw 'Signal durable writes patch does not match source bundle' }
        # 界面名字统一成“出海指挥舱”（原来写的是 Beyond Translator）
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-branding.patch')
        if ($LASTEXITCODE) { throw 'Signal branding patch does not match source bundle' }
        # 翻译准确性：Signal 用和网页聊天翻译同一份翻译公共代码（从翻译补丁复制，只维护一份），按官方说明调用腾讯混元和各家 AI；
        # 微软免费改用现在的接口；选的通道没翻成时说清原因、不再自动改走别的服务；通道名字写明内容发到哪里
        $core = Join-Path $directory '..\resources\app\patch\contentscript\bt-translate-core.js'
        if (!(Test-Path -LiteralPath $core)) { throw 'Shared translation code (resources/app/patch/contentscript/bt-translate-core.js) is missing' }
        Copy-Item -LiteralPath $core -Destination (Join-Path $app 'src/bt-translate-core.cjs') -Force
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-translation-accuracy.patch')
        if ($LASTEXITCODE) { throw 'Signal translation accuracy patch does not match source bundle' }
        # media.44：对方发来的贴纸、投票、礼物徽章、付款、对动态的回应、置顶消息都要显示；认不出的消息明确提示，不再是空气泡
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-message-kinds.patch')
        if ($LASTEXITCODE) { throw 'Signal message kinds patch does not match source bundle' }
        # media.44：18禁 GIF 的 Pornhub 搜索（以前搜什么都是 0 条；顶部菜单里的热门动图混进结果）
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-adult-gif-search.patch')
        if ($LASTEXITCODE) { throw 'Signal adult GIF search patch does not match source bundle' }
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-recent.patch')
        if ($LASTEXITCODE) { throw 'Signal recent selections patch does not match source bundle' }
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-window-input.patch')
        if ($LASTEXITCODE) { throw 'Signal input and unread patch does not match source bundle' }
        # 导出 / 检索全部聊天记录后 Signal 里留着整段历史：聊天页只取最近 150 条（往上翻每次多 100 条），
        # 以前每次点开、每来一条新消息都把几千条全部传过来重画，聊天记录多的人点进去就卡
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-message-window.patch')
        if ($LASTEXITCODE) { throw 'Signal message window patch does not match source bundle' }
        # Signal 自己挑调试端口：网页桥从账号目录的 DevToolsActivePort 读实际端口，Signal 换端口重启后自动重连
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-dynamic-port.patch')
        if ($LASTEXITCODE) { throw 'Signal dynamic debug port patch does not match source bundle' }
        node (Join-Path $PSScriptRoot '../tests/signal-dynamic-port.mjs') (Join-Path $app 'src/cdp.js')
        if ($LASTEXITCODE) { throw 'Signal dynamic debug port test failed' }
        # 只连 Signal 自己的隔离环境：指挥舱内嵌桌面端会加 bt_sd_* 隔离环境，网页桥重启后不能连到那里（否则一直卡在“正在打开 Signal”）
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-isolated-context.patch')
        if ($LASTEXITCODE) { throw 'Signal isolated context patch does not match source bundle' }
        node (Join-Path $PSScriptRoot '../tests/signal-isolated-context.mjs') (Join-Path $app 'src/cdp.js')
        if ($LASTEXITCODE) { throw 'Signal isolated context test failed' }
        node (Join-Path $PSScriptRoot '../tools/prepare-workspace-ui.cjs') signal $app
        if ($LASTEXITCODE) { throw 'Signal toolbox update failed' }
        git -c core.autocrlf=false apply --no-index --whitespace=nowarn (Join-Path $PSScriptRoot 'signal-draft-recovery.patch')
        if ($LASTEXITCODE) { throw 'Signal draft recovery patch does not match prepared bundle' }
        # 网页桥原作者开发时用的启动脚本（重启 Signal 带调试端口、开机自启、start.bat），指挥舱从来不用（Signal 由账号面板自己启动）。
        # 火绒把 launch-signal.ps1 报成「下载者木马 PS.NetLoader」（结束进程 + 隐藏启动带调试端口 + 联网请求），不随安装包带给客户
        foreach ($obsolete in 'src/device-name-guard.js','src/device-policy.json','src/test-device-policy.ps1','test/device-name-guard.test.mjs',
                              'scripts/launch-signal.ps1','scripts/autostart.ps1','scripts/install-autostart.ps1','install-autostart.bat','start.bat') {
            Remove-Item -LiteralPath (Join-Path $app $obsolete)
        }
        node (Join-Path $PSScriptRoot '../tools/prepare-panel-services.mjs') $app
        if ($LASTEXITCODE) { throw 'Native service routing did not match the bundled bridge' }
        node (Join-Path $PSScriptRoot '../tests/signal-recents.mjs') $app
        if ($LASTEXITCODE) { throw 'Signal recent selections regression' }
        node (Join-Path $PSScriptRoot '../tests/e2e/signal-translation.mjs') $app
        if ($LASTEXITCODE) { throw 'Signal translation opener regression' }
        node (Join-Path $PSScriptRoot '../tests/e2e/signal-history.mjs') $app
        if ($LASTEXITCODE) { throw 'Signal bubble history regression test failed' }
        node (Join-Path $PSScriptRoot '../tests/e2e/signal-recovery.cjs') $app
        if ($LASTEXITCODE) { throw 'Signal reconnect regression test failed' }
        node (Join-Path $PSScriptRoot '../tests/speech-upgrade.mjs') $app
        if ($LASTEXITCODE) { throw 'Speech upgrade regression test failed' }
        node --test test/attachment-writer.test.mjs test/message-window.test.mjs test/chat-time-media30.test.mjs test/workspace-media29.test.mjs test/translation-failures.test.mjs test/translation-accuracy.test.mjs test/hymt-media34.test.mjs test/translation-deadline.test.mjs test/message-kinds-media44.test.mjs test/native-compat.test.mjs test/read-quotes.test.mjs test/adult-gif-search-media44.test.mjs test/adult-gif-sources-r6.test.mjs test/adult-gif-service.test.mjs test/chat-split.test.mjs
        if ($LASTEXITCODE) { throw 'Signal attachment / translation / message regression tests failed' }
        # 测试跑完以后，去掉运行时用不到的东西：原作者的修复说明 / 对照文档 / 补丁文件、测试、开发用的小脚本（指挥舱和网页桥都不读）
        $devOnly = @('test','README.md','scripts/reboot.mjs','scripts/reboot.sh','scripts/gen-emoji-map.mjs') +
            @(Get-ChildItem -LiteralPath $app -File | Where-Object { $_.Extension -in '.md','.diff','.txt' -or $_.Name -eq '官方源码核验.json' } | ForEach-Object { $_.Name })
        foreach ($item in ($devOnly | Select-Object -Unique)) {
            $target = Join-Path $app $item
            if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        }
        # 为 C# 原生网页桥预渲染 page-api.js（INSTALL_SCRIPT / DRAIN_SCRIPT / BUILD），客户机运行时无需 Node.js
        node --input-type=module -e "import {INSTALL_SCRIPT,DRAIN_SCRIPT} from './src/page-api.js'; import {BUILD} from './public/build-info.js'; import fs from 'node:fs'; fs.writeFileSync('./src/page-api.rendered.json', JSON.stringify({install:INSTALL_SCRIPT, drain:DRAIN_SCRIPT, build:BUILD}));"
        if ($LASTEXITCODE) { throw 'Failed to render page-api.rendered.json for C# SignalBridge' }
        node scripts/validate-bundle.mjs --write
        if ($LASTEXITCODE) { throw 'Signal manifest generation failed' }
        node scripts/validate-bundle.mjs
        if ($LASTEXITCODE) { throw 'Updated Signal bundle validation failed' }
    } finally { Pop-Location }
    Push-Location $work
    try {
        # 只打 zip：指挥舱、网页桥面板、升级脚本都只读 signalwebapp-main.zip。
        # 以前还多打一份内容相同的 .7z（约 13 MB），没有任何地方用到；payload 里带的旧 .7z 也删掉，免得装进去一份没打补丁的旧包
        $archive = Join-Path $work 'signalwebapp-main.zip'
        & $seven a -tzip -mx=5 -mmt=2 -bso0 $archive signalwebapp-main
        if ($LASTEXITCODE) { throw 'Failed to create zip archive' }
        & $seven t -bso0 $archive
        if ($LASTEXITCODE) { throw 'Failed to verify zip archive' }
        Copy-Item -LiteralPath $archive -Destination $directory -Force
        Remove-Item -LiteralPath (Join-Path $directory 'signalwebapp-main.7z') -Force -ErrorAction SilentlyContinue
    } finally { Pop-Location }
} finally {
    $env:GIT_CEILING_DIRECTORIES = $previousCeiling
    if ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($work)).TrimEnd('\') -eq $tempRoot.TrimEnd('\') -and
        [IO.Path]::GetFileName($work) -match '^beyond-signal-package-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
