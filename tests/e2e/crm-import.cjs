// 两次选择、解锁的完成顺序可相反。只允许用户最后选择的文件进入预览和提交。
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({executablePath: process.env.BEYOND_TEST_BROWSER || undefined});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(5000);
    const base = 'https://fixture.test/';
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const url=route.request().url();
      const file=url.slice(base.length).split('?')[0];
      if(!url.startsWith(base)||!['data.html','bt-pack.js','data.js'].includes(file))return route.abort();
      return route.fulfill({path:path.resolve(process.argv[2],'beyond-shell-v2',file)});
    });
    await page.addInitScript(()=>{
      window.chrome ??= {};
      window.submitted=[];
      window.chrome.runtime={sendMessage(message,reply){
        if(message.op==='snapshot')return reply({ok:true,storage:location.search==='?damaged'?{'gm:crm:wa-crm-data':null}:{},stagedImport:true});
        if(message.op==='import')submitted.push(message.crm.data);
        reply({ok:true});
      }};
    });
    const pack = name=>({format:'beyond-translator-pack',version:1,crm:{[name]:{name}}});
    const select = data=>page.locator('#imFile').setInputFiles({
      name:'demo.btpack',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))
    });
    for (const unlock of [false,true]){
      await page.goto(base+'data.html');
      await page.locator('#stats .stat').first().waitFor();
      if(unlock){
        const sealed=await page.evaluate(data=>BTPack.encrypt(data,'test-only'),pack('first'));
        await select(sealed);
        await page.locator('#imPw').fill('test-only');
        await page.evaluate(()=>{
          const decrypt=crypto.subtle.decrypt.bind(crypto.subtle);
          crypto.subtle.decrypt=(...args)=>new Promise(resolve=>{
            window.release=async()=>resolve(await decrypt(...args));
          });
        });
        await page.locator('#imUnlock').click();
      }else{
        await page.evaluate(()=>{
          const read=File.prototype.text;
          File.prototype.text=function(){
            File.prototype.text=read;
            return new Promise(resolve=>{window.release=async()=>resolve(await read.call(this));});
          };
        });
        await select(pack('first'));
      }
      await page.waitForFunction(()=>!!window.release);
      await select(pack('last'));
      await page.locator('#doImport').waitFor();
      await page.evaluate(async()=>{await release();await new Promise(requestAnimationFrame);});
      await page.locator('#doImport').click();
      assert.deepEqual(await page.evaluate(()=>submitted),[pack('last').crm]);
    }
    await page.goto(base+'data.html?damaged');
    await page.locator('#exSummary').filter({hasText:'客户资料格式异常'}).waitFor();
    assert.equal(await page.locator('#doExport').isDisabled(),true);
    await page.locator('#exCrm').uncheck();
    assert.equal(await page.locator('#doExport').isEnabled(),true);
    assert.deepEqual(errors,[]);
    console.log('PASS 损坏客户表不导出空备份，仍可单独导出正常设置');
    console.log('PASS 文件读取和解锁乱序都只导入最终选择');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
