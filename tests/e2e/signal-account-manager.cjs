const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
(async () => {
  const path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bt-manager-'));
  let panel;
  try {
    fs.copyFileSync('payload/Signal-web/panel.html',path.join(dir,'panel.html'));
    require('node:child_process').execFileSync(process.execPath,['tools/signal-panel-entry.cjs',dir]);
    panel=fs.readFileSync(path.join(dir,'panel.html'),'utf8').replace('<head>', '<head><meta name="bt-panel-token" content="test">');
  } finally {fs.rmSync(dir,{recursive:true});}
  const browser = await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  try {
    for (const mode of ['start','add','running','slow','saveFailed','addRetry']) {
      const adding=mode==='add'||mode==='addRetry';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const dialogs=[];
      page.on('dialog',async d=>{dialogs.push(d.type());await d.accept();});
      let releaseStart, savedNote='', rejectNote=mode==='saveFailed';
      const blocked=new Promise(resolve=>releaseStart=resolve);
      let started=0, shortcuts=0, delayed=mode==='add';
      const account={name:'Account2',trayNumber:'2',webPort:7701,url:'http://127.0.0.1:7701/',note:''};
      await ctx.route('http://127.0.0.1:7790/**', async route=>{
        const path=new URL(route.request().url()).pathname;
        if(path==='/') return route.fulfill({contentType:'text/html; charset=utf-8',body:panel});
        if(path==='/api/accounts/Account2'){
          if(rejectNote)return route.fulfill({status:500,json:{error:'test'}});
          savedNote=route.request().postDataJSON().note;
          return route.fulfill({json:{ok:true}});
        }
        if(path==='/api/desktop-shortcut'){
          const request=route.request();
          assert.equal(request.method(),'POST');
          assert.equal(request.headers().authorization,'Bearer test');
          assert.deepEqual(request.postDataJSON(),{name:account.name});
          shortcuts++;
          return route.fulfill({json:{fileName:'Signal - Account2.lnk'}});
        }
        if(path==='/api/start'||path==='/api/accounts'){
          assert.equal(route.request().method(),'POST');
          assert.equal(path,adding?'/api/accounts':'/api/start');
          if(!adding)assert.equal(route.request().postDataJSON().name,account.name);
          started++;
          if(mode==='slow'||mode==='addRetry')await blocked;
          return route.fulfill({json:{addedAccountName:account.name}});
        }
        if(delayed&&started&&route.request().headers().referer?.includes('?wait=')){
          delayed=false;return route.fulfill({json:{accounts:[]}});
        }
        return route.fulfill({json:{signal:true,nodeOk:true,bridgeReady:true,accounts:mode==='add'&&!started?[]:[{...account,running:!!started||mode==='running'}]}});
      });
      await ctx.route('http://127.0.0.1:7701/**',route=>route.fulfill({body:'chat'}));
      await page.goto('http://127.0.0.1:7790/?manage=1');
      if(!adding){
        await page.getByRole('button',{name:'创建桌面快捷方式'}).click();
        await page.locator('.account-notice').filter({hasText:'Signal - Account2.lnk'}).waitFor();
        assert.equal(shortcuts,1);
        assert.equal(started,0);
      }
      const open=page.locator(adding?'#add':mode==='running'?'#list a.btn':'[data-start="Account2"]');
      const note=page.locator('[data-note="Account2"]');
      if(rejectNote){
        await note.fill('保留备注');
        await open.click();
        await page.locator('.account-notice').filter({hasText:'未保存'}).waitFor({timeout:4000});
        assert.equal(started,0);assert.equal(await note.inputValue(),'保留备注');
        rejectNote=false;
      }
      if(mode==='addRetry'){
        const created=page.waitForRequest('**/api/accounts');
        await open.click();await created;
        rejectNote=true;
        await note.fill('添加期间修改');releaseStart();
        await page.locator('[data-note-retry]').waitFor({timeout:4000});
        rejectNote=false;
        await open.click({timeout:4000});
        assert.equal(savedNote,'添加期间修改');
      }else if(mode==='slow'){
        const startedRequest=page.waitForRequest('**/api/start');
        await open.click();await startedRequest;
        await note.fill('启动期间修改');
        releaseStart();
      }else await open.click({timeout:8000});
      await page.waitForURL('http://127.0.0.1:7701/**',{timeout:8000});
      assert.deepEqual(dialogs,[]);
      if(mode==='slow')assert.equal(savedNote,'启动期间修改');
      if(mode==='saveFailed')assert.equal(savedNote,'保留备注');
      assert.equal(ctx.pages().length,1);
      assert.equal(delayed,false);
      assert.equal(new URL(page.url()).searchParams.get('panel'),'http://127.0.0.1:7790/?manage=1');
      assert.equal(started,mode==='running'?0:1);await ctx.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
