// 导入跟随最后选择的文件，导出沿用点击时确认的范围与密码。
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
          const read=File.prototype.arrayBuffer;
          File.prototype.arrayBuffer=function(){
            File.prototype.arrayBuffer=read;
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
    for (const encrypted of [false,true]) {
      await page.goto(base+'data.html');
      await page.locator('#stats .stat').first().waitFor();
      await page.locator('#exCrm').uncheck();
      if (encrypted) {
        await page.fill('#exPw','test-only');
        await page.fill('#exPw2','test-only');
      } else await page.locator('#exKeys').uncheck();
      await page.evaluate(()=>{
        const storage = {[BTPack.CRM_KEY]:{sample:{name:'fixture'}}};
        chrome.runtime.sendMessage = (message,reply)=>{
          if (message.op==='snapshot') window.release=()=>reply({ok:true,storage});
        };
        // 保留实际生成的 Blob，不写入下载目录。
        HTMLAnchorElement.prototype.click=function(){window.file=fetch(this.href).then(r=>r.json());};
      });
      await page.click('#doExport');
      await page.waitForFunction(()=>!!window.release);
      await page.locator('#exCrm').check();
      if (encrypted) await page.fill('#exPw','another-choice');
      await page.evaluate(()=>release());
      await page.waitForFunction(()=>!!window.file);
      const exported=await page.evaluate(async locked=>{
        const body=await window.file;
        return locked ? BTPack.decrypt(body,'test-only') : body;
      },encrypted);
      assert.deepEqual(exported.includes,{crm:false,settings:true,keys:encrypted});
      assert.ok(!Object.hasOwn(exported,'crm'));
    }
    console.log('PASS 导出等待快照期间改选范围或修改密码不影响已确认的资料包');
    await page.goto(base+'data.html');
    await page.locator('#stats .stat').first().waitFor();
    const duplicate='{"format":"beyond-translator-pack","version":1,"crm":{"x":{"name":"first","na\\u006de":"last"}}}';
    await page.locator('#imFile').setInputFiles({name:'ambiguous.btpack',mimeType:'application/json',buffer:Buffer.from(duplicate)});
    await page.waitForFunction(()=>document.querySelector('#imNote').textContent);
    assert.equal(await page.locator('#doImport').isVisible(),false,'duplicate pack member must block preview');
    assert.deepEqual(await page.evaluate(()=>submitted),[]);
    const damaged=Buffer.from('\uFEFF'+JSON.stringify(pack('contact')));
    damaged[damaged.indexOf('contact')]=255;
    await page.locator('#imFile').setInputFiles({name:'damaged.btpack',mimeType:'application/json',buffer:damaged});
    await page.waitForFunction(()=>document.querySelector('#imNote').textContent);
    const preview=await page.locator('#doImport').isVisible();
    if(preview)await page.locator('#doImport').click();
    console.log('CRM review invalid bytes preview',preview,'imports',await page.evaluate(()=>submitted.length));
    assert.equal(preview,false,'bad UTF-8 in a customer key must stop preview');
    assert.match(await page.locator('#imNote').textContent(),/编码/);
    assert.deepEqual(await page.evaluate(()=>submitted),[]);
    await select(pack('valid'));
    await page.locator('#doImport').click();
    assert.deepEqual(await page.evaluate(()=>submitted),[pack('valid').crm]);
    console.log('PASS ambiguous pack rejected before preview, clean re-selection allowed');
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
