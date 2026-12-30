'use strict';
const {chromium} = require('playwright');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER || undefined, headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1280,height:860}});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => {
      const state = {
        engines:{chrome:true,ads:true,signal:true,hy:{}}, workspaces:[], external:[], adsAll:[], bitAll:[], groups:[],
        sidebarOrder:[], theme:'light', layoutEpoch:1, activeId:null, hasKey:false, embedding:true, lock:{on:false},
        health:{level:'bad',n:3}
      };
      const updates=[];
      window.calls=[];
      window.restoreWorkspace = () => updates.forEach(fn=>fn({...state,layoutEpoch:2,theme:'dark'}));
      window.bt = new Proxy({}, {get:(_,key)=>{
        if(key==='then')return undefined;
        if(key==='on')return (event,fn)=>{if(event==='state')updates.push(fn);};
        return async ()=>{
          window.calls.push(key);
          if(key==='state')return state;
          if(key==='aiKeys')return [{id:'demo',name:'demo',provider:'deepseek',mask:'••••'}];
          if(key==='versionInfo')return {label:'fixture',build:'build-810'};
          return null;
        };
      }});
    });
    await page.goto(pathToFileURL(path.resolve(process.argv[2],'index.html')).href);
    await page.evaluate(()=>document.querySelector('.splash')?.remove());
    await page.locator('#engines .ai-keys-chip.ok').waitFor();
    await page.evaluate(()=>window.restoreWorkspace());
    await page.keyboard.press('Control+Alt+d');
    assert.equal(await page.locator('#btnHealth,.ai-scan-chip,.ai-scan-ask,.ai-scan-report').count(),0);
    assert.doesNotMatch(await page.locator('#engines').textContent(),/电脑排查|体检/);
    await page.evaluate(()=>{void settings();});
    await page.locator('.settings2 .set-nav').waitFor();
    const body=await page.locator('#modalBody').textContent();
    assert.doesNotMatch(body,/电脑排查|指挥舱体检|故障修复中心/);
    assert.match(body,/导出诊断包/);
    const calls=await page.evaluate(()=>window.calls);
    assert.ok(calls.includes('state') && calls.includes('aiKeys'));
    assert.deepEqual(calls.filter(k=>/^(aiScan|health)/i.test(k)),[],'no collector or follow-up in a restored workspace');
    assert.deepEqual(errors,[]);
    console.log('PASS retired diagnostics absent after restoring old status, shared keys and support export available');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
