const { chromium } = require('playwright');
const fs = require('node:fs');
const assert = require('node:assert/strict');
(async () => {
  const panel = fs.readFileSync('payload/Signal-web/panel.html','utf8').replace('<head>', '<head><meta name="bt-panel-token" content="test">');
  const browser = await chromium.launch();
  try {
    for (const adding of [false,true]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      // Exercise the same-tab fallback when Windows/browser policy blocks popups.
      await page.addInitScript(() => { window.open=()=>null; });
      let started=0, shortcuts=0;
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
        return route.fulfill({json:{signal:true,nodeOk:true,bridgeReady:true,accounts:adding&&!started?[]:[{...account,running:!!started}]}});
      });
      await ctx.route('http://127.0.0.1:7701/**',route=>route.fulfill({body:'chat'}));
      await page.goto('http://127.0.0.1:7790/?manage=1');
      if(!adding){
        await page.getByRole('button',{name:'创建桌面快捷方式'}).click();
        await page.locator('.account-notice').filter({hasText:'Signal - Account2.lnk'}).waitFor();
        assert.equal(shortcuts,1);
        assert.equal(started,0);
      }
      await page.locator(adding?'#add':'[data-start="Account2"]').click({timeout:8000});
      await page.waitForURL('http://127.0.0.1:7701/**',{timeout:8000});
      assert.equal(started,1);await ctx.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
