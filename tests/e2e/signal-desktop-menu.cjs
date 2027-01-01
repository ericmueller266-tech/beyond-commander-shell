const { chromium } = require('playwright');
const path = require('node:path'), assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(6000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const S = { engines: { chrome: true, adsInstalled:true,bitInstalled:true, hy: {} }, external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1,
        profilesRoot: 'D:\\p', activeId: 5, embedding: true,
        workspaces: [{ key: 'chrome:客户 A', type: 'chrome', name: '客户 A', state: 'open', tabId: 5 }, { key:'signalDesktop:Account1-fake', type:'signalDesktop',name:'信号桌面端 · Account1',state:'open',tabId:6 }] };
      window.__calls = []; window.__menus = [];
      S.groups=[{id:'chat',name:'聊天'}];S.workspaces.forEach(w=>w.group='chat');
      window.added=[];window.reloads=[];const impl = {setIcon:async(key,icon)=>window.iconSaved={key,img:icon.img},newChrome:async(name,note,id)=>{window.added.push(id);window.createdName=name;return true;},sdWebAdd:async(key,name)=>{window.added.push(key);window.signalName=name;return true;},sdList:async()=>({installed:true,accounts:[{key:'signalDesktop:Account1-fake',name:'Account1',running:true}],external:[{dataDir:'C:\\Users\\u\\AppData\\Roaming\\Signal',source:'running',running:true,isDefault:true},{dataDir:'D:\\多开\\号2',source:'shortcut:Signal 号2',running:false,isDefault:false}]}),sdAdd:async key=>window.__calls.push(key),nav: async (kind,arg)=>{if(kind==='reloadPatch')window.reloads.push(arg);return true;},state: async () => S,
        popupMenu: async items => { window.__menus.push(items.map(i => i.id || i.label || (i.sep ? '-' : ''))); return window.__pick; },
        moveSidebar:async(...args)=>window.__moved=args,
        chromeShortcut: async name => { window.__calls.push(name); return { ok: true, file: '客户 A - 谷歌分身.lnk', open: true }; } };
      impl.newChromeBatch=async (names,group)=>{window.batch={names,group};return {ok:true,count:names.length,skipped:[]};};
      impl.backupList=async()=>[{name:'2026-02-03',count:2},{name:'2026-02-02',count:1}];
      impl.backupCheck=async name=>{
        if(name==='2026-02-02')return {ok:false,error:'窗口翻译资料无法读取'};
        if(!window.oldCheck)await new Promise(resolve=>window.oldCheck=resolve);
        return {ok:true,count:2,groups:[{label:'客户跟进',count:1},{label:'工作台设置',count:1}]};
      };
      impl.backupRestore=async name=>{window.restored=name;return {ok:true};};
      window.dataActions=[];
      impl.select=async id=>window.dataActions.push(['select',id]);
      impl.openDataPage=async(...args)=>window.dataActions.push(['data',...args]);
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    await page.evaluate(() => { window.__pick = null; });
    await page.locator('.ws',{hasText:'Account1'}).first().click({button:'right'});
    await page.waitForFunction(()=>window.__menus.length);
    const items=await page.evaluate(()=>window.__menus[0]);
    for(const id of ['sdReload','sdRelease','sdHide','badgeColor','autoLaunch','notifications','sdAccounts','rename','icon','note','remove'])assert(items.includes(id),id);
    for(const id of ['release','chromeMode','shortcut'])assert(!items.includes(id),id);
    assert(!items.includes('data'));
    await page.evaluate(()=>window.__pick='data');
    await page.locator('.ws',{hasText:'客户 A'}).first().click({button:'right'});
    await page.waitForFunction(()=>window.dataActions.some(([op])=>op==='data'));
    assert.deepEqual(await page.evaluate(()=>window.dataActions),[['data',5,'chrome:客户 A']],
      'the menu must request one specific browser without a separate selection race');
    await page.evaluate(()=>{void settings({section:'data'});});
    await page.getByRole('button',{name:'打开资料页',exact:true}).click();
    await page.waitForFunction(()=>window.dataActions.length===2);
    assert.deepEqual(await page.evaluate(()=>window.dataActions[1]),['data'],'the global entry keeps its default scope');
    await page.evaluate(()=>window.__pick='up');
    await page.locator('.ws',{hasText:'Account1'}).first().click({button:'right'});
    assert.deepEqual(await page.evaluate(()=>window.__moved),['g:chat','signalDesktop:Account1-fake','chrome:客户 A','before']);
    await page.evaluate(()=>window.__pick='badgeColor');
    const openBadge=()=>page.locator('.ws',{hasText:'Account1'}).first().click({button:'right'});
    await openBadge();
    await page.getByRole('button',{name:'#029d88'}).click();
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await openBadge();
    assert.equal(await page.getByLabel('通知角标颜色',{exact:true}).inputValue(),'#029d88');
    await page.getByRole('button',{name:'恢复默认',exact:true}).click();
    await page.locator('#btnAdd').click();
    await page.locator('.choice',{hasText:'信号桌面端'}).click();
    await page.locator('.choice',{hasText:'Account1'}).click();
    assert.deepEqual(await page.evaluate(()=>window.__calls),['signalDesktop:Account1-fake']);
    // 其他方式多开的 Signal 也列出来，点了就导入（资料留在原文件夹）
    await page.locator('#btnAdd').click();
    await page.locator('.choice',{hasText:'信号桌面端'}).click();
    await page.locator('.choice',{hasText:'默认的 Signal'}).waitFor();
    assert.equal(await page.locator('.choice',{hasText:'正在运行，导入时会请求正常关闭这个窗口'}).count(),1);
    await page.locator('.choice',{hasText:'Signal 号2'}).click();
    assert.deepEqual(await page.evaluate(()=>window.__calls),['signalDesktop:Account1-fake','import:D:\\多开\\号2']);
    const sites=require('../../frontend/adapters/registry.json').filter(x=>!x.desktop);
    await page.setViewportSize({width:880,height:600});
    await page.locator('#btnAdd').click();
    await page.locator('.add-engines .choice',{hasText:'Chrome 分身'}).click();
    await page.getByRole('button',{name:'批量编号'}).click();
    await page.getByLabel('名称前缀').fill('售后');
    await page.getByLabel('起始编号').fill('007');
    await page.getByLabel('创建数量').fill('101');
    assert(await page.locator('#modalActions .primary').isDisabled());
    await page.getByLabel('创建数量').fill('3');
    assert.match(await page.locator('.workspace-preview').innerText(),/售后-007.*售后-009/);
    await page.getByLabel('放入分组',{exact:true}).selectOption('chat');
    if(process.env.WORKSPACE_PREVIEW_DIR)await page.locator('#modalRoot .modal').screenshot({path:path.join(process.env.WORKSPACE_PREVIEW_DIR,'batch.png')});
    await page.getByRole('button',{name:'创建 3 个'}).click();
    assert.deepEqual(await page.evaluate(()=>batch),{names:['售后-007','售后-008','售后-009'],group:'chat'});
    assert.deepEqual(await page.evaluate(()=>added),[]);
    await page.evaluate(()=>{void restoreBackup();});
    const select=page.getByLabel('选择备份',{exact:true}), restore=page.getByRole('button',{name:'恢复并重启'});
    await page.waitForFunction(()=>!!window.oldCheck);
    assert(await restore.isDisabled());
    await select.selectOption('2026-02-02');
    await page.evaluate(()=>oldCheck());
    await page.getByText('窗口翻译资料无法读取').waitFor();
    assert(await restore.isDisabled());
    await select.selectOption('2026-02-03');
    await page.getByText('2 个文件通过检查').waitFor();
    if(process.env.WORKSPACE_PREVIEW_DIR)await page.locator('#modalRoot .modal').screenshot({path:path.join(process.env.WORKSPACE_PREVIEW_DIR,'restore.png')});
    await restore.click();
    assert.equal(await page.evaluate(()=>window.restored),'2026-02-03');
    for(const site of sites){
      await page.locator('#btnAdd').click();
      await page.waitForFunction(()=>[...document.querySelectorAll('.add-grid img')].every(n=>n.naturalWidth>0));
      assert.match(await page.locator('.add-grid .add-info').innerText(),/除信号网页端外.*快捷键翻译/);
      assert.equal(await page.locator('.add-site').count(),sites.length);
      assert.equal(await page.locator('.add-grid').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
      await page.locator('.add-site',{hasText:site.launchName}).click();
      const input=page.locator('#modalBody input').first();
      assert.equal(await input.inputValue(),site.launchName);
      assert.equal(await page.locator('.ic-quick [aria-checked=true]').getAttribute('title'),site.launchName);
      const name=site.launchName+' 02';
      await input.fill(name);
      await page.getByRole('button',{name:'新建并打开'}).click();
      await page.waitForFunction(n=>window.createdName===n&&window.iconSaved?.key==='chrome:'+n.toLowerCase(),name);
      const saved=await page.evaluate(()=>window.iconSaved);
      assert.equal(saved.key,'chrome:'+name.toLowerCase());
      assert.match(saved.img,/^data:image\/png;base64,/);
    }
    for(const existing of [true,false]){
      await page.locator('#btnAdd').click();
      await page.locator('.choice',{hasText:'信号网页端'}).click();
      await page.locator('.choice',{hasText:existing?'添加已有':'新建并扫码'}).click();
      if(existing)await page.locator('.choice',{hasText:'默认的 Signal'}).click();
      assert.equal(await page.locator('.ic-quick [aria-checked=true]').getAttribute('title'),'Signal');
      const profile=existing?'Signal Work':'Signal New';
      await page.locator('#modalBody input').first().fill(profile);
      await page.getByRole('button',{name:'新建并打开'}).click();
      await page.waitForFunction(n=>window.signalName===n&&window.iconSaved?.key==='chrome:'+n.toLowerCase(),profile);
    }
    assert.deepEqual(await page.evaluate(()=>window.added),[...sites.map(s=>s.id),'import:C:\\Users\\u\\AppData\\Roaming\\Signal','']);
    const menu=await browser.newPage({viewport:{width:280,height:285}});
    menu.setDefaultTimeout(4000);
    menu.on('pageerror',e=>errors.push(e.message));
    await menu.addInitScript(()=>{
      window.menuApi={on:fn=>fn({items:Array.from({length:30},(_,id)=>({id,label:'菜单项 '+id}))}),
        size:(w,h)=>window.fullHeight=h,pick:id=>window.chosen=id};
    });
    await menu.goto(require('node:url').pathToFileURL(path.join(UI,'menu.html')).href);
    // Poll from Node so Playwright doesn't evaluate strings under the menu CSP.
    async function untilMenu(predicate) {
      const deadline=Date.now()+4000;
      while(!await menu.evaluate(predicate)){
        if(Date.now()>=deadline)throw Error('Menu timed out: '+predicate);
        await new Promise(resolve=>setTimeout(resolve,40));
      }
    }
    await untilMenu(()=>window.fullHeight>innerHeight);
    await menu.mouse.move(80,145);await menu.mouse.wheel(0,400);
    await untilMenu(()=>document.querySelector('.cm').scrollTop>0);
    await menu.keyboard.press('End');
    await untilMenu(()=>document.querySelector('.cm-item:last-child').getBoundingClientRect().bottom<=innerHeight);
    await menu.locator('.cm-item').last().click();
    assert.equal(await menu.evaluate(()=>window.chosen),29);
    assert.deepEqual(errors,[]);
    console.log('PASS desktop Signal menu and linked account picker');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
