'use strict';
const assert=require('node:assert/strict');

const phrase=id=>({id,title:id,body:id,group:'',pinned:false});
const term=id=>({id,source:id,target:id,language:'en'});
const fixture=id=>({terms:[term(id)],phrases:[phrase(id)]});
const fileFor=id=>({name:id+'.json',mimeType:'application/json',
  buffer:Buffer.from(JSON.stringify({format:'beyond-translation-tools',version:1,...fixture(id)}))});

// Hold the file read while a real focus refresh delivers a new shared revision.
// Only the synthetic host's request is observed. No site or remote account is used.
async function importDuringRefresh(browser, signalOrigin, workspace, observe) {
  const web=!signalOrigin;
  const page=await browser.newPage();
  page.setDefaultTimeout(6000);
  let hooks, previous;
  const session=await page.context().newCDPSession(page);
  let contextId;
  async function run(fn) {
    const result=await session.send('Runtime.evaluate',{contextId,expression:'('+fn+')()',awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description||'fixture failed');
    return result.result.value;
  }
  let current={...fixture('first'),revision:1},writes=[];
  const exchange=data=>{
    if(data.next){
      writes.push(data);
      current={...data.next,revision:current.revision+1};
    }
    return data.revision===current.revision?{unchanged:true}:current;
  };
  try {
    if(web){
      const host=require('./inject-host.cjs');
      hooks=host.hooks;previous=hooks.sharedReplies;hooks.sharedReplies=exchange;
      await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:
        '<!doctype html><div id="app"><div id="side"><div id="pane-side"></div></div><div id="main"><footer><div contenteditable="true" role="textbox"></div></footer></div></div>'}));
      await host.attach(session,[]);
      await page.goto('https://web.whatsapp.com/');
      const {frameTree}=await session.send('Page.getFrameTree');
      ({executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'}));
      await page.locator('[data-bt-action=replies]').click();
      await page.getByLabel('管理快捷回复').click();
    } else {
      await page.goto(signalOrigin+'/');
      const source=workspace.match(/function connectReplies\(\{send,read,apply,offlineKey\}\)\{[^]*?\n\}/);
      assert(source,'prepared bridge reply connection missing');
      await page.addScriptTag({content:source[0]});
      await page.exposeFunction('syncReplies',exchange);
      await page.evaluate(async()=>{
        const {createProductivityTools}=await import('/translation-productivity.js');
        const {connectReplies}=window;
        let live={terms:[],phrases:[]};
        const read=()=>live,apply=data=>{live=data;box.refreshLibrary();};
        const setValue=connectReplies({send:window.syncReplies,read,apply,offlineKey:'fixture-offline'});
        const box=createProductivityTools({getValue:read,setValue,getContext:()=>'',extraTabs:[]});
        box.open();
      });
    }
    const root=page.locator('#bt-translation-productivity');
    const file=root.locator('input[type=file]');
    await root.getByRole('heading',{name:'first',exact:true}).waitFor();
    await run(()=>{
      const original=File.prototype.text;
      File.prototype.text=async function(){
        File.prototype.text=original;
        const body=await original.call(this);
        await new Promise(res=>{globalThis.resumeImport=res;});
        return body;
      };
    });
    await file.setInputFiles(fileFor('incoming'));
    await page.waitForFunction(()=>!!document.querySelector('#bt-translation-productivity input[type=file]')?.files.length);
    await run(async()=>{
      const until=performance.now()+5000;
      while(!globalThis.resumeImport){
        if(performance.now()>until)throw Error('file read did not start');
        await new Promise(requestAnimationFrame);
      }
    });
    current={...fixture('concurrent'),revision:2};
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await root.getByRole('heading',{name:'concurrent',exact:true}).waitFor();
    await run(()=>globalThis.resumeImport());
    await root.locator('.bp-status').filter({hasText:'已合并'}).waitFor();
    assert.equal(writes.length,1);
    const {before,next}=writes[0];
    observe?.(writes[0]);
    console.log('::notice title=Import race::',web?'web':'bridge',JSON.stringify({
      before:before.phrases.map(r=>r.id),next:next.phrases.map(r=>r.id),terms:next.terms.map(r=>r.id)
    }));
    for(const kind of ['phrases','terms']){
      assert.deepEqual(before[kind],fixture('concurrent')[kind]);
      assert.deepEqual(next[kind],[...fixture('concurrent')[kind],...fixture('incoming')[kind]]);
    }
    await root.getByRole('heading',{name:'incoming',exact:true}).waitFor();
    await file.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{')});
    await root.locator('.bp-status').filter({hasText:'备份不是有效 JSON'}).waitFor();
    assert.equal(writes.length,1);
    // A second choice supersedes a slow read. Observe both handlers completing,
    // so that an unwanted late save cannot pass merely because it has not run yet.
    await run(()=>{
      const input=document.querySelector('#bt-translation-productivity input[type=file]');
      const onChange=input.onchange;
      input.onchange=function(event){
        const name=this.files[0].name;
        const result=onChange.call(this,event);
        if(name==='slow.json')globalThis.slowDone=result;
        return result;
      };
      const read=File.prototype.text;
      File.prototype.text=function(){
        if(this.name!=='slow.json')return read.call(this);
        File.prototype.text=read;
        return new Promise(resolve=>{globalThis.releaseSlow=()=>resolve(read.call(this));});
      };
    });
    await file.setInputFiles(fileFor('slow'));
    assert.ok(await run(()=>typeof globalThis.releaseSlow==='function'));
    await file.setInputFiles(fileFor('latest'));
    await root.getByRole('heading',{name:'latest',exact:true}).waitFor();
    await run(async()=>{globalThis.releaseSlow();await globalThis.slowDone;});
    assert.equal(writes.length,2);
    for(const kind of ['phrases','terms']){
      assert.deepEqual(writes[1].before[kind],next[kind]);
      assert.deepEqual(writes[1].next[kind],[...next[kind],...fixture('latest')[kind]]);
    }
    console.log('PASS imports retain concurrent replies and terms without restoring removed rows',web?'web':'bridge');

    // The file includes the backup envelope and indentation. The library
    // itself is under the size limit, including the host's migration marker.
    const library={
      phrases:Array.from({length:130},(_,i)=>({...phrase('p'+i),body:'x'.repeat(7970)})),
      terms:[{...term('last'),target:'保留完整内容'}]
    };
    assert(Buffer.byteLength(JSON.stringify({...library,revision:5,sources:{['0'.repeat(64)]:true}}))<1048576);
    const refresh=async lists=>{
      current={...lists,revision:current.revision+1};
      await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    };
    await refresh(library);
    await root.getByRole('heading',{name:'p129',exact:true}).waitFor();
    // Edge may launch a second target for a download. Capture the actual
    // clicked blob in the bridge and check the on-disk download in Chromium.
    if(!web)await page.evaluate(()=>{
      const create=URL.createObjectURL, blobs=new Map();
      URL.createObjectURL=function(blob){
        const href=create.call(this,blob);
        blobs.set(href,blob);
        return href;
      };
      document.querySelector('#bt-translation-productivity').addEventListener('click',event=>{
        const a=event.target.closest('a[download]');
        if(!a)return;
        event.preventDefault();
        URL.createObjectURL=create;
        const b=blobs.get(a.href);
        window.exportedFile={name:a.download,data:b.text().then(text=>[b.type,b.size,text])};
        blobs.clear();
      },true);
    });
    const downloaded=web && page.waitForEvent('download');
    await root.getByRole('button',{name:'导出回复与术语'}).click();
    let buffer;
    if(web){
      const chunks=[];
      for await(const chunk of await (await downloaded).createReadStream())chunks.push(chunk);
      buffer=Buffer.concat(chunks);
    }else{
      const [name,type,size,body]=await page.evaluate(async()=>[window.exportedFile.name,...await window.exportedFile.data]);
      assert.match(name,/\.json$/);
      assert.equal(type,'application/json');
      buffer=Buffer.from(body,'utf8');
      assert.equal(buffer.length,size);
    }
    const backup=JSON.parse(buffer.toString('utf8'));
    assert.deepEqual(backup,{format:'beyond-translation-tools',version:1,...library});
    await refresh({phrases:[],terms:[]});
    await root.getByRole('heading',{name:'p129',exact:true}).waitFor({state:'detached'});
    const importBackup=async bytes=>{
      await file.setInputFiles({name:'exported.json',mimeType:'application/json',buffer:bytes});
      await page.waitForFunction(()=>!document.querySelector('#bt-translation-productivity input[type=file]').files.length);
      return root.locator('.bp-status').innerText();
    };
    const status=await importBackup(buffer);
    console.log('Exported reply backup',web?'web':'bridge',buffer.length,status);
    assert.match(status,/已合并 131 条/);
    assert.equal(writes.length,3);
    assert.deepEqual(writes[2].next,library);
    backup.phrases.push({...phrase('over'),body:'z'.repeat(8000)});
    assert.match(await importBackup(Buffer.from(JSON.stringify(backup))),/超过|不超过/);
    assert.equal(writes.length,3,'oversized library must not reach the host');
    console.log('PASS near-limit reply backup restores every phrase and term',web?'web':'bridge');
  } finally {
    if(hooks)hooks.sharedReplies=previous;
    await page.close();
  }
}
module.exports=importDuringRefresh;
if(require.main===module)(async()=>{
  const browser=await require('playwright').chromium.launch();
  try{await importDuringRefresh(browser);}finally{await browser.close();}
})().catch(e=>{console.error('::error::Import fixture',e.name,e.stack?.match(/replies-import\.cjs:\d+/)?.[0]);console.error(e);process.exitCode=1;});
