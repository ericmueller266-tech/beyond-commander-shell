// 网页桥按 Signal 自己写的 DevToolsActivePort 连接；Signal 换端口重启后自动重连（installer/signal-dynamic-port.patch）
// 用法：node tests/signal-dynamic-port.mjs <网页桥 src/cdp.js>
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { pathToFileURL } from 'node:url';
const { CdpClient } = await import(pathToFileURL(process.argv[2]).href);
let failed = false; const ok = (v, what) => { console.log((v ? 'ok   ' : 'FAIL ') + what); if (!v) failed = true; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-')); const file = path.join(dir, 'DevToolsActivePort');
const serve = () => new Promise(r => { const s = http.createServer((q, res) => { res.end(JSON.stringify([{ type: 'page', url: 'file:///x/background.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/x' }])); }); s.listen(0, '127.0.0.1', () => r(s)); });
const a = await serve(); fs.writeFileSync(file, a.address().port + '\n/devtools/browser/x');
const c = new CdpClient({ port: 19242, portFile: file });
const t = await c._findRendererTarget(); ok(c.port === a.address().port && !!t, 'connects to the port Signal wrote');
c._watchPortFile();
const b = await serve(); const got = new Promise(r => c.once('port-changed', r));
fs.writeFileSync(file, b.address().port + '\n/devtools/browser/y');
ok((await got) === b.address().port, 'Signal restarted on a new port: reconnect is triggered');
fs.unlinkSync(file);
try { await c._findRendererTarget(); ok(false, 'no port file: waits instead of guessing'); } catch (e) { ok(/DevToolsActivePort/.test(e.message), 'no port file: waits instead of guessing'); }
const plain = new CdpClient({ port: a.address().port }); await plain._findRendererTarget(); ok(plain.port === a.address().port, 'without a port file the fixed port still works');
c.close(); a.close(); b.close(); process.exit(failed ? 1 : 0);
