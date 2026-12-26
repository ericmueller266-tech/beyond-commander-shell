// 工作台显示区的“窗口载入中”加载动画：浏览器已经显示出来时不能还垫在下面
// （以前一直垫着：点进网页、最小化再还原时浏览器换窗口的那一两帧，动画就闪一下，所有网页都这样）。
// 用真的 ui/index.html + app.js，假的主进程接口。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/host-loading.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('path');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch({executablePath: process.env.BEYOND_TEST_BROWSER});
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const S = {
      engines: { chrome: true, chromePath: 'C:\\chrome.exe', ads: true, adsBase: 'http://local.adspower.net:50325', signal: true, localMT: true },
      workspaces: [
        { key: 'chrome:a', type: 'chrome', name: '美国客户-01', note: '', state: 'open', tabId: 1 },
        { key: 'chrome:b', type: 'chrome', name: '英国客户', note: '', state: 'open', tabId: 2 },
      ],
      external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
      profilesRoot: 'D:\\profiles', activeId: null, hasKey: false, embedding: true, restoreOnStart: true,
    };
    window.__ls = {}; window.__S = S;
    window.__calls = [];
    const fn = (name) => (...args) => {
      if (name === 'select' || name === 'openWs') window.__calls.push([name, ...args]);
      return Promise.resolve(name === 'state' ? S : null);
    };
    window.bt = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'on' ? (ch, f) => { window.__ls[ch] = f; } : fn(k)) });
  });
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.waitForTimeout(400);
  const assert = require('node:assert/strict');
  const search = page.locator('#search');
  const rows = page.locator('#list .ws');
  await page.evaluate(() => {
    const s = window.__S;
    window.__ls.state({...s, groups:[{id:'g',name:'测试组'}], external:[{id:42,name:'外部窗口',type:'other'}],
      workspaces:[{...s.workspaces[0],group:'g',unread:2},s.workspaces[1],
        {key:'chrome:c',type:'chrome',name:'离线窗口',state:'closed'},
        {key:'chrome:d',type:'chrome',name:'正在载入',state:'starting'}]});
    window.__tile = document.querySelector('#allTiles .tile');
  });
  const group = page.locator('[data-section="g:g"]');
  await group.locator('.group-head').click();
  assert.equal(await group.locator('.ws').count(), 0);
  assert.equal(await group.locator('.group-unread').textContent(), '2');
  await search.fill('客户');
  assert.equal(await rows.count(), 2);
  await search.press('Enter');
  await search.press('ArrowDown');
  assert.equal(await rows.first().evaluate(n => n === document.activeElement), true);
  await search.fill('美国');
  await search.dispatchEvent('keydown', {key:'Enter', isComposing:true});
  assert.deepEqual(await page.evaluate(() => window.__calls), []);
  await search.press('Enter');
  await search.fill('正在载入');
  await search.press('Enter');
  await search.fill('离线窗口');
  await search.press('Enter');
  await search.fill('外部窗口');
  await search.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.__calls), [['select',1],['openWs','chrome:c'],['select',42]]);
  await search.fill('无此账号');
  assert.equal(await rows.count(), 0);
  await page.getByRole('button', {name:'清除搜索'}).click();
  assert.equal(await group.locator('.ws').count(), 0);
  assert.equal(await page.evaluate(() => !!window.__tile && window.__tile === document.querySelector('#allTiles .tile')), true);
  await search.fill('美国');
  await page.evaluate(() => {
    const s = window.__S;
    window.__ls.state({...s,activeId:1,workspaces:[{...s.workspaces[0],unread:5}, s.workspaces[1]]});
  });
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.first().getAttribute('data-tab'), '1');
  assert.equal(await rows.first().evaluate(n => n.matches('.active.hot') && n.title.includes('5 条未读')), true);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await page.evaluate(() => window.__ls.state({...window.__S,workspaces:[
    {type:'signalDesktop',key:'signalDesktop:test',state:'starting',name:'恢复账号'}
  ]}));
  await rows.filter({hasText:'恢复账号'}).click();
  await page.locator('#allTiles .tile[title="恢复账号"]').evaluate(n=>n.click());
  assert.deepEqual(await page.evaluate(()=>window.__calls.splice(3)),[['openWs','signalDesktop:test'],['openWs','signalDesktop:test']]);
  await page.evaluate(() => window.__ls.state(window.__S));
  await page.evaluate(() => {
    const tile = document.querySelector('#allTiles .tile[title="美国客户-01"]');
    tile.focus();
    window.__firstTile = tile;
    window.__firstFlag = tile.firstElementChild;
    window.__ls.state({...window.__S, workspaces:[window.__S.workspaces[0], {...window.__S.workspaces[1], unread:7}]});
  });
  assert.equal(await page.evaluate(() => document.activeElement === window.__firstTile &&
    window.__firstTile.firstElementChild === window.__firstFlag), true);
  assert.equal(await page.locator('#allTiles .tile[title="英国客户"] .ws-count').textContent(), '7');
  await page.evaluate(() => window.__ls.state({...window.__S,workspaces:[]}));
  assert.equal(await page.locator('#allTiles .tile').count(), 0);
  assert.equal(await page.locator('#allTiles .tiles-empty').count(), 1);
  await page.evaluate(() => window.__ls.state(window.__S));
  assert.equal(await page.locator('#allTiles .tile').count(), 2);
  await search.fill('客户');
  await search.press('ArrowDown');
  const focusedAccount = await page.evaluate(() => document.activeElement.dataset.workspace);
  await page.evaluate(() => window.__ls.state({...window.__S,workspaces:[
    {...window.__S.workspaces[0],unread:2},window.__S.workspaces[1]]}));
  assert.ok(focusedAccount);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.workspace), focusedAccount);
  await page.evaluate(key => window.__ls.state({...window.__S,workspaces:
    window.__S.workspaces.filter(w => w.key !== key)}), focusedAccount);
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  await search.press('Escape');
  await page.evaluate(() => window.__ls.state(window.__S));
  async function rename(value, button) {
    await page.locator('#btnHome').click({button:'right'});
    await page.getByRole('textbox', {name:'指挥舱名称'}).fill(value);
    await page.getByRole('button', {name:button, exact:true}).click();
  }
  await rename('我的工作台', '保存');
  await page.reload();
  await page.waitForFunction(() => document.getElementById('commanderName')?.textContent === '我的工作台');
  assert.equal(await page.locator('.splash h1').textContent(), '我的工作台');
  assert.equal(await page.locator('.splash').getAttribute('aria-label'), '我的工作台正在启动');
  await page.evaluate(() => window.__ls.state({...window.__S, locked:true}));
  assert.equal(await page.locator('#lockTitle').textContent(), '我的工作台已锁定');
  assert.equal(await page.locator('#lock').isVisible(), true);
  await page.evaluate(() => window.__ls.state({...window.__S, locked:false}));
  await rename('不保存', '取消');
  assert.equal(await page.locator('#commanderName').textContent(), '我的工作台');
  assert.equal(await page.locator('#btnHome #brandCount').count(), 1);
  await rename(' ', '保存');
  assert.equal(await page.locator('#commanderName').textContent(), '出海指挥舱');
  assert.equal(await page.locator('#lockTitle').textContent(), '出海指挥舱已锁定');
  await page.reload();
  assert.equal(await page.locator('.splash h1').textContent(), '出海指挥舱');
  const look = () => page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('hostWait'));
    return { display: cs.display, opacity: Number(cs.opacity) };
  });
  const failures = [];
  const expect = async (what, ms, test) => { await page.waitForTimeout(ms); const v = await look(); const ok = test(v); console.log((ok ? 'ok   ' : 'FAIL ') + what, JSON.stringify(v)); if (!ok) failures.push(what); };

  await page.evaluate(() => { window.__S.activeId = 1; window.__ls.state({ ...window.__S }); });
  await expect('打开窗口、还没显示出来：前 0.35 秒看不到加载动画', 60, (v) => v.display !== 'none' && v.opacity < 0.05);
  await expect('打开很久还没显示出来：显示加载动画', 1500, (v) => v.display !== 'none' && v.opacity > 0.9);
  await page.evaluate(() => window.__ls.selection({ activeId: 1, shownId: 1, layoutEpoch: 1, navMode: false }));
  await expect('浏览器显示出来了：下面不再垫加载动画', 60, (v) => v.display === 'none');
  await page.evaluate(() => window.__ls.selection({ activeId: 2, shownId: null, layoutEpoch: 2, navMode: false }));
  await expect('切到另一个窗口：前 0.35 秒看不到加载动画', 60, (v) => v.display !== 'none' && v.opacity < 0.05);
  const reveal=await page.evaluate(() => {
    const changes=new MutationObserver(()=>{});
    changes.observe(document.getElementById('signalRow'),{subtree:true,attributes:true,childList:true});
    const panel=document.getElementById('host');
    window.__ls.selection({activeId:2,shownId:2,layoutEpoch:2,navMode:false});
    window.__ls.selection({activeId:1,shownId:1,layoutEpoch:1,navMode:false});
    const updates=changes.takeRecords().length;
    changes.disconnect();
    return [updates,panel.classList.contains('shown'),document.querySelector('#list .ws.active')?.dataset.tab];
  });
  assert.deepEqual(reveal,[0,true,'2'],'a reveal or stale reply must not rebuild or switch the selected account');
  await expect('另一个窗口显示出来了：下面不再垫加载动画', 60, (v) => v.display === 'none');
  await page.evaluate(() => { Object.assign(window.__S, { activeId: 2, shownId: 2, layoutEpoch: 2 }); window.__ls.state({ ...window.__S }); });
  await expect('普通的状态刷新不会把加载动画叫回来', 300, (v) => v.display === 'none');
  await page.evaluate(()=>{
    const tabs=Array.from({length:20},(_,i)=>({id:'page'+i,title:'Tab '+i,url:'https://example.test/'+i}));
    for(const tabId of [1,2]){
      __ls.navbar({tabId,supported:true,active:tabId===1?'page0':'page19',tabs});
      __ls.selection({activeId:tabId,shownId:null,layoutEpoch:tabId+2,navMode:true});
    }
  });
  assert(await page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const box=document.getElementById('navTabs'),tab=box.querySelector('.nav-tab.active');
    return tab===box.lastElementChild && !!tab && box.scrollLeft>0 &&
      tab.getBoundingClientRect().right<=box.getBoundingClientRect().right+1;
  }),'the final selected tab must be visible after a rapid switch');

  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch((e) => { console.error(e); process.exit(1); });
