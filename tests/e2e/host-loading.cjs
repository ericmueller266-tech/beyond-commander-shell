// 工作台显示区的“窗口载入中”加载动画：浏览器已经显示出来时不能还垫在下面
// （以前一直垫着：点进网页、最小化再还原时浏览器换窗口的那一两帧，动画就闪一下，所有网页都这样）。
// 用真的 ui/index.html + app.js，假的主进程接口。任何一步不对就失败（退出码 1）。
// 用法：node tests/e2e/host-loading.cjs <payload 里的 ui 文件夹> [工作区切换截图目录]
const { chromium } = require('playwright');
const path = require('path');
const UI = path.resolve(process.argv[2]);
const assert = require('node:assert/strict');

// A 的网页迟迟未完成，B 在顶栏切换后先显示，C 仍在后台恢复。
// 同时覆盖旧的全量状态和显示回执，防止正在使用的页面被过期遮罩挡住。
async function checkConcurrentWindows(browser, theme, scale) {
  const viewport = scale >= 1.75 ? {width:900,height:620} : {width:1280,height:800};
  const page = await browser.newPage({ viewport, deviceScaleFactor:scale, reducedMotion:'reduce', colorScheme:theme });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.addInitScript(theme => {
      // Capture the first connected splash, even if the runner resumes after it was dismissed.
      const opening=new MutationObserver(()=>{
        const splash=document.querySelector('.splash');
        if(!splash) return;
        opening.disconnect();
        window.splashVisible=['h1 span','.sp-sub','.sp-track'].map(selector=>{
          const items=Array.from(splash.querySelectorAll(selector));
          return items.length>0 && items.every(el=>getComputedStyle(el).opacity==='1' &&
            getComputedStyle(el).filter==='none' && el.getBoundingClientRect().width>0);
        });
      });
      opening.observe(document,{childList:true,subtree:true});
      window.data = {engines:{chrome:true,ads:true,bit:true,hy:{}},workspaces:[
        {key:'chrome:a',name:'测试窗口 A',type:'chrome',tabId:1,state:'open'},
        {key:'chrome:b',name:'常用网页',type:'chrome',tabId:2,state:'open'},
        {key:'bit:c',name:'测试窗口 C',type:'bit',state:'starting'}
      ],groups:[],external:[],adsAll:[],bitAll:[],sidebarOrder:[],theme,embedding:true,
        activeId:1,shownId:null,navMode:true,layoutEpoch:1};
      window.bus = {};
      window.picks = [];
      window.bt = new Proxy({}, {get:(_,name) => {
        if(name === 'then') return undefined;
        if(name === 'on') return (key,fn) => bus[key]=fn;
        return async (...args) => {
          if(name === 'select' || name === 'selectStarting') picks.push([name,...args]);
          return name === 'state' ? data : null;
        };
      }});
    },theme);
    await page.goto(require('node:url').pathToFileURL(path.join(UI,'index.html')).href);
    await page.locator('.splash').waitFor({state:'detached'});
    const visible=await page.evaluate(()=>window.splashVisible);
    console.log('Splash visibility',theme,scale,visible);
    assert.deepEqual(visible,[true,true,true],'reduced motion preserves title, status and progress');
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('#hostWait')).opacity)>.9);
    await page.locator('#list .ws[data-tab="2"]').click();
    assert.deepEqual(await page.evaluate(() => picks), [['select',2]]);
    await page.evaluate(() => {
      const tabs = Array.from({length:12},(_,i) => ({id:'t'+i,title:'测试页 '+i,url:'https://example.test/page/'+i}));
      bus.navbar({tabId:2,supported:true,active:'t8',tabs});
      bus.selection({activeId:2,shownId:null,navMode:true,layoutEpoch:2});
    });
    await page.waitForFunction(() => document.querySelector('#hostWait p').innerText.includes('常用网页') &&
      getComputedStyle(document.querySelector('#hostWait')).opacity==='1');
    const sizes = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const host=box('#host'), card=box('#hostWait .g-load'), nav=box('#navTabs');
      return {width:host.width,height:host.height,cardWidth:card.width,cardHeight:card.height,
        inside:card.left>=host.left && card.right<=host.right && card.top>=host.top && card.bottom<=host.bottom,
        navInside:nav.right<=innerWidth+1};
    });
    assert(sizes.cardWidth>0 && sizes.cardHeight>0 && sizes.inside && sizes.navInside);
    if(process.argv[3] && (scale===1 || scale===2))
      await page.screenshot({path:path.join(process.argv[3],theme+'-'+scale+'-opening.png')});
    await page.evaluate(() => {
      bus.selection({activeId:2,shownId:2,navMode:true,layoutEpoch:2});
      bus.selection({activeId:1,shownId:1,navMode:true,layoutEpoch:1});
      bus.state({...data,activeId:1,shownId:null,layoutEpoch:1,roundWindow:false,compatDisplayOn:true});
    });
    assert.equal(await page.evaluate(()=>document.body.matches('.no-round,.g-compat')),false,
      'a stale snapshot cannot replace the current display settings');
    assert.equal(await page.locator('#hostWait').isVisible(),false);
    assert.equal(await page.locator('#list .ws.active').getAttribute('data-tab'),'2');
    await page.locator('#list .ws.starting').click();
    assert.deepEqual(await page.evaluate(() => picks.at(-1)),['selectStarting','bit:c']);
    assert.equal(await page.locator('#hostWait').isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log('PASS 工作区切换',theme,scale,JSON.stringify(sizes));
  } finally { await page.close(); }
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.BEYOND_TEST_BROWSER});
  const page = await browser.newPage({ reducedMotion:'no-preference', viewport: { width: 1280, height: 800 } });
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
    window.__tabActions = [];
    window.__selections = [];
    const fn = (name) => (...args) => {
      if (name === 'setLockPin' || name === 'aiKeySave') return new Promise((resolve, reject) => {
        (window.__pendingSaves ||= []).push({ resolve, reject });
      });
      if (name === 'popupMenu' && window.__holdMenu) return new Promise(resolve => { window.__replyMenu = resolve; });
      if (name === 'popupMenu' && window.__forceInline) return Promise.resolve({ fallback:true });
      if (name === 'selectStarting') window.__selections.push(args);
      if (name === 'nav') window.__tabActions.push(args);
      if (name === 'select' || name === 'openWs') window.__calls.push([name, ...args]);
      return Promise.resolve(name === 'state' ? S : null);
    };
    window.bt = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : k === 'on' ? (ch, f) => { window.__ls[ch] = f; } : fn(k)) });
  });
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.waitForTimeout(400);
  const compass = await page.evaluate(() => {
    const body = document.body, saved = body.className;
    const result = {};
    try {
      for (const mode of ['', 'g-smooth', 'g-compat', 'g-still', 'g-browsing']) {
        body.classList.remove('g-smooth', 'g-compat', 'g-still', 'g-browsing');
        if (mode) body.classList.add(mode);
        const style = getComputedStyle(document.querySelector('.scope'), '::before');
        result[mode] = [style.animationName, style.animationPlayState];
      }
    } finally { body.className = saved; }
    return result;
  });
  const bitLabels = await page.evaluate(() => {
    const labels = [];
    for (const seq of [12, 34]) {
      const workspaces = [{ key:'bit:demo', type:'bit', state:'open', name:'测试', tabId:3, seq }];
      window.__ls.state({ ...window.__S, workspaces, activeId:3 });
      labels.push(document.querySelector('#now .bit').textContent);
    }
    window.__ls.state({ ...window.__S });
    return labels;
  });
  assert.deepEqual(bitLabels, ['比特浏览器 编号 12', '比特浏览器 编号 34']);
  assert.deepEqual(compass[''], ['g-spin2', 'running']);
  for (const mode of ['g-smooth', 'g-compat']) assert.equal(compass[mode][0], 'none', mode);
  for (const mode of ['g-still', 'g-browsing']) assert.equal(compass[mode][1], 'paused', mode);
  const search = page.locator('#search');
  const rows = page.locator('#list .ws');
  await page.evaluate(() => localStorage.setItem('cmd:collapsed', '{"old":true}'));
  await page.reload();
  assert.deepEqual(errors, [], '折叠记录格式异常时工作台仍能启动');
  assert.equal(await rows.count(), 2);
  const ungrouped = page.locator('[data-section="ungrouped"] > .group-head');
  await ungrouped.click();
  await page.reload();
  assert.equal(await ungrouped.getAttribute('aria-expanded'), 'false');
  await ungrouped.click();
  assert.equal(await rows.count(), 2);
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
  assert.deepEqual(await page.evaluate(() => window.__selections.splice(0)), [['chrome:d']],
    '搜索中回车应选中正在恢复的分身，不能重启');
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
  await page.evaluate(() => {
    window.__forceInline = true;
    window.__ls.state({...window.__S, workspaces: ['chrome','ads','bit'].map(type =>
      ({ type, key:type + ':loading', name:'恢复-' + type, state:'starting' }))});
  });
  for (const type of ['chrome','ads','bit']) {
    const row = rows.filter({hasText:'恢复-' + type});
    await row.click();
    await row.press('Enter');
    await page.locator('#allTiles .tile[title="恢复-' + type + '"]').click();
    await row.click({button:'right'});
    await page.locator('.cm .cm-item').filter({hasText:'打开后切换到这个窗口'}).click();
    assert.deepEqual(await page.evaluate(() => window.__selections.splice(0)),
      Array.from({length:4}, () => [type + ':loading']), type + ' 各入口应选择同一正在恢复的窗口');
  }
  assert.deepEqual(await page.evaluate(() => window.__calls.slice(3)), [], '重复选择不能另发启动命令');
  await page.evaluate(() => delete window.__forceInline);
  await page.evaluate(() => window.__ls.state({...window.__S,workspaces:[
    {type:'signalDesktop',key:'signalDesktop:test',state:'starting',name:'恢复账号'}
  ]}));
  await rows.filter({hasText:'恢复账号'}).click();
  await page.locator('#allTiles .tile[title="恢复账号"]').evaluate(n=>n.click());
  assert.deepEqual(await page.evaluate(()=>window.__calls.splice(3)),[['openWs','signalDesktop:test'],['openWs','signalDesktop:test']]);
  const blips = page.locator('#contacts .blip');
  assert.equal(await blips.count(), 1, '未分组的 Signal 桌面账号也要出现在罗盘中');
  await page.evaluate(() => window.__ls.state({...window.__S, groups:[{id:'team',name:'团队'}],workspaces:[
    {type:'signalDesktop',key:'signalDesktop:group',state:'open',name:'组内账号',group:'team',tabId:21},
    {type:'signalDesktop',key:'signalDesktop:loose',state:'open',name:'独立账号',tabId:22,unread:4}
  ]}));
  assert.equal(await blips.count(),2);
  assert.equal(await blips.filter({hasText:'组内账号'}).count(),1);
  const signal = blips.filter({hasText:'独立账号'});
  assert.match(await signal.getAttribute('aria-label'),/4 条未读/);
  await signal.click();
  assert.deepEqual(await page.evaluate(()=>window.__calls.splice(3)),[['select',22]]);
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
  // Use this fresh host state before the rapid tab switch advances layoutEpoch.
  const staleMenus = await page.evaluate(async () => {
    window.__holdMenu = true;
    try {
      const old = ctxMenu([{label:'原菜单',id:'old'}]);
      const reply = window.__replyMenu;
      const next = ctxMenu([{label:'下一项',id:'next'}]);
      reply('old');
      const staleChoice = await old;
      window.__ls.state({...window.__S, locked:true});
      if (document.getElementById('lock').hidden) throw Error('菜单测试没有进入锁屏状态');
      window.__replyMenu({fallback:true});
      await Promise.resolve();
      const leaked = !!document.querySelector('.cm');
      if (leaked) document.querySelector('.cm .cm-item').click();
      return [staleChoice, await next, leaked];
    } finally {
      delete window.__holdMenu;
      delete window.__replyMenu;
    }
  });
  assert.deepEqual(staleMenus, [null, null, false], '旧菜单回执和锁屏前发起的回退都应失效');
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
  const switching=await page.evaluate(async()=>{
    const box=document.getElementById('navTabs'),original=[...box.children];
    const tabs=Array.from({length:20},(_,i)=>({id:'page'+i,title:'Tab '+i,url:'https://example.test/'+i}));
    const emit=active=>__ls.navbar({tabId:2,supported:true,active,tabs:structuredClone(tabs)});
    const changes=new MutationObserver(()=>{});
    changes.observe(box,{childList:true});
    for(const id of ['nav','navRow','home'])
      changes.observe(document.getElementById(id),{attributes:true,attributeFilter:['hidden']});
    for(const id of ['navBack','navFwd','navReload','navDownloads','navNative'])
      changes.observe(document.getElementById(id),{attributes:true,attributeFilter:['disabled','data-state','aria-pressed','title','aria-label']});
    for(let i=0;i<100;i++)emit('page'+i%20);
    emit('page0');
    const rebuilt=changes.takeRecords().length;
    changes.disconnect();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const selected=box.querySelector('.nav-tab.active');
    const stable=selected===original[0] && selected.ariaSelected==='true' &&
      original[19].ariaSelected==='false' && box.scrollLeft===0;
    tabs[0].title='Updated';
    emit('page0');
    const fresh=box.firstElementChild.title.startsWith('Updated') && box.firstElementChild!==original[0];
    const kept=original.slice(1).filter((button,i)=>button===box.children[i+1]).length;
    tabs.push({id:'extra',title:'Extra',url:'https://example.test/extra'});
    emit('extra');
    const added=box.lastElementChild.classList.contains('active') && !box.firstElementChild.classList.contains('active');
    tabs.pop();
    emit('page0');
    const restored=box.childElementCount===20 && box.firstElementChild.classList.contains('active') && box.children[1]===original[1];
    const buttons=[...box.children];
    buttons[10].focus({preventScroll:true});
    changes.observe(box,{childList:true});
    tabs.unshift({id:'first',title:'First'});
    emit('first');
    const shifted=buttons.every((b,i)=>box.children[i+1]===b) && document.activeElement===buttons[10] &&
      box.firstElementChild.ariaSelected==='true' && buttons[0].ariaSelected==='false';
    tabs.shift();
    emit('page10');
    const unchanged=buttons.every((b,i)=>box.children[i]===b) && document.activeElement===buttons[10] &&
      buttons[10].ariaSelected==='true';
    const changesAtFront=changes.takeRecords().map(r=>[r.addedNodes.length,r.removedNodes.length]);
    changes.disconnect();
    tabs.splice(5,0,{id:'a',title:'A'},{id:'b',title:'B'});
    emit('page0');
    tabs.splice(5,2);
    emit('page0');
    const middle=buttons.every((b,i)=>box.children[i]===b) && document.activeElement===buttons[10];
    const second=box.firstElementChild;
    __ls.navbar({tabId:1,supported:true,active:'page0',tabs});
    __ls.selection({activeId:1,shownId:null,layoutEpoch:5,navMode:true});
    const differentOwner=box.firstElementChild!==second;
    window.__tabActions.length=0;
    box.querySelector('.active .x').click();
    __ls.selection({activeId:2,shownId:2,layoutEpoch:6,navMode:true});
    return {rebuilt,stable,fresh,kept,added,restored,differentOwner,shifted,unchanged,changesAtFront,middle};
  });
  assert.deepEqual(switching,{rebuilt:0,stable:true,fresh:true,kept:19,added:true,restored:true,differentOwner:true,
    shifted:true,unchanged:true,changesAtFront:[[1,0],[0,1]],middle:true},
    'tab-only switches keep buttons and reveal selection, metadata and window changes replace them');
  const activeClose=page.locator('#navTabs .active .x');
  await activeClose.locator('svg').waitFor({state:'visible'});
  await activeClose.click();
  const nextTab=page.locator('#navTabs .nav-tab').nth(1);
  await nextTab.hover();
  await nextTab.locator('.x svg').waitFor({state:'visible'});
  await nextTab.locator('.t').click();
  assert.deepEqual(await page.evaluate(()=>window.__tabActions),[
    ['close',{tabId:1,value:'page0'}],['close',{tabId:2,value:'page0'}],['tab',{tabId:2,value:'page1'}]
  ],'same page id in different windows must never close or select a tab in the previous window');

  assert.equal(await page.locator('#btnHealth').count(), 0);
  await page.evaluate(async () => {
    window.__pendingSaves = [];
    void aiKeyEditor({ provider:'deepseek', id:'demo', name:'demo', model:'demo' });
    document.querySelector('#modalActions .primary').click();
    openModal('保留当前操作', [], []);
    window.__pendingSaves[0].reject(new Error('旧操作失败'));
    await Promise.resolve();
  });
  assert.equal(await page.locator('#modalTitle').textContent(), '保留当前操作',
    '宿主迟到的错误不能覆盖新弹窗');
  await page.keyboard.press('Escape');
  const menuListeners = await page.evaluate(async () => {
    const active = new Set();
    const add = document.addEventListener, remove = document.removeEventListener;
    window.__forceInline = true;
    document.addEventListener = function (type, fn, options) {
      if (type === 'mousedown' && options === true) active.add(fn);
      return add.call(this, type, fn, options);
    };
    document.removeEventListener = function (type, fn, options) {
      if (type === 'mousedown' && options === true) active.delete(fn);
      return remove.call(this, type, fn, options);
    };
    try {
      const first = ctxMenu([{label:'原菜单', id:'old'}]);
      const second = ctxMenu([{label:'新菜单', id:'new'}]);
      const previous = await first;
      await new Promise(resolve => setTimeout(resolve, 0));
      const count = active.size;
      document.querySelector('.cm .cm-item').click();
      return [previous, count, await second, active.size];
    } finally {
      delete document.addEventListener;
      delete document.removeEventListener;
      delete window.__forceInline;
    }
  });
  assert.deepEqual(menuListeners, [null, 1, 'new', 0], '连续回退到页面菜单时只监听当前菜单，选择后全部移除');
  const delayedSaves = await page.evaluate(async () => {
    const submit = () => document.querySelector('#modalActions .primary').click();
    const fillPin = () => document.querySelectorAll('#modalBody .pin-input').forEach(input => {
      input.value = '123456';
      input.dispatchEvent(new Event('input', { bubbles:true }));
    });
    const results = [];
    for (const kind of ['pin', 'ai']) {
      window.__pendingSaves = [];
      if (kind === 'pin') { lockDialog('set'); fillPin(); }
      else { aiKeyEditor({ provider:'deepseek', id:'demo', name:'demo', model:'demo' }); submit(); }
      submit();
      openModal('下一项设置', [], []);
      for (const req of window.__pendingSaves) req.resolve({ ok:true });
      await new Promise(resolve => setTimeout(resolve, 0));
      results.push([kind, window.__pendingSaves.length, document.getElementById('modalRoot').hidden]);
      closeModal(null);
    }
    return results;
  });
  assert.deepEqual(delayedSaves, [['pin', 1, false], ['ai', 1, false]],
    '连续保存只提交一次，旧响应不能关闭下一项设置');
  await page.evaluate(() => {
    window.__pendingSaves = [];
    lockDialog('set');
    for (const input of document.querySelectorAll('#modalBody .pin-input')) {
      input.value = '123456';
      input.dispatchEvent(new Event('input', { bubbles:true }));
    }
    window.__pendingSaves[0].reject(new Error('模拟宿主无响应'));
  });
  await page.locator('.lock-dlg-err:not(:empty)').waitFor({timeout:3000});
  await page.locator('#modalActions .primary').click();
  await page.evaluate(() => window.__pendingSaves[1].resolve({ ok:true }));
  await page.locator('#modalRoot').waitFor({state:'hidden',timeout:3000});
  if (errors.length) failures.push('页面脚本出错：' + errors.slice(0, 3).join(' | '));
  for (const theme of ['light','dark']) for (const scale of [1,1.25,1.5,1.75,2])
    await checkConcurrentWindows(browser,theme,scale);
  await browser.close();
  if (failures.length) { console.error('失败：\n- ' + failures.join('\n- ')); process.exit(1); }
  console.log('通过');
})().catch((e) => { console.error(e); process.exit(1); });
