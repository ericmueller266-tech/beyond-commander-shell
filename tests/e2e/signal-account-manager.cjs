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
    for (const mode of ['start','add','running']) {
      const adding=mode==='add';
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      let started=0, shortcuts=0, delayed=adding;
      const account={name:'Account2',trayNumber:'2',webPort:7701,url:'http://127.0.0.1:7701/',note:''};
      await ctx.route('http://127.0.0.1:7790/**', async route=>{
        const path=new URL(route.request().url()).pathname;
        if(path==='/') return route.fulfill({contentType:'text/html; charset=utf-8',body:panel});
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
          started++;return route.fulfill({json:{addedAccountName:account.name}});
        }
        if(delayed&&started&&route.request().headers().referer?.includes('?wait=')){
          delayed=false;return route.fulfill({json:{accounts:[]}});
        }
        return route.fulfill({json:{signal:true,nodeOk:true,bridgeReady:true,accounts:adding&&!started?[]:[{...account,running:!!started||mode==='running'}]}});
      });
      await ctx.route('http://127.0.0.1:7701/**',route=>route.fulfill({body:'chat'}));
      await page.goto('http://127.0.0.1:7790/?manage=1');
      if(!adding){
        await page.getByRole('button',{name:'创建桌面快捷方式'}).click();
        await page.locator('.account-notice').filter({hasText:'Signal - Account2.lnk'}).waitFor();
        assert.equal(shortcuts,1);
        assert.equal(started,0);
      }
      await page.locator(adding?'#add':mode==='running'?'#list a.btn':'[data-start="Account2"]').click({timeout:8000});
      await page.waitForURL('http://127.0.0.1:7701/**',{timeout:8000});
      assert.equal(ctx.pages().length,1);
      assert.equal(delayed,false);
      assert.equal(new URL(page.url()).searchParams.get('panel'),'http://127.0.0.1:7790/?manage=1');
      assert.equal(started,mode==='running'?0:1);await ctx.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
