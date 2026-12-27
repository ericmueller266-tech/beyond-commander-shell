// 网页桥按 Signal 自己写的 DevToolsActivePort 连接；Signal 换端口重启后自动重连（installer/signal-dynamic-port.patch）
// 用法：node tests/signal-dynamic-port.mjs <网页桥 src/cdp.js>
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { once } from 'node:events';
const { CdpClient } = await import(pathToFileURL(process.argv[2]).href);
let failed = false; const ok = (v, what) => { console.log((v ? 'ok   ' : 'FAIL ') + what); if (!v) failed = true; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-')); const file = path.join(dir, 'DevToolsActivePort');
const serve = () => new Promise(r => { const s = http.createServer((q, res) => { res.end(JSON.stringify([{ type: 'page', url: 'file:///x/background.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/x' }])); }); s.listen(0, '127.0.0.1', () => r(s)); });
const a = await serve(), b = await serve();
fs.writeFileSync(file, a.address().port + '\n/devtools/browser/x');
// 即使打包补丁缺失，测试的固定端口也只能指向合成服务。
const c = new CdpClient({ port: b.address().port, portFile: file });
try {
  assert.equal(c.portFile, file, 'dynamic-port patch must be present in the prepared bridge');
  const t = await c._findRendererTarget(); ok(c.port === a.address().port && !!t, 'connects to the port Signal wrote');
  c._watchPortFile();
  const got = once(c, 'port-changed', {signal:AbortSignal.timeout(5000)});
  fs.writeFileSync(file, b.address().port + '\n/devtools/browser/y');
  ok((await got)[0] === b.address().port, 'Signal restarted on a new port: reconnect is triggered');
  fs.unlinkSync(file);
  try { await c._findRendererTarget(); ok(false, 'no port file: waits instead of guessing'); } catch (e) { ok(/DevToolsActivePort/.test(e.message), 'no port file: waits instead of guessing'); }
  const plain = new CdpClient({ port: a.address().port }); await plain._findRendererTarget(); ok(plain.port === a.address().port, 'without a port file the fixed port still works');
} finally {
  c.close(); a.close(); b.close();
  fs.rmSync(file, {force:true});
  fs.rmdirSync(dir);
}
if (failed) process.exitCode = 1;
