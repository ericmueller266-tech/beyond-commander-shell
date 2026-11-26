// Signal 入口：工作台点 Signal 打开 http://127.0.0.1:7790/?workspace=1（bt-signal.html），页面要问补丁“这是哪个浏览器环境”。
// 用真的 bt-signal.html / bt-signal.js，假的 Signal 面板接口；看能不能认出环境、带对工作区去面板、进到聊天页、“返回工作台”能回去。
// 用法：node tests/e2e/signal-entry.cjs <补丁 inject 文件夹> <Signal-web 文件夹>
// 客户截图里的 bug（build-110 及以前）：补丁网址匹配不认端口，Signal 页面上的补丁脚本没运行，页面一直“连不上指挥舱”。任何一步不对就失败（退出码 1）
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { attach, hooks } = require('./inject-host.cjs');
const web = path.resolve(process.argv[3]);
const seen = [], failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };
let chatPort = 0, prepLeft = 2;
function serve(handler) {
  return new Promise(r => { const srv = http.createServer(handler); srv.listen(0, '127.0.0.1', () => r(srv)); });
}
(async () => {
  // 假的 Signal 面板（7790 那个）：发 bt-signal.html，接 /api/bt-workspace
  const panel = await serve((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/api/bt-workspace') {
      let body = ''; req.on('data', c => body += c); req.on('end', () => {
        const b = JSON.parse(body); seen.push({ op: b.op, workspace: b.workspace, auth: req.headers.authorization });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // 指挥舱刚启动时网页端还在准备：前两次回“还没准备好”，页面要自己等着，不能停在“请重试”
        const preparing = prepLeft > 0 && b.op === 'resolve'; if (preparing) prepLeft--;
        res.end(JSON.stringify({ workspace: b.workspace, account: { name: 'Account3', url: 'http://127.0.0.1:' + chatPort, status: preparing ? 'stopped' : 'ready', autoStart: true },
          available: [], signalReady: true, nodeReady: true, bridgeReady: !preparing }));
      });
      return;
    }
    const file = u.pathname === '/' ? 'bt-signal.html' : u.pathname.slice(1);
    let data; try { data = fs.readFileSync(path.join(web, file)); } catch { res.writeHead(404); return res.end(); }
    if (file.endsWith('.html')) data = Buffer.from(String(data).replace('</head>', '<meta name="bt-panel-token" content="t0ken"></head>'));
    res.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
  // 假的 Signal 聊天页（每个账号一个端口）：和 integration-nav.js 一样问一次工作区名字
  const chat = await serve((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>chat</title><p id=l>?</p><script>
      const nonce=crypto.randomUUID();addEventListener('message',e=>{if(e.data?.type==='BT_SIGNAL_RESPONSE_V49'&&e.data.nonce===nonce)document.getElementById('l').textContent=JSON.stringify(e.data.value);});
      setTimeout(()=>postMessage({type:'BT_SIGNAL_REQUEST_V49',action:'scope',nonce},location.origin),300);</script>`);
  });
  chatPort = chat.address().port;
  hooks.workspace = async () => ({ id: 'ads:k1abc9', label: '美国-1号' });

  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const url = 'http://127.0.0.1:' + panel.address().port + '/?workspace=1';
  await page.goto(url);
  // 页面认出环境后会去面板查账号，账号 ready 就跳到聊天页
  let ok = false;
  for (let i = 0; i < 80 && !ok; i++) { await page.waitForTimeout(250); ok = page.url().startsWith('http://127.0.0.1:' + chatPort); }
  const errText = ok ? '' : await page.locator('#error').textContent().catch(() => '');
  console.log('1 打开 Signal 入口：' + (ok ? '认出环境，进了聊天页 ' + page.url() : '没进去，页面报错：' + errText));
  console.log('  发给面板的：', JSON.stringify(seen[0] || null));
  check(ok, '打开 Signal 入口没有进到聊天页：' + errText);
  check(prepLeft === 0, '网页端还在准备时没有自己等着再问');
  check(seen[0]?.op === 'resolve' && /^bt49:/.test(seen[0]?.workspace?.scope || ''), '没有把浏览器窗口告诉 Signal 面板');
  if (ok) {
    await page.waitForTimeout(1200);
    const scope = await page.locator('#l').textContent();
    console.log('2 聊天页问工作区：', scope);
    check(/"ok":true/.test(scope), '聊天页问不到浏览器窗口');
    // 回到入口页点“返回工作台”
    await page.goto(url + '&settings=1');
    await page.waitForTimeout(1500);
    await page.click('#home');
    await page.waitForTimeout(1500);
    console.log('3 点“返回工作台”后：', page.url());
    check(page.url() === 'https://beyond-commander.invalid/home.html', '“返回工作台”没有回到工作台');
    // 同一个环境再打开一次：工作区编号要一样（账号关联靠它）
    const before = seen.length;
    await page.goto(url);
    for (let i = 0; i < 40 && seen.length === before; i++) await page.waitForTimeout(250);
    const a = seen[0]?.workspace?.scope, b = seen[seen.length - 1]?.workspace?.scope;
    console.log('4 再打开一次：' + (a && a === b ? '工作区编号不变 ' + b : '编号变了 ' + a + ' → ' + b));
    check(a && a === b, '同一个窗口再打开，窗口编号变了');
  }
  console.log('host ops', [...new Set(log)].join(','));
  await browser.close(); panel.close(); chat.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
