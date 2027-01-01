// Signal 入口：工作台点 Signal 打开 http://127.0.0.1:7790/?workspace=1（bt-signal.html），页面要问补丁“这是哪个浏览器环境”。
// 用真的 bt-signal.html / bt-signal.js，假的 Signal 面板接口；看能不能认出环境、带对工作区去面板、进到聊天页、“返回工作台”能回去。
// 用法：node tests/e2e/signal-entry.cjs <补丁 inject 文件夹> <Signal-web 文件夹>
// 客户截图里的 bug（build-110 及以前）：补丁网址匹配不认端口，Signal 页面上的补丁脚本没运行，页面一直“连不上指挥舱”。任何一步不对就失败（退出码 1）
const http = require('http'), fs = require('fs'), path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { attach, hooks } = require('./inject-host.cjs');
const web = path.resolve(process.argv[3]);
const seen = [], failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };
let chatPort = 0, prepLeft = 2;
function serve(handler) {
  return new Promise(r => { const srv = http.createServer(handler); srv.listen(0, '127.0.0.1', () => r(srv)); });
}
async function checkDataImport(browser) {
  for(const staged of [true,false]){
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    const base='https://beyond-commander.invalid/beyond-shell-v2/';
    await page.route('**/*',route=>{
      const file=route.request().url().slice(base.length);
      if(!route.request().url().startsWith(base)||!['data.html','bt-pack.js','data.js'].includes(file))return route.abort();
      return route.fulfill({path:path.resolve(process.argv[2],'..','beyond-shell-v2',file)});
    });
    try {
      await page.addInitScript(staged=>{
        window.chrome??={};
        window.chrome.runtime={sendMessage:(message,reply)=>{
          if(message.op==='snapshot'){
            if(window.imported)return reply({ok:false,error:'simulated refresh failure'});
            return reply({ok:true,stagedImport:staged,storage:{'gm:translate:chat-tr-all-v3:https://fixture.test':{token:'fixture'}}});
          }
          if(message.op==='import'){window.imported=message;return reply({ok:true,sites:1});}
          reply({ok:false,error:'unexpected request'});
        }};
      },staged);
      await page.goto(base+'data.html');
      await page.locator('#stats .stat').first().waitFor();
      const pack={format:'beyond-translator-pack',version:1,settings:{'https://fixture.test':{lang:'es'}}};
      await page.locator('#imFile').setInputFiles({name:'sample.btpack',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
      await page.locator('#doImport').click();
      await page.locator('#imNote.warn').waitFor();
      assert.match(await page.locator('#imNote').textContent(),/导入完成.*刷新失败/);
      assert.deepEqual(await page.evaluate(()=>imported.settings['https://fixture.test']),staged?{lang:'es'}:{lang:'es',token:'fixture'});
      assert.equal(await page.locator('#imFile').isDisabled(),false);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  }
  console.log('PASS data import, previous worker and refresh failure');
}
async function checkHomeLinks(browser) {
  const context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(4000);
  const base='https://beyond-commander.invalid/';
  const errors=[];
  let customRequests=0;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin+'/'!==base && url.href.includes('.test'))customRequests++;
    if(url.origin+'/'!==base || !['/home.html','/home.css','/home.js'].includes(url.pathname))return route.abort();
    return route.fulfill({path:path.resolve(process.argv[2],'..',url.pathname.slice(1))});
  });
  try {
    await page.goto(base+'home.html');
    const key='bt:home:links';
    const seed=async data=>{
      await page.evaluate(([key,data])=>localStorage.setItem(key,JSON.stringify(data)),[key,data]);
      await page.reload();
      await page.locator('#chat .tile').first().waitFor();
    };
    const saved=()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
    for(const data of [{broken:true},[{url:'https://one.test/'},{url:'https://two.test/',name:'Two'}]]){
      await seed(data);
      assert.equal(await page.locator('#addLink').isDisabled(),true);
      assert.equal(await page.locator('#mine a').count(),Array.isArray(data)?1:0);
      assert.deepEqual(await saved(),data);
    }
    const full=Array.from({length:60},(_,i)=>({name:'Example '+i,url:'https://example.test/'+i}));
    await seed(full);
    await page.locator('#addLink').click();
    await page.locator('#lname').fill('Extra');
    await page.locator('#lurl').fill('extra.test');
    await page.locator('#adder button[type=submit]').click();
    assert.match(await page.locator('#lerr').textContent(),/60/);
    assert.deepEqual(await saved(),full);
    await page.locator('#mine a').last().hover();
    await page.locator('#mine button').last().click();
    await page.waitForFunction(()=>document.querySelectorAll('#mine a').length===59);
    await page.evaluate(()=>{window.writeItem=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw Error('Quota exceeded')};});
    await page.locator('#adder button[type=submit]').click();
    await page.getByRole('alert').filter({hasText:'保存'}).waitFor();
    assert.equal(await page.locator('#lname').inputValue(),'Extra');
    assert.deepEqual(await saved(),full.slice(0,59));
    await page.evaluate(()=>{Storage.prototype.setItem=window.writeItem;});
    await page.locator('#adder button[type=submit]').click();
    await page.locator('#adder').waitFor({state:'hidden'});
    assert.deepEqual((await saved()).at(-1),{name:'Extra',url:'https://extra.test'});
    await page.reload();
    await page.locator('#mine a').filter({hasText:'Extra'}).waitFor();
    const session=await page.context().newCDPSession(page);
    const listeners=async()=>{
      const {result}=await session.send('Runtime.evaluate',{expression:'document'});
      const {listeners}=await session.send('DOMDebugger.getEventListeners',{objectId:result.objectId});
      await session.send('Runtime.releaseObject',{objectId:result.objectId});
      return listeners.filter(h=>h.type==='mousedown'||h.type==='keydown').length;
    };
    const start=await listeners();
    const choice=page.locator('#chat .tile').filter({hasText:'信号网页端'});
    await choice.click();await choice.click();
    assert.equal(await listeners(),start+2);
    for (const reducedMotion of ['no-preference','reduce','no-preference']) {
      await page.emulateMedia({reducedMotion});
      const motion=await choice.evaluate(tile=>{
        const style=selector=>getComputedStyle(document.querySelector(selector));
        return [getComputedStyle(tile).transitionDuration,style('.sg-choice').animationDuration,
                style('.sg-go').transitionDuration].map(s=>s.split(',').some(t=>parseFloat(t)>0));
      });
      console.log('Home motion',reducedMotion,motion.join(','));
      assert.deepEqual(motion,Array(3).fill(reducedMotion!=='reduce'),'home respects reduced motion');
    }
    console.log('PASS home reduced motion and restored normal effects');
    for(const colorScheme of ['dark','light']){
      await page.emulateMedia({colorScheme});
      const contrast=await page.locator('.sg-choice').evaluate(menu=>{
        const ctx=document.createElement('canvas').getContext('2d');
        const sample=color=>{
          ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
          const [r,g,b]=ctx.getImageData(0,0,1,1).data;
          return (.2126*r+.7152*g+.0722*b)/255;
        };
        return Math.abs(sample(getComputedStyle(menu).backgroundColor)-sample(getComputedStyle(menu.querySelector('b')).color));
      });
      assert.ok(contrast>.5,colorScheme+' Signal menu contrast '+contrast);
    }
    await page.keyboard.press('Escape');
    assert.equal(await listeners(),start);
    assert.equal(await page.locator('#mine .mark .t').last().textContent(),'EX');
    const stale=async()=>{
      const first={name:'First',url:'https://first.test'},newer={name:'Newer',url:'https://newer.test'};
      await seed([first]);
      // Another page finishes a write while the first still displays the old list.
      const second=await page.context().newPage();
      try {
        await second.route('**/*',r=>r.request().url()===base?r.fulfill({body:'fixture',contentType:'text/html'}):r.abort());
        await second.goto(base);
        await second.evaluate(([key,data])=>localStorage.setItem(key,JSON.stringify(data)),[key,[first,newer]]);
      } finally {await second.close();}
      await page.locator('#mine a').first().hover();
      await page.locator('#mine button').first().click();
      await page.waitForFunction(()=>document.querySelector('#mine a')===null || document.querySelectorAll('#mine a').length===2);
      const safe=JSON.stringify(await saved())===JSON.stringify([first,newer]);
      if(safe) {
        await page.getByRole('alert').filter({hasText:'更新'}).waitFor();
        await page.locator('#mine a').first().hover();
        await page.locator('#mine button').first().click();
        await page.waitForFunction(()=>document.querySelectorAll('#mine a').length===1);
        assert.deepEqual(await saved(),[newer]);
      }
      return safe;
    };
    const safeLocal=await stale();
    await page.addInitScript(()=>{
      (window.chrome ||= {}).storage={local:{
        get:async key=>({[key]:JSON.parse(localStorage.getItem(key))}),
        set:async entries=>{window.extensionWrite=true;for(const [k,v] of Object.entries(entries))localStorage.setItem(k,JSON.stringify(v));}
      }};
    });
    await seed([]);
    await page.locator('#addLink').click();
    await page.locator('#lname').fill('Saved');
    await page.locator('#lurl').fill('saved.test');
    await page.locator('#adder button[type=submit]').click();
    await page.locator('#mine a').filter({hasText:'Saved'}).waitFor();
    assert.equal(await page.evaluate(()=>window.extensionWrite),true);
    assert.deepEqual(await saved(),[{name:'Saved',url:'https://saved.test'}]);
    const safeExtension=await stale();
    console.log('Home privacy and stale writes',customRequests,safeLocal,safeExtension);
    assert.deepEqual([customRequests,safeLocal,safeExtension],[0,true,true]);
    assert.deepEqual(errors,[]);
    console.log('PASS home launchers survive malformed shortcuts, capacity and failed saves');
  } finally {await context.close();}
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
  const profile = '53ef42a1-65f2-46de-8333-bb9a154c148a';
  hooks.workspaceProfile = async () => profile;

  const browser = await chromium.launch();
  await checkDataImport(browser);
  await checkHomeLinks(browser);
  const ctx = await browser.newContext();
  await ctx.route('https://www.google.com/s2/favicons**',route=>route.abort());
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
  check(seen[0]?.workspace?.scope === 'bt49:' + profile + ':', '入口必须使用共享宿主返回的分身编号');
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
    const reopened = seen.slice(before).filter(record => record.op === 'resolve');
    const a = seen[0]?.workspace?.scope, b = seen[seen.length - 1]?.workspace?.scope;
    check(reopened.length > 0 && reopened.every(record => record.workspace?.scope === a),
      '重新打开须取得当前工作区的新回执，不能复用上次请求的记录');
    console.log('4 再打开一次：' + (a && a === b ? '工作区编号不变 ' + b : '编号变了 ' + a + ' → ' + b));
    check(a && a === b, '同一个窗口再打开，窗口编号变了');
  }
  console.log('host ops', [...new Set(log)].join(','));
  await browser.close(); panel.close(); chat.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch(e => { console.error(e); process.exit(1); });
