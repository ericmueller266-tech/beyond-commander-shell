const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const {chromium}=require(require.resolve('playwright',{paths:[process.cwd()]}));
const script=fs.readFileSync('bundles/dom/commander-crm.js');
(async()=>{
 const server=http.createServer((req,res)=>{
   if(req.url.endsWith('.js')){res.setHeader('content-type','text/javascript');res.end(script);return;}
   res.end('<div id="app"><p data-crm-conversation="first"></p></div><script src="/crm.js"></script>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true});
  const page=await browser.newPage({acceptDownloads:true});
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>console.error(e));
  await page.addInitScript(()=>{
    window.commanderCrm={account:async()=>'demo',sync:async()=>({}),folder:async()=>{},
      read:async keys=>Object.fromEntries(keys.filter(k=>localStorage.getItem(k)!==null).map(k=>[k,JSON.parse(localStorage.getItem(k))])),
      write:async values=>Object.entries(values).forEach(([k,v])=>localStorage.setItem(k,JSON.stringify(v)))};
    document.documentElement && (document.documentElement.dataset.crmTitle='示例');
    localStorage.setItem(JSON.stringify(['commander-library','customer','first']),JSON.stringify([{key:'旧客户',value:'旧备注'}]));
  });
  await page.goto('http://127.0.0.1:'+server.address().port);
  const note=page.locator('.crm-sec-profile textarea');
  await note.waitFor();assert.match(await note.inputValue(),/旧客户：旧备注/);
  await page.getByLabel('资料姓名').fill('甲');
  await page.getByText('立即保存',{exact:true}).click();
  await page.getByPlaceholder('填写本次跟进内容…').fill('周五回访');
  await page.getByText('添加记录',{exact:true}).click();
  await page.locator('.crm-timeline').getByText('周五回访',{exact:true}).waitFor();
  await page.reload();
  await page.locator('.crm-timeline').getByText('周五回访',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('资料姓名').inputValue(),'甲');
  await page.getByText('全部客户 · 备份与导入',{exact:true}).click();
  const downloading=page.waitForEvent('download');
  await page.getByText('导出全部备份',{exact:true}).click();
  const snapshot=JSON.parse(fs.readFileSync(await (await downloading).path(),'utf8'));
  assert.equal(snapshot['signal:demo:first'].records[0].content,'周五回访');
  await page.evaluate(()=>{document.querySelector('[data-crm-conversation]').dataset.crmConversation='second';});
  await page.waitForFunction(()=>document.querySelector('.crm-sec-profile input')?.value==='');
  const selecting=page.waitForEvent('filechooser');
  await page.getByText('导入全部备份',{exact:true}).click();
  await (await selecting).setFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({'signal:demo:second':{name:'乙',records:[]}}))});
  page.on('dialog',d=>d.accept());
  await page.getByRole('dialog').getByText('合并',{exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.crm-sec-profile input')?.value==='乙');
  console.log('客户备注升级、资料持久化、记录、切换、导出、导入通过');
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
