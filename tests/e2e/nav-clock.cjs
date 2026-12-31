// 顶栏时间：每个浏览器分别设置显示哪个时区；点开菜单能看其他时区、添加 / 移除时区、隐藏。
// 用真的 ui/index.html + app.js，假的主进程接口。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/nav-clock.cjs <payload 里的 ui 文件夹> [截图保存位置]
const { chromium } = require('playwright');
const path = require('path');
const assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, timezoneId: 'Asia/Shanghai' });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const S = {
      engines: { chrome: true, chromePath: 'C:\\chrome.exe', ads: true, signal: true },
      workspaces: [
        { key: 'chrome:a', type: 'chrome', name: '美国客户', note: '', state: 'open', tabId: 1 },
        { key: 'ads:k1', type: 'ads', name: '英国客户', note: '', state: 'open', tabId: 2 },
      ],
      external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
      profilesRoot: 'D:\\profiles', activeId: 1, navMode: true, hasKey: false, embedding: true,
    };
    window.__ls = {}; window.__S = S; window.__menus = []; window.__picks = [];
    const fn = (name) => (...args) => {
      if (name === 'nav') window.__navCall=args;
      if (name === 'popupMenu') {
        window.__menus.push(args[0]);
        window.__point = args.slice(1,3);
        return Promise.resolve(window.__picks.shift() ?? null);
      }
      return Promise.resolve(name === 'state' ? S : null);
    };
    window.bt = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'on' ? (ch, f) => { window.__ls[ch] = f; } : fn(k)) });
  });
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.waitForTimeout(400);
  const nav = (tabId) => page.evaluate((id) => { window.__ls.state({ ...window.__S, activeId: id }); window.__ls.navbar({ tabId: id, url: 'https://web.whatsapp.com/', supported: true, active: true, tabs: [] }); }, tabId);
  await nav(1);
  const downloads=page.locator('#navDownloads');
  await downloads.click();
  const [kind,action]=await page.evaluate(()=>window.__navCall);
  assert.equal(kind,'downloads');
  assert.equal(action.tabId,1);
  assert.equal(action.epoch,1);
  assert.ok(action.x>0 && action.y>0);
  await page.evaluate(()=>window.__ls.navbar({tabId:1,active:true,supported:true,tabs:[],downloadStatus:'new'}));
  assert.equal(await downloads.getAttribute('data-state'),'new');
  await nav(2);
  assert.equal(await downloads.getAttribute('data-state'),'');
  await nav(1);
  for(const width of [640,760,761,780,900,1280]){
    await page.setViewportSize({width,height:800});
    const fits=await page.evaluate(()=>{
      const boxes=['navReload','navAddr','navDownloads','navClock','navNative','wMin','wMax','wClose']
        .map(id=>document.getElementById(id).getBoundingClientRect());
      return boxes.every((b,i)=>b.left>=0 && b.right<=innerWidth && b.width>=15 && (!i||boxes[i-1].right<=b.left));
    });
    assert.ok(fits,'download, navigation and window controls must not overlap at '+width);
  }
  const panel=await browser.newPage({viewport:{width:372,height:320}});
  panel.on('pageerror',e=>errors.push(e.message));
  await panel.addInitScript(()=>{
    window.menuApi={on:fn=>window.feed=fn,size:(w,h)=>window.menuSize=[w,h],pick:id=>window.chosen=id};
  });
  await panel.goto(require('node:url').pathToFileURL(path.join(UI,'menu.html')).href);
  const row={state:'completed',id:'done',name:'<img src=x> (1).txt',total:8192,received:8192};
  for(const theme of ['light','dark']){
    await panel.evaluate(theme=>window.feed({downloads:[],theme,available:true}),theme);
    assert.match(await panel.locator('#root').innerText(),/暂无下载/);
    const data={theme,downloads:[{...row,state:'inProgress',id:'busy',received:4096},{...row,state:'canceled',id:'cancel'},row]};
    await panel.evaluate(v=>window.feed(v),data);
    const buttons=panel.locator('.download-row');
    assert.equal(await buttons.count(),3);
    assert.ok(await buttons.first().isDisabled() && await buttons.nth(1).isDisabled());
    assert.equal(await panel.locator('progress').evaluate(el=>el.position),0.5);
    assert.equal(await panel.locator('img').count(),0);
    await buttons.last().focus();
    data.downloads[0].received=6144;
    await panel.evaluate(v=>window.feed({...v,update:true}),data);
    assert.equal(await panel.locator('progress').evaluate(el=>el.position),0.75);
    assert.equal(await panel.evaluate(()=>document.activeElement.dataset.id),'done');
    await panel.keyboard.press('Enter');
    assert.equal(await panel.evaluate(()=>window.chosen),'done');
    await panel.evaluate(v=>window.feed(v),data);
    await panel.keyboard.press('Escape');
    assert.equal(await panel.evaluate(()=>window.chosen),null);
  }
  await panel.close();
  console.log('PASS downloads button and menu, workspace switch, progress, keyboard and themes');
  const clock = page.locator('#navClock');
  assert.equal(await clock.isVisible(), true, '顶栏要有时间');
  // 每次比对时现算预期时间（测试跑的过程中可能刚好跨过一分钟）
  const at = (z) => page.evaluate((zone) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(new Date()), z);
  const shows = async (z, msg) => { for (let i = 0; i < 3; i++) { const got = (await clock.innerText()).replace(/\s+/g, ':'); if (got === await at(z)) return; await page.waitForTimeout(1100); } assert.equal((await clock.innerText()).replace(/\s+/g, ':'), await at(z), msg); };
  await shows('Asia/Shanghai', '默认显示本机时间');

  // 浏览器 1 加上纽约，顶栏换成纽约时间
  await page.evaluate(() => window.__picks.push('add:America/New_York'));
  await clock.click(); await page.waitForTimeout(100);
  const menu = await page.evaluate(() => window.__menus.at(-1));
  assert.deepEqual(await page.evaluate(() => window.__point), await clock.evaluate(button => {
    const r = button.getBoundingClientRect();
    return [Math.round(r.right - 8), Math.round(r.bottom + 4)];
  }), 'the clock anchors its own popup');
  await page.evaluate(() => ctxMenu([{id:'other',label:'Other'}]));
  assert.deepEqual(await page.evaluate(() => window.__point), [40,80], 'the clock cannot move another menu');
  assert.ok(menu.some(i => i.id === 'add' && i.sub.some(g => g.sub && g.sub.some(z => z.label === '纽约'))), '菜单里能添加纽约');
  await shows('America/New_York', '换成纽约时间');
  assert.match(await clock.getAttribute('title'), /^纽约 /);
  const repaints = await page.evaluate(() => {
    const realDate = Date, format = Intl.DateTimeFormat;
    let now = realDate.UTC(2026, 2, 8, 6, 59, 30), count = 0;
    const refresh = () => {
      window.dispatchEvent(new Event('focus'));
      return document.getElementById('navClock').title;
    };
    try {
      window.Date = class extends realDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
      };
      Intl.DateTimeFormat = new Proxy(format, {
        construct(target,args) { if (args[1]?.timeZone === 'America/New_York') count++; return Reflect.construct(target,args); }
      });
      const first = refresh();
      count = 0;
      for(let i=0;i<100;i++) refresh();
      const repeated = count;
      now += 60000;
      return {first, repeated, after: refresh(), builds: count};
    } finally { window.Date = realDate; Intl.DateTimeFormat = format; refresh(); }
  });
  assert.match(repaints.first, /^纽约 01:59 /);
  assert.match(repaints.after, /^纽约 03:00 /);
  assert.equal(repaints.repeated, 0);
  assert.ok(repaints.builds > 0);
  console.log('PASS clock reuses the same minute across 100 refreshes and updates across DST');

  // 菜单列出两个时区，当前显示的打勾，右边有时间
  await clock.click(); await page.waitForTimeout(100);
  const m2 = await page.evaluate(() => window.__menus.at(-1));
  const shown = m2.filter(i => i.id && i.id.startsWith('show:'));
  assert.deepEqual(shown.map(i => i.id), ['show:', 'show:America/New_York']);
  assert.equal(shown[1].checked, true); assert.equal(shown[1].label, '纽约'); assert.match(shown[1].hint, /^周. \d\d:\d\d · UTC−[45]$/);

  const formats = await page.evaluate(() => {
    const DateTimeFormat = Intl.DateTimeFormat;
    let count = 0;
    Intl.DateTimeFormat = new Proxy(DateTimeFormat, {
      construct(target, args) { ++count; return new target(...args); }
    });
    try {
      for (let i=0;i<100;i++) window.__ls.navbar({
        tabId:1, url:'https://web.whatsapp.com/', supported:true, active:true, tabs:[]
      });
      return count;
    } finally { Intl.DateTimeFormat = DateTimeFormat; }
  });
  console.log('100 navbar events, formatter constructions', formats);
  // 浏览器 2 不受影响，还是本机时间；切回浏览器 1 还是纽约
  // The selected account changes before its first navbar message.
  const pendingTitle = await page.evaluate(() => {
    window.__ls.selection({activeId:2,shownId:null,layoutEpoch:2,navMode:true});
    return document.getElementById('navClock').title;
  });
  assert.match(pendingTitle, /^本机时间 /, '等待新顶栏时不能沿用另一个账号的时区');
  assert.ok(formats <= 5, '同一分钟的重复顶栏通知应复用时钟结果');
  await page.evaluate(() => { window.__S.layoutEpoch = 2; });
  await nav(2);
  await shows('Asia/Shanghai', '另一个浏览器各管各的');
  await nav(1);
  await shows('America/New_York');

  // 隐藏：只剩一个时钟图标；再点能重新显示
  await page.evaluate(() => window.__picks.push('hide'));
  await clock.click(); await page.waitForTimeout(100);
  assert.equal(await clock.locator('svg').count(), 1); assert.equal((await clock.innerText()).trim(), '');
  await page.evaluate(() => window.__picks.push('hide'));
  await clock.click(); await page.waitForTimeout(100);
  await shows('America/New_York');

  // 移除纽约：回到本机时间
  await page.evaluate(() => window.__picks.push('del:America/New_York'));
  await clock.click(); await page.waitForTimeout(100);
  await shows('Asia/Shanghai');

  // 重开指挥舱也记得（按浏览器的稳定编号存）
  await page.evaluate(() => window.__picks.push('add:Europe/London'));
  await clock.click(); await page.waitForTimeout(100);
  await page.reload(); await page.waitForTimeout(400); await nav(1);
  assert.match(await page.locator('#navClock').getAttribute('title'), /^伦敦 /);
  await nav(2);
  assert.match(await page.locator('#navClock').getAttribute('title'), /^本机时间 /);

  if (process.argv[3]) {
    await nav(1);
    const r = await page.locator('#nav').boundingBox();
    await page.screenshot({ path: process.argv[3], clip: { x: r.x + r.width - 260, y: r.y - 6, width: 260, height: r.height + 12 } });
  }
  assert.deepEqual(errors, []);
  console.log('nav-clock: ok');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
