// 在列表渲染后推送另一页的保存回执。确认框里看到的旧行不能授权删除新内容。
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const {attach,store}=require('./inject-host.cjs');
const key='gm:crm:wa-crm-data', current='msgr:777', source='msgr:333', trash='bt:crm:trash';
const sourceRow={name:'Other',records:[{time:1,id:'r',content:'shown'}]};
const currentRow={name:'Current',records:[{time:2,id:'c',content:'mine'}]};
const fixture='<main role="main"><h2>Current</h2><div role="textbox" contenteditable="true"></div></main>';
const patch=file=>path.resolve(process.argv[2],'..',file);

async function review(browser){
  const failed=[];
  function check(test,ok){
    console.log('CRM review '+test+' '+(ok?'preserved':'lost'));
    if(!ok)failed.push(test);
  }
  for(const mode of ['injected','compat']){
    const page=await browser.newPage({viewport:{width:1360,height:900}});
    page.setDefaultTimeout(7000);
    try{
      const errors=[],alerts=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('dialog',async d=>{
        if(d.type()==='alert')alerts.push(d.message());
        await d.accept(d.type()==='prompt'?'2':undefined);
      });
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:fixture}):r.abort());
      const s=await page.context().newCDPSession(page);
      if(mode==='injected')await attach(s,[]);
      const panel=page.locator('#wa-crm-body'),backup=panel.locator('.crm-backup');
      const button=(root,name)=>root.getByRole('button',{name,exact:true});
      const read=async()=>mode==='injected'?structuredClone(store[key]):page.evaluate(k=>window.fixtureData[k],key);
      async function open(){
        const initial={[key]:{[source]:sourceRow,[current]:currentRow},[trash]:[]};
        Object.assign(store,structuredClone(initial));
        await page.goto('https://www.messenger.com/e2ee/t/777');
        if(mode==='compat'){
          await page.addScriptTag({path:patch('background/bt-store.js')});
          await page.evaluate(initial=>{
            window.fixtureData=initial;
            const listeners=[];
            window.update=items=>{
              Object.assign(fixtureData,items);
              const ch=Object.fromEntries(Object.entries(items).map(([k,newValue])=>[k,{newValue}]));
              for(const fn of listeners)fn(ch,'local');
            };
            const local={get:async()=>structuredClone(fixtureData),set:async items=>update(structuredClone(items))};
            const queue=BTStorage.create(local);
            window.chrome??={};
            chrome.storage={local,onChanged:{addListener:fn=>listeners.push(fn)}};
            chrome.runtime={sendMessage:async({request})=>{
              try{return {ok:true,...await queue.request(request,location.origin)};}
              catch(e){return {ok:false,error:e.message};}
            }};
          },initial);
          await page.addScriptTag({path:patch('contentscript/wbx-crm.js')});
        }
        await page.locator('#wa-crm-toggle').waitFor({state:'attached'});
        await page.locator('#wa-crm-toggle').evaluate(n=>n.click());
        await panel.getByText('mine',{exact:true}).waitFor();
        await backup.evaluate(el=>el.open=true);
      }
      async function change(){
        const table=await read();
        table[source].records[0].content='new version';
        if(mode==='compat')await page.evaluate(items=>update(items),{[key]:table});
        else{
          store[key]=table;
          const {frameTree}=await s.send('Page.getFrameTree');
          const {executionContextId}=await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
          const changes={[key]:{newValue:table}};
          const result=await s.send('Runtime.evaluate',{contextId:executionContextId,
            expression:'__btEvent("storage",'+JSON.stringify(changes)+')',awaitPromise:true});
          assert(!result.exceptionDetails);
        }
        return table;
      }
      for(const merge of [true,false]){
        await open();
        if(merge){
          // A detached floating control should be reattached without repainting
          // its unchanged style. A genuine external change must still be fixed.
          const toggle=page.locator('#wa-crm-toggle');
          await toggle.evaluate(el=>{
            window.toggleWrites=0;
            window.toggleObserver=new MutationObserver(rows=>{window.toggleWrites+=rows.length;});
            window.toggleObserver.observe(el,{attributes:true,attributeFilter:['style']});
            window.testToggle=el;
            el.remove();
            document.querySelector('main').title='refreshed';
          });
          await page.waitForFunction(()=>window.testToggle.isConnected);
          const {writes,css}=await toggle.evaluate(el=>{
            window.toggleObserver.disconnect();
            const css=el.style.cssText;
            el.style.right='500px';
            document.querySelector('main').title='restyle';
            return {writes:window.toggleWrites,css};
          });
          assert.ok(css);
          assert.equal(writes,0,mode+' stable CRM toggle');
          await page.waitForFunction(css=>window.testToggle.style.cssText===css,css);
        }
        const show=()=>button(panel,merge?'找回记录':'查看所有客户').click();
        const dialog=page.locator(merge?'#crm-recover':'#crm-overlay');
        const row=dialog.locator('.crm-list-item',{hasText:'Other'});
        const act=button(row,merge?'合并到当前':'删除');
        await show();
        await act.waitFor();
        const latest=await change();
        const count=alerts.length;
        await act.click();
        await page.waitForFunction(()=>!document.querySelector('[data-crm-overlay]')?.textContent.includes('Other') ||
          /合并未完成|删除未完成/.test(document.querySelector('#wa-crm-status').textContent));
        const intact=JSON.stringify(await read())===JSON.stringify(latest);
        check(mode+' '+(merge?'stale-merge':'stale-delete'),intact);
        if(intact){
          assert(merge || alerts.length>count);
          await button(dialog,'关闭').click();
          await show();
          await act.click();
          await row.waitFor({state:'detached'});
          if(!merge)await button(dialog,'关闭').click();
          const after=await read();
          assert(!after[source]);
          if(merge)assert(after[current].records.some(r=>r.content==='new version'));
          else assert.deepEqual(after[current],currentRow);
        }
      }
      await open();
      const edit=panel.locator('.crm-timeline textarea');
      await button(panel,'编辑').click();
      await edit.fill('unsaved local edit');
      await button(panel,'找回记录').click();
      const recovery=page.locator('#crm-recover');
      const item=recovery.locator('.crm-list-item',{hasText:'Other'});
      await button(item,'合并到当前').click();
      await page.waitForFunction(()=>!document.querySelector('#crm-recover') ||
        /草稿/.test(document.querySelector('#wa-crm-status').textContent) && !document.querySelector('#crm-recover .crm-list-item button:disabled'));
      const kept=await edit.count()===1 && await edit.inputValue()==='unsaved local edit' && !!(await read())[source];
      check(mode+' draft',kept);
      if(kept){
        await button(recovery,'关闭').click();
        await button(panel,'保存修改').click();
        await panel.getByText('unsaved local edit',{exact:true}).waitFor();
        await button(panel,'找回记录').click();
        await button(item,'合并到当前').click();
        await recovery.waitFor({state:'detached'});
        assert.deepEqual((await read())[current].records.map(r=>r.content),['unsaved local edit','shown']);
        // 回收站恢复也会重建面板。核对草稿及打开列表后切换会话的情形。
        const restore=button(item,'恢复到当前');
        await panel.getByText('shown',{exact:true}).waitFor();
        await button(panel,'编辑').first().click();
        await edit.fill('pending change');
        await button(panel,'找回记录').click();
        const denied=page.waitForEvent('dialog',{predicate:d=>d.type()==='alert'});
        await restore.click();
        assert.match((await denied).message(),/草稿/);
        assert.equal(await edit.inputValue(),'pending change');
        await button(recovery,'关闭').click();
        await button(panel,'取消').click();
        await button(panel,'找回记录').click();
        await restore.waitFor();
        await page.evaluate(()=>history.replaceState({},'', '/e2ee/t/888'));
        const moved=page.waitForEvent('dialog',{predicate:d=>d.type()==='alert'});
        await restore.click();
        assert.match((await moved).message(),/切换联系人/);
        const prior=await read();
        assert(!prior['msgr:888']);
        await page.evaluate(()=>history.replaceState({},'', '/e2ee/t/777'));
        await restore.click();
        await recovery.waitFor({state:'detached'});
        assert.deepEqual((await read())[current].records,prior[current].records);
        console.log('CRM review '+mode+' restore preserved');
      }
      await open();
      const select=async(name,raw)=>{
        const chooser=page.waitForEvent('filechooser');
        await button(panel,name).click();
        await (await chooser).setFiles({name:'records.json',mimeType:'application/json',buffer:Buffer.from(raw)});
      };
      const full='{"msgr:333":{"name":"first"},"msgr:\\u003333":{"name":"last"}}';
      const before=await read();
      const notice=page.waitForEvent('dialog',{predicate:d=>d.type()==='alert'});
      await select('导入全部备份',full);
      const message=(await notice).message();
      check(mode+' duplicate-backup',message.includes('重复') && JSON.stringify(before)===JSON.stringify(await read()));
      await open();
      const invalid='{"fields":{"city":"first","c\\u0069ty":"last"}}';
      const event=page.waitForEvent('dialog');
      await select('导入到当前联系人',invalid);
      const first=await event;
      if(first.type()==='confirm')await page.waitForFunction(()=>Array.from(document.querySelectorAll('.crm-fields input')).some(el=>el.value==='last'));
      check(mode+' duplicate-contact',first.type()==='alert' && first.message().includes('重复') &&
        JSON.stringify(before)===JSON.stringify(await read()));
      if(first.type()==='alert'){
        await select('导入到当前联系人',JSON.stringify({fields:{city:'Paris'},records:[
          {id:'new1',time:3,content:'quoted "key": { }'},{id:'new2',time:4,content:'é'}]}));
        await panel.getByText('é',{exact:true}).waitFor();
        assert.equal((await read())[current].city,'Paris');
      }
      assert.deepEqual(errors,[]);
    }finally{await page.close();}
  }
  assert.deepEqual(failed,[]);
  console.log('PASS CRM stale decisions, draft protection and duplicate file fields');
}
module.exports=review;
if(require.main===module)(async()=>{
  const browser=await chromium.launch();
  try{await review(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
