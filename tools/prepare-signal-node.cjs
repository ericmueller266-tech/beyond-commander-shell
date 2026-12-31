const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dir = process.argv[2];
const expected = '9c9245166b4a8e182e0b797da9c20136117ff24368eaff1fec8343a123c8db0e';
const node = path.join(dir, 'bundled/node/node.exe');
if (crypto.createHash('sha256').update(fs.readFileSync(node)).digest('hex') !== expected) throw Error('Unexpected bundled Node');
const panel = path.join(dir, 'SignalPanel.ps1');
const original = fs.readFileSync(panel, 'utf8');
let s = original.replace(/\r\n/g, '\n');
const replaceOnce = require('./signal-panel-replace.cjs');
const once = (from,to) => { s = replaceOnce(s,from,to); };
const prepareStore = require('./signal-panel-storage.cjs').bind(null,dir);
s = require('./signal-panel-startup.cjs')(s, expected);
s = require('./signal-panel-ports.cjs')(s);
// 统一通道库：以前面板原地等 node 最多 10 秒，这期间网页端、桌面端的请求全在排队（panel.log 里的“统一库响应超时”和成批的 Close 异常）。
// 现在启动 node 后立即回到主循环，跑完再回复；同一时间只跑一个，后来的排队，保持原来逐个写入的顺序。
if (!s.includes('BT_PANEL_RESPONSIVE_V1')) {
  const a = s.indexOf('        try {\n            [void]$process.Start()\n            $stdout = $process.StandardOutput.ReadToEndAsync()', s.indexOf('function Invoke-BeyondTranslationLibrary('));
  const end = '        } finally { $process.Dispose() }\n    }\n';
  const b = s.indexOf(end, a);
  if (a < 0 || b < 0 || !s.slice(a, b).includes("throw '统一库响应超时，原数据保留'")) throw Error('Unexpected translation library handler');
  s = s.slice(0, a) + `        # BT_PANEL_RESPONSIVE_V1：不在这里等 node，交给主循环
        if ($script:libraryQueue.Count -ge 16) { $process.Dispose(); Send-Json $res @{error='队列已满'} 429; return }
        $script:libraryQueue += ,@{ process = $process; res = $res; bytes = $bytes; stdout = $null; deadline = $null }
        Pump-LibraryJobs
    }
    $script:libraryQueue = @()
    function Pump-LibraryJobs {
        while ($script:libraryQueue.Count) {
            $job = $script:libraryQueue[0]
            $process = $job.process; $res = $job.res
            $waiting = $false
            try {
                if (-not $job.stdout) {
                    $job.deadline = [datetime]::UtcNow.AddSeconds(15)
                    [void]$process.Start()
                    $job.stdout = $process.StandardOutput.ReadToEndAsync()
                    [void]$process.StandardError.ReadToEndAsync()
                    $job.inputTask = $process.StandardInput.BaseStream.WriteAsync($job.bytes, 0, $job.bytes.Length)
                }
                if ($job.inputTask -and $job.inputTask.IsCompleted) {
                    [void]$job.inputTask.GetAwaiter().GetResult()
                    $process.StandardInput.BaseStream.Close()
                    $job.inputTask = $null
                }
                if (-not $process.HasExited) {
                    if ($null -eq $job.deadline) { $job.deadline = [datetime]::UtcNow.AddSeconds(15) }
                    if ([datetime]::UtcNow -lt $job.deadline) { $waiting = $true; return }
                    throw '统一库响应超时，原数据保留'
                }
                $result = ([string]$job.stdout.GetAwaiter().GetResult()) | ConvertFrom-Json
                if ($process.ExitCode -ne 0 -or $null -eq $result) { throw '统一库响应无效，原数据保留' }
                if ($result.ok -eq $true) { Send-Json $res $result.value }
                else {
                    $code = 500
                    if ([int]$result.status -in @(400,409,413,423)) { $code = [int]$result.status }
                    Send-Json $res @{ error = [string]$result.error } $code
                }
            } catch {
                try { if (-not $process.HasExited) { $process.Kill() } } catch {}
                Write-Log $_.Exception.Message
                try { Send-Json $res @{ error = [string]$_.Exception.Message } 500 } catch {}
            } finally {
                if (-not $waiting) { try { $process.Dispose() } catch {} }
            }
            $script:libraryQueue = @($script:libraryQueue | Select-Object -Skip 1)
        }
    }
` + s.slice(b + end.length);
  once('        while (-not $async.IsCompleted -and -not $script:exitRequested) {\n            Update-AccountTrays',
       '        while (-not $async.IsCompleted -and -not $script:exitRequested) {\n            Pump-LibraryJobs\n            Update-AccountTrays');
  const loop = s.match(/^    while \(\$script:listener\.IsListening[^\n]*\n[\s\S]*?^    \}$/m);
  if (!loop) throw Error('Missing panel loop');
  once(loop[0], '    try {\n' + loop[0] + '\n    } finally {\n' +
    '        foreach ($job in $script:libraryQueue) {\n' +
    '            try { if (!$job.process.HasExited) { $job.process.Kill() } } catch {}\n' +
    '            $job.process.Dispose()\n        }\n        $script:libraryQueue = @()\n    }');
}
s = require('./signal-panel-import.cjs')(s, dir);
require('./signal-panel-migration.cjs')(prepareStore);
s = require('./signal-panel-recovery.cjs')(s);
require('./signal-panel-folders.cjs')(prepareStore);
s = require('./signal-panel-status.cjs')(s);
if (s !== original.replace(/\r\n/g, '\n')) {
  fs.writeFileSync(panel, original.includes('\r\n') ? s.replace(/\n/g, '\r\n') : s);
}
fs.mkdirSync(path.join(dir, 'bundled/repair'), {recursive:true});
fs.copyFileSync(node, path.join(dir, 'bundled/repair/node.bin'));
