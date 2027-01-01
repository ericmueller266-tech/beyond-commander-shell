const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-signal-'));
const src=path.resolve(process.argv[2]);
// Observe copy data without writing to the system clipboard.
const fixture=fs.readFileSync(path.join(src,'signal-desktop.js'),'utf8').replace("const root=host.attachShadow({mode:'closed'});","const root=host.attachShadow({mode:'open'});").replace("e.clipboardData.setData('text/plain',lines.join","globalThis.__copiedDemo=(0,lines.join");
fs.writeFileSync(path.join(dir,'bundle-isolated.js'),fixture);
fs.writeFileSync(path.join(dir,'bundle-main.js'),'');
process.argv[2]=dir;
const {attach,hooks,store}=require('./inject-host.cjs');
// Isolate Enter from the independent idle preview timer on slow CI runners.
store['gm:translate:chat-tr-all-v3:file://']={livePreview:false,bubble:'google',draft:'google',reverse:'google',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
const deepl=process.argv.includes('--deepl');
if(deepl)Object.assign(store['gm:translate:chat-tr-all-v3:file://'],{profiles:{deepl:{key:'pro-test'}},bubble:'deepl',draft:'deepl',reverse:'deepl'});
let libraryRevision=1;
hooks.sharedReplies=async req=>{
 assert(!('profiles' in (req.legacy||{})));
 return {revision:libraryRevision,phrases:[{id:'demo',title:'shared-'+libraryRevision,body:'sample',group:'test',pinned:true}],terms:[]};
};
let translation='Hello',drafts=0,requests=0,reverseFailure=0,onDraft;
const media=[];
hooks.fetch=async d=>{
 if(deepl&&d.url==='https://api.deepl.com/v2/translate'){
   requests++;
   const draft=JSON.parse(d.body).target_lang.startsWith('EN');
   if(draft){drafts++;await onDraft?.();}
   if(!draft&&reverseFailure===1)throw Error('test network error');
   if(!draft&&reverseFailure===2)return {status:456,url:d.url,headers:{},body:'e30='};
   return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({translations:[{text:draft?translation:'译文'}]})).toString('base64')};
 }
 if(d.url.includes('/api/bt-media-bridges')||d.url.includes('/api/adult-gif/search')){
   media.push(new URL(d.url).pathname);
   const result=d.url.includes('bridges')?{bridges:[{name:'fixture',url:'http://127.0.0.1:7703/'}]}:{sourceQuery:'',results:[]};
   return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(result)).toString('base64')};
 }
 const draft=d.url.includes('sl=zh-CN');
 if(draft){drafts++;await onDraft?.();}
 return ({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(draft?[[[translation,'你好']]]:[[['译文','See you tomorrow']]])).toString('base64')});
};
fs.copyFileSync(require.resolve('quill/dist/quill.js'),path.join(dir,'quill.js'));
fs.writeFileSync(path.join(dir,'background.html'),`<!doctype html><meta charset="utf-8"><style>.ql-editor{width:110px}</style><div class="module-message__container" style="width:fit-content"><div class="module-message__text module-message__text--incoming">See you tomorrow</div><div class="module-message__metadata module-message__metadata--inline" style="font:12px/14px Arial">刚刚</div></div>
<div data-id="demo-A" class="module-conversation-list__item--contact-or-conversation--is-selected"></div><div class="CompositionArea"><div data-testid="CompositionInput"><div class="ql-container"><div class="ql-editor" contenteditable="plaintext-only"><p>你好</p></div></div></div><button aria-label="Emoji">☺</button><button aria-label="Attach">+</button></div>
<script src="quill.js"></script>
<script>
function showSend(){
 const button=document.createElement('button');button.ariaLabel='Send';button.textContent='Send';
 button.onclick=()=>sent++;document.querySelector('.CompositionArea').append(button);
}
window.sent=0;
if(location.search==='?buttons'){
 delete window.Quill;
 showSend();
 const root=document.querySelector('.ql-editor');
let owner=root.parentElement.__reactFiber$signal={stateNode:root.parentElement};
for(let i=0;i<240;i++)owner=owner.return={child:owner};
owner.stateNode={current:owner};
root.parentElement.__quill={root,getText:()=>window.staleDraft??root.innerText+'\\n'};document.addEventListener('keydown',e=>{if(e.key==='Enter')sent++})
}else{
 const q=new Quill('.ql-container',{modules:{keyboard:{bindings:{Enter:{key:'Enter',handler(range,{event}){
   window.lastEnter=event;sent++;window.bodySent=q.getContents().ops.map(({insert})=>
     typeof insert==='string'?insert:insert.emoji.value).join('').trim();
   window.soakEvents?.push(window.bodySent);
   q.root.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
   return false;
 }}}}}});
 // Signal 8.39 accepts plaintext-only in Scroll.isEnabled, unlike upstream Quill.
 q.scroll.isEnabled=()=>['true','plaintext-only'].includes(q.root.contentEditable);
 q.root.contentEditable='plaintext-only';
 q.root.setAttribute('role','textbox');
}</script>`);
(async()=>{
 const b=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 await require('./signal-contact-click.cjs')(b);
 await require('./signal-escape.cjs')(b);
 const previewPage=await b.newPage();
 try{
   const script=fs.readFileSync('src/Core/Core.UnreadCard.cs','utf8').split('const string DesktopPreviewScript = """')[1].split('""";')[0];
   const base='module-conversation-list__item--contact-or-conversation';
   function row(id,name,text,extra=''){
     return `<div class="${base}" data-id="${id}"><div class="${base}__content__header__name">${name}</div>
       <time datetime="2026-01-0${id}T12:00:00Z"></time><span class="${base}__unread-indicator">1</span>
       <div class="${base}__content__message__text">${text}</div>${extra}</div>`;
   }
   await previewPage.setContent('<!doctype html>'+row(1,'Pinned','old')+row(3,'李先生','今晚见')+
     row(2,'Earlier','earlier')+row(4,'Muted','secret','<div class="'+base+'__content__header__name__mute-icon"></div>'));
   const initial=await previewPage.content();
   assert.deepEqual(await previewPage.evaluate(script),{sender:'李先生',snippet:'今晚见'});
   assert.equal(await previewPage.content(),initial,'preview is read-only');
   await previewPage.setContent(row(5,'Private','draft','<span class="draft-prefix"></span>'));
   assert.deepEqual(await previewPage.evaluate(script),{sender:'Private',snippet:''});
 }finally{await previewPage.close();}
 // Signal's bundled Quill need not publish window.Quill. Its plain-text
 // API omits embeds, so the Delta and rendered image must agree as well.
 const quill=await b.newPage();
 try{
   await quill.setContent('<div class="ql-container"><div class="ql-editor" contenteditable="true"><p>Hello <img alt="😊"></p><p>there</p></div></div>');
   const reader=fs.readFileSync('src/Core/Core.DraftVerification.cs','utf8').match(/const string ReadSendEditor = """([\s\S]*?)""";/)[1];
   await quill.evaluate(()=>{
     const root=document.querySelector('.ql-editor');
     root.parentElement.__quill={root,getText:()=>'Hello \nthere\n',
       getContents:()=>({ops:[{insert:'Hello '},{insert:{emoji:window.emoji||'😊'}},{insert:'\nthere\n'}]})};
   });
   const read=()=>quill.evaluate('('+reader+')(document.querySelector(".ql-editor"))');
   assert.equal(await read(),'Hello 😊\nthere');
   await quill.evaluate(()=>{
     const container=document.querySelector('.ql-container');
     // A detached React path cannot override the directly bound instance.
     container.__reactFiber$quill={stateNode:container,alternate:{}};
   });
   assert.equal(await read(),'Hello 😊\nthere');
   await quill.evaluate(()=>{window.emoji='中文';});
   assert.equal(await read(),null);
   await quill.evaluate(()=>{delete document.querySelector('.ql-container').__quill;});
   assert.equal(await read(),'Hello 😊\nthere');
   await quill.evaluate(()=>document.querySelector('.ql-editor').insertAdjacentHTML('beforeend','<span hidden>中文</span>'));
   assert.equal(await read(),null);
   await quill.evaluate(()=>document.querySelector('.ql-editor').lastChild.remove());
   await quill.evaluate(()=>{
     const root=document.querySelector('.ql-editor');
     const q={root,getText:()=>'Hello 😊\nthere\n'};
     let owner=root.parentElement.__reactFiber$quill={stateNode:root.parentElement};
     for(let i=0;i<240;i++)owner=owner.return={child:owner};
     owner.memoizedState={memoizedState:{current:q}};
     owner.stateNode={current:owner};
     window.editorRef=q;
   });
   assert.equal(await read(),'Hello 😊\nthere');
   await quill.evaluate(()=>{window.editorRef.root=document.createElement('div');});
   assert.equal(await read(),'Hello 😊\nthere','unrelated Quill instance');
   await quill.evaluate(()=>{
     window.editorRef.root=document.querySelector('.ql-editor');
     window.editorRef.getText=()=>'原文';
     window.editorRef.getContents=()=>{throw Error('unavailable Delta');};
   });
   assert.equal(await read(),null,'broken Delta cannot mask stale plain text');
   await quill.evaluate(()=>{
     Object.defineProperty(window.editorRef,'getText',{get(){throw Error('unavailable getter');}});
     window.editorRef.getContents=()=>({ops:[{insert:'仍是原文'}]});
   });
   assert.equal(await read(),null,'broken plain text getter cannot mask stale Delta');
 }finally{await quill.close();}
 const manual=await b.newPage();
 await manual.setContent('<div id="ct-ui"><div id="bt-rail"></div></div><div data-id="A" class="module-conversation-list__item--contact-or-conversation--is-selected"></div><div class="CompositionArea"><div class="ql-editor" contenteditable="true">中文</div><button>Send</button></div>');
 await manual.addScriptTag({content:require('../../tools/frontend-source.cjs').staticSource('inject/signal-desktop-guard.js')});
 await manual.evaluate(()=>{
   window.__sdBoot=true;window.__sdManual=()=>true;window.__sdGate.beat();
   window.confirmed=0;window.accept=true;window.confirm=()=>{confirmed++;return accept;};
   window.seen=[];
   for(const type of ['keydown','keypress','keyup','pointerdown','mousedown','click'])
     window.addEventListener(type,e=>{if(__sdGate.approved(e)){seen.push(e.type);if(e.type==='keypress')e.preventDefault();}},true);
 });
 await manual.locator('.ql-editor').press('Enter');
 await manual.locator('button').click();
 assert.deepEqual(await manual.evaluate(()=>seen),[],'missing translator cannot issue a ticket');
 await manual.evaluate(()=>{accept=false;seen=[];});
 await manual.locator('button').click();
 assert.deepEqual(await manual.evaluate(()=>[confirmed,seen]),[0,[]]);
 await manual.evaluate(()=>{
   window.__sdManual=()=>false;
   window.leaks=[];
   for(const type of ['pointerup','mouseup','touchstart','touchend','beforeinput','keyup'])
     document.addEventListener(type,e=>{if(e.key!=='Shift')leaks.push(e.type);});
   const button=document.querySelector('button'),box=document.querySelector('.ql-editor');
   for(const type of ['pointerup','mouseup','touchstart','touchend'])
     button.dispatchEvent(new Event(type,{bubbles:true,cancelable:true}));
   box.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertParagraph',bubbles:true,cancelable:true}));
   box.addEventListener('bt-verify-translated-han',e=>e.preventDefault());
 });
 await manual.locator('.ql-editor').dispatchEvent('keyup',{key:'Enter'});
 assert.deepEqual(await manual.evaluate(()=>leaks),[]);
 await manual.locator('.ql-editor').press('Shift+Enter');
 assert.deepEqual(await manual.evaluate(()=>leaks),['beforeinput','keyup'],'Quill receives Shift+Enter');
 await manual.close();
 // Electron shares DOM nodes with the default world, but not Quill's bindings.
 const isolated=await b.newPage();
 try{
   isolated.setDefaultTimeout(6500);
   const session=await isolated.context().newCDPSession(isolated);
   let world;
   await attach(session,[],{editorContext:()=>world});
   const file=path.join(dir,'electron','background.html');
   fs.mkdirSync(path.dirname(file));
   fs.writeFileSync(file,fs.readFileSync(path.join(dir,'background.html'),'utf8').split('<script')[0]);
   await isolated.goto(require('node:url').pathToFileURL(file).href);
   const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
   const electron=(await session.send('Page.createIsolatedWorld',{frameId,worldName:'Electron Isolated Context'})).executionContextId;
   const evaluate=async expression=>{
     const result=await session.send('Runtime.evaluate',{contextId:electron,expression,returnByValue:true});
     assert.ok(!result.exceptionDetails,result.exceptionDetails?.exception?.description);
     return result.result.value;
   };
   await evaluate(fs.readFileSync(path.join(dir,'quill.js'),'utf8')+'\n;void 0');
   await evaluate(`window.delivered=[];
     const q=new Quill('.ql-container',{modules:{keyboard:{bindings:{Enter:{key:'Enter',handler(){
       delivered.push(q.getText().trim());q.root.dataset.sent=String(delivered.length);return false;
     }}}}}});
     q.scroll.isEnabled=()=>true;
     q.root.contentEditable='plaintext-only';
     q.root.setAttribute('role','textbox');`);
   await isolated.locator('#ct-ui').waitFor({state:'attached'});
   const patch=(await session.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'})).executionContextId;
   await session.send('Runtime.evaluate',{contextId:patch,expression:'__sdGate.beat()'});
   const input=isolated.locator('.ql-editor');
   await input.fill('');
   await input.pressSequentially('dasd1');
   assert.equal(await evaluate('q.getText().trim()'),'dasd1');
   await input.press('Enter');
   await isolated.locator('#ct-toast').filter({hasText:'未发送'}).waitFor();
   assert.match(await isolated.locator('#ct-toast').textContent(),/编辑器草稿或保护状态不一致/);
   assert.deepEqual(await evaluate('delivered'),[]);
   world=electron;
   // Simulate a busy renderer during the synchronous final Quill read.
   hooks.verifyDraft=async ({tag})=>{
     await evaluate("q.root.addEventListener('bt-recheck-"+tag+"-enter',()=>{const end=performance.now()+320;while(performance.now()<end){}},{once:true,capture:true})");
     return 'ok';
   };
   await input.press('Enter');
   await isolated.locator('.ql-editor[data-sent="1"]').waitFor({timeout:4000}).catch(async err=>{
     console.error(await isolated.locator('#ct-toast').textContent());throw err;
   });
   delete hooks.verifyDraft;
   assert.deepEqual(await evaluate('delivered'),['dasd1']);
   // A restored Quill model can have content before any trusted input.
   await evaluate("q.setText('Restored text','silent');q.setSelection(13,0,'silent');void 0");
   const reviews=[];
   isolated.on('dialog',async d=>{reviews.push(d.message());await d.dismiss();});
   await input.dispatchEvent('keydown',{key:'Enter',code:'Enter'});
   assert.deepEqual(await evaluate('delivered'),['dasd1']);
   await input.press('Enter');
   await isolated.locator('.ql-editor[data-sent="2"]').waitFor();
   assert.deepEqual(await evaluate('delivered'),['dasd1','Restored text']);
   await isolated.locator('#ct-toast').evaluate(n=>n.hidden=true);
   await evaluate("q.getText=()=> '中文残留\\n';void 0");
   await input.press('Enter');
   await isolated.locator('#ct-toast').filter({hasText:'编辑器草稿或保护状态不一致'}).waitFor();
   assert.deepEqual(reviews,[]);
   assert.deepEqual(await evaluate('delivered'),['dasd1','Restored text']);
   await evaluate(`q.setText('','silent');q.setSelection(0,0,'silent');
     q.root.closest('.CompositionArea').insertAdjacentHTML('afterbegin',
       '<div class="CompositionArea__attachment-list"><div class="module-attachments__rail"><div class="module-attachments--editable"><div class="module-staged-attachment"><img width="80" height="80" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></div></div></div></div>');void 0`);
   await isolated.locator('.module-staged-attachment img').evaluate(img=>img.decode());
   await input.press('Enter');
   await isolated.waitForTimeout(400);
   assert.equal(await evaluate('delivered.length'),2,'nonempty underlying Quill draft cannot accompany a picture');
   await evaluate("delete q.getText;void 0");
   const staged=isolated.locator('.module-staged-attachment');
   await staged.evaluate(n=>n.dataset.mediaId='first');
   await isolated.locator('#ct-toast').evaluate(n=>n.textContent='');
   await session.send('Runtime.evaluate',{contextId:patch,expression:'__sdGate.beat()'});
   const stages=[];
   hooks.verifyDraft=async d=>{
     stages.push(d.stage);
     if(d.stage==='media')await staged.evaluate(n=>n.dataset.mediaId='second');
     return 'ok';
   };
   try{
     await input.press('Enter');
     await isolated.waitForFunction(()=>document.querySelector('.ql-editor').dataset.sent==='3' ||
       document.querySelector('#ct-toast')?.textContent.includes('无法确认附件说明为空'));
     assert.deepEqual(stages,['media']);
     assert.equal(await evaluate('delivered.length'),2,'Signal cannot send a different staged media ID with the same thumbnail');
   }finally{delete hooks.verifyDraft;}
   await input.press('Enter');
   await isolated.locator('.ql-editor[data-sent="3"]').waitFor();
   assert.deepEqual(await evaluate('delivered'),['dasd1','Restored text','']);
 }finally{await isolated.close();}
 const priorDrafts=drafts, priorRequests=requests;
 const wide=await b.newPage();
 try{
   const session=await wide.context().newCDPSession(wide);
   await attach(session,[]);
   await wide.goto(require('node:url').pathToFileURL(path.join(dir,'background.html')).href);
   await wide.locator('#ct-ui').waitFor({state:'attached'});
   const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
   const contextId=(await session.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'})).executionContextId;
   assert.equal((await session.send('Runtime.evaluate',{contextId,expression:'__sdGate.beat()'})).result.value,true);
   await wide.locator('.ql-editor').evaluate(n=>Object.assign(n.style,{width:'460px',minHeight:'38px'}));
   const panel=await require('../fixtures/safe-panel.cjs')(wide,session);
   if(process.argv.includes('--platform-soak')){
     await wide.evaluate(()=>{window.soakEvents=[];});
     await require('../fixtures/platform-soak.cjs')(wide,session,panel,'Signal-Desktop',
       ()=>({count:sent,last:window.bodySent,draft:document.querySelector('.ql-editor').innerText.trim()}),
       ()=>Quill.find(document.querySelector('.ql-container')).setText(''),
       async()=>assert.equal((await session.send('Runtime.evaluate',{contextId,expression:'__sdGate.beat()'})).result.value,true));
     return;
   }
   // A file-only dialog may have neither a thumbnail nor a caption field.
   // A chooser with no selection is still an ordinary control.
   await wide.evaluate(()=>{
     const box=document.createElement('div');
     box.role='dialog';box.id='files';
     box.innerHTML='<input type="file"><button type="button">Send file</button>';
     document.body.append(box);
     window.fileReceipts=[];
     box.querySelector('button').onclick=()=>fileReceipts.push(box.querySelector('input').files[0]?.name||'empty');
   });
   const choose=async name=>wide.locator('#files input').setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(name)});
   const submitFile=wide.locator('#files button');
   const checks=[];
   hooks.verifyDraft=async d=>{
     checks.push([d.stage,d.text]);
     if(checks.length===1)await choose('second.txt');
     return 'ok';
   };
   try{
     await submitFile.click();
     assert.deepEqual(await wide.evaluate(()=>fileReceipts),['empty']);
     assert.deepEqual(checks,[]);
     await choose('first.txt');
     await submitFile.evaluate(b=>{b.type='submit';b.textContent='Import'});
     await submitFile.click();
     assert.deepEqual(await wide.evaluate(()=>fileReceipts.splice(1)),['first.txt']);
     assert.deepEqual(checks,[]);
     await submitFile.evaluate(b=>{b.type='button';b.textContent='Send file'});
     await submitFile.click();
     await wide.waitForFunction(()=>fileReceipts.length>1 || document.querySelector('#ct-toast')?.textContent.includes('无法确认附件说明为空'));
     assert.deepEqual(await wide.evaluate(()=>fileReceipts),['empty']);
     assert.deepEqual(checks,[['media','']]);
     await submitFile.click();
     await wide.waitForFunction(()=>fileReceipts.length>1);
     assert.deepEqual(await wide.evaluate(()=>fileReceipts),['empty','second.txt']);
     assert.deepEqual(checks,[['media',''],['media','']]);
     console.log('PASS Signal file-only dialog rechecks selection and permits an explicit retry');
   }finally{
     delete hooks.verifyDraft;
     await wide.locator('#files').evaluate(n=>n.remove());
   }
   await panel.fill('field','新消息');
   await session.send('Runtime.evaluate',{contextId,expression:'__sdBoot=false'});
   await wide.keyboard.insertText('连接断开');
   await panel.until(s=>!s.field.visible && s.field.value==='新消息');
   await session.send('Runtime.evaluate',{contextId,expression:'__sdBoot=true;__sdGate.beat()'});
   await panel.until(s=>s.field.visible && s.field.value==='新消息');
   await panel.click('field');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   assert.equal((await wide.locator('.ql-editor').innerText()).trim(),'');
   await wide.locator('.ql-editor').evaluate(mountNativeEmoji,true);
   // Signal's React Aria and Radix popovers place the dialog role on
   // different elements. Both hide the application while the picker is open.
   async function openPicker(gifs,radix,caption=false){
     await wide.evaluate(({gifs,radix,caption})=>{
       const popup=document.createElement('div');
       popup.className='FunPopover';
       popup.innerHTML=`<div class="FunPopover__Dialog"><div class="FunPanel">
         <div class="FunPanel__Header"><input type="text" placeholder="搜索 GIF"></div>
         <div class="FunPanel__Body">
           <div class="FunWaterfall__Container"><div class="FunWaterfall__Item" data-key="demo">
             <button type="button" class="FunItem__Button" aria-label="Good night"><video class="FunGif" width="80" height="56"></video></button>
           </div></div>
           <div role="gridcell"><button class="FunItem__Button" type="button" aria-label="飞吻">
             <img class="FunStaticEmoji" role="presentation" data-emoji="😘" width="26" height="26">
           </button></div>
           <button type="button" class="FunItem__Button" aria-label="Send GIF" id="other"><video width="64" height="48"></video></button>
         </div></div></div>`;
       const container=document.querySelector(caption?'#gif':'.CompositionArea');
       const trigger=container.querySelector('button[aria-label=Emoji]');
       trigger.id='picker-trigger';
       if(radix){
         popup.role='dialog';popup.dataset.state='open';
         popup.setAttribute('aria-labelledby',trigger.id);
         popup.querySelector('[role=gridcell] button').insertAdjacentHTML('beforeend','<span class="FunStaticEmoji FunStaticEmoji__Text" data-emoji="😘">😘</span>');
       }else{
         popup.dataset.funOverlay='';
         popup.firstChild.role='dialog';
       }
       if(!caption)popup.firstChild.insertAdjacentHTML('afterbegin','<div role="tablist" class="FunTabs__TabList"><button role="tab">表情符号</button><button role="tab">贴纸</button><button role="tab">GIF</button></div>');
       const q=Quill.find(container.querySelector('.ql-container'));
       window.pickerEvents=[];
       const gif=popup.querySelector('.FunGif').parentElement;
       for(const type of ['pointerdown','pointerup','click'])gif.addEventListener(type,()=>pickerEvents.push(type));
       popup.querySelector('#other').onclick=()=>pickerEvents.push('other');
       popup.querySelector('[role=gridcell] button').onclick=()=>{
         pickerEvents.push('native-emoji');
         q.insertEmbed(q.getLength()-1,'emoji',{value:'😘'},'user');
       };
       if(gifs)popup.querySelector('[role=gridcell]').remove();
       else{
         popup.querySelector('.FunWaterfall__Container').remove();
         popup.querySelector('#other').remove();
         popup.querySelector('input').placeholder='搜索表情符号';
       }
       document.body.append(popup);
       popup.querySelector('input').focus();
       for(const n of document.querySelectorAll('.CompositionArea,#ct-ui,#gif'))n.ariaHidden='true';
     },{gifs,radix,caption});
     if(gifs)await wide.locator('.FunPanel input').fill('晚安');
     await wide.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   }
   async function closePicker(){
     await wide.evaluate(()=>{
       document.querySelector('.FunPopover').remove();
       document.querySelector('#picker-trigger').removeAttribute('id');
       for(const n of document.querySelectorAll('.CompositionArea,#ct-ui,#gif'))n.removeAttribute('aria-hidden');
       (document.querySelector('#gif .ql-editor') || document.querySelector('.ql-editor')).focus();
     });
     await panel.until(s=>s.field.visible);
   }
   for(const radix of [true,false]){
     await openPicker(true,radix);
     await wide.locator('.FunGif').click();
     await wide.locator('#other').click();
     assert.deepEqual(await wide.evaluate(()=>pickerEvents),['pointerdown','pointerup','click'],'GIF result opens a preview, other media controls stay guarded');
     await closePicker();
     await panel.fill('field','Hi X!');
     await wide.keyboard.press('ArrowLeft');
     await wide.keyboard.press('Shift+ArrowLeft');
     await openPicker(false,radix);
     await wide.locator('.FunPanel img.FunStaticEmoji').click({clickCount:2});
     assert.deepEqual(await wide.evaluate(()=>pickerEvents),[],'emoji must never enter Quill');
     assert.equal(await wide.locator('.ql-editor [data-emoji]').count(),0);
     assert.equal((await panel.snapshot()).field.value,'Hi 😘😘!');
     assert(await wide.locator('.FunPanel').evaluate(n=>n.contains(document.activeElement)));
     await wide.locator('.FunPanel [role=gridcell] button').press('Enter');
     assert.deepEqual(await wide.evaluate(()=>pickerEvents),[]);
     await closePicker();
     await panel.until(s=>s.field.value==='Hi 😘😘😘!');
     assert.equal(await wide.evaluate(()=>sent),0);
   }
   await panel.fill('field','Hello X😊');
   await wide.keyboard.press('ArrowLeft');
   await wide.keyboard.press('Shift+ArrowLeft');
   await wide.locator('[aria-label=Emoji]').click();
   await wide.locator('#pickFace').click();
   await panel.until(s=>s.field.focused && s.field.value==='Hello 😃😊');
   assert.equal(await wide.evaluate(()=>sent),0);
   await wide.keyboard.press('Enter');
   await panel.until(s=>!s.field.busy && !s.field.value);
   assert.equal(await wide.evaluate(()=>sent),1);
   assert.equal(await wide.evaluate(()=>bodySent),'Hello 😃😊');
   assert.equal((await wide.locator('.ql-editor').innerText()).trim(),'Hello 😃😊');
   assert.equal(drafts,priorDrafts+1);
   await panel.fill('field','Pending reply');
   const selectedRow=wide.locator('[data-id="demo-A"]');
   await selectedRow.evaluate(n=>n.dataset.id='demo-B');
   await panel.until(s=>s.field.value==='');
   await panel.fill('field','私密草稿 B');
   await wide.locator('[data-id="demo-B"]').evaluate(n=>n.dataset.id='demo-A');
   await panel.until(s=>s.field.value==='Pending reply');
   await wide.evaluate(()=>{
     const q=Quill.find(document.querySelector('.ql-container'));
     q.setText('Original edit','silent');
     const check=document.createElement('button');
     check.className='CompositionArea__button-edit';
     check.innerHTML='<svg width="20" height="20"><path d="M1 10L8 15L19 2"/></svg>';
     check.onclick=()=>{window.saved=q.getText().trim();q.setText('','silent');check.remove()};
     document.querySelector('.CompositionArea').append(check);
   });
   await panel.until(s=>s.field.placeholder==='编辑消息' && s.field.value==='Original edit');
   await panel.fill('field','修改消息');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   assert.equal((await wide.locator('.ql-editor').innerText()).trim(),'Original edit');
   await panel.fill('field','Corrected 😊');
   await wide.locator('.CompositionArea__button-edit').evaluate(n=>{
     const copy=n.cloneNode(true);copy.onclick=n.onclick;n.after(copy);
   });
   await wide.keyboard.press('Enter');
   await panel.until(s=>!s.field.busy && s.status.visible);
   assert.deepEqual(await wide.evaluate(()=>[!!window.saved,sent]),[false,1]);
   await wide.locator('.CompositionArea__button-edit').last().evaluate(n=>n.remove());
   await wide.locator('.CompositionArea__button-edit svg').click();
   await panel.until(s=>s.field.value==='Pending reply' && !s.field.busy);
   assert.deepEqual(await wide.evaluate(()=>[saved,sent]),['Corrected 😊',1]);
   await session.send('Runtime.evaluate',{contextId,expression:'__sdGate.beat()'});
   await panel.fill('field','附图文字');
   await wide.evaluate(()=>{
     const area=document.querySelector('.CompositionArea');
     area.insertAdjacentHTML('afterbegin','<div class="CompositionArea__attachment-list"><div class="module-attachments__rail"><div class="module-attachments--editable"><div class="module-staged-attachment"><img width="80" height="80" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="><button aria-label="Remove">×</button></div></div><button aria-label="Add file">+</button></div></div>');
   });
   await wide.locator('.module-staged-attachment img').evaluate(img=>img.decode());
   await panel.until(s=>s.field.visible && s.field.value==='附图文字');
   await panel.click('field');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   await wide.locator('.module-staged-attachment img').evaluate(img=>img.replaceWith(img.cloneNode()));
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='附图文字');
   assert.equal(await wide.evaluate(()=>sent),1);
   const staged=wide.locator('.module-staged-attachment');
   await staged.evaluate(n=>n.dataset.mediaId='first');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   await staged.evaluate(n=>n.dataset.mediaId='second');
   await wide.keyboard.press('Enter');
   await panel.until(s=>!s.field.busy && s.field.value!=='Hello');
   assert.equal(await wide.evaluate(()=>sent),1,'Signal cannot confirm a translated caption for a different media ID');
   await panel.until(s=>s.field.value==='附图文字');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   await wide.keyboard.press('Enter');
   await wide.waitForFunction(()=>sent===2,{},{timeout:5000});
   assert.equal(await wide.evaluate(()=>bodySent),'Hello');
   await panel.until(s=>!s.field.busy);
   await wide.evaluate(()=>{
     Quill.find(document.querySelector('.ql-container')).setText('','silent');
   });
   await panel.click('field');
   await wide.keyboard.press('Enter');
   await wide.waitForFunction(()=>sent===3,undefined,{timeout:5000});
   assert.equal(await wide.evaluate(()=>bodySent),'');
   await wide.evaluate(()=>{
     document.querySelector('.CompositionArea__attachment-list').remove();
     return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   });
   await panel.fill('field','聊天里没发的下一条');
   await wide.evaluate(()=>{
     const dialog=document.createElement('div');
     dialog.role='dialog';dialog.ariaModal='true';dialog.id='gif';
     dialog.innerHTML='<h2>添加消息</h2><video width="240" height="90"></video><div class="CompositionTextArea"><div class="CompositionTextArea__input" data-testid="CompositionInput"><div class="ql-container"></div></div><div class="CompositionTextArea__emoji"><button aria-label="Emoji">☺</button></div></div><footer><button>取消</button><button id="gif-send">发送</button></footer>';
     document.body.append(dialog);
     const q=new Quill(dialog.querySelector('.ql-container'));
     q.scroll.isEnabled=()=>['true','plaintext-only'].includes(q.root.contentEditable);
     q.root.contentEditable='plaintext-only';
     q.root.setAttribute('role','textbox');
     Object.assign(q.root.style,{width:'290px',minHeight:'26px'});
     q.setText('Old caption','silent');
     window.gifSent=[];
     document.querySelector('#gif-send').onclick=()=>{gifSent.push(q.getText().trim());dialog.remove()};
     q.focus();
   });
   await panel.until(s=>s.field.visible && s.field.placeholder==='添加配文' && !s.field.value);
   await openPicker(false,true,true);
   await wide.locator('.FunPanel .FunStaticEmoji__Text').click();
   assert.deepEqual(await wide.evaluate(()=>pickerEvents),[]);
   await closePicker();
   await panel.until(s=>s.field.placeholder==='添加配文' && s.field.value==='😘');
   assert.equal((await wide.locator('#gif .ql-editor').innerText()).trim(),'Old caption');
   await panel.fill('field','爱你');
   await wide.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='Hello');
   assert.equal((await wide.locator('#gif .ql-editor').innerText()).trim(),'Old caption');
   await wide.locator('#gif-send').click();
   await panel.until(s=>s.field.value==='聊天里没发的下一条');
   assert.deepEqual(await wide.evaluate(()=>[gifSent,sent]),[['Hello'],3]);
 }finally{drafts=priorDrafts;requests=priorRequests;await wide.close();}
 const page=await b.newPage();page.setDefaultTimeout(6500);
 page.on('pageerror',e=>console.log('page error',e.message));
 const log=[],s=await page.context().newCDPSession(page);
 await attach(s,log,{loseHello:true});
 await page.goto(require('node:url').pathToFileURL(path.join(dir,'background.html')).href);
 const frameId=(await s.send('Page.getFrameTree')).frameTree.frame.id;
 let contextId=(await s.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'})).executionContextId;
 const run=async expression=>(await s.send('Runtime.evaluate',{contextId,expression,returnByValue:true})).result.value;
 await page.locator('#ct-ui').waitFor({state:'attached'}).catch(async e=>{console.log(log.slice(0,12),await run('globalThis.__btLoaded'));throw e;});
 const editor=page.locator('.ql-editor'),send=page.locator('button[aria-label=Send]');
 assert.equal(await send.count(),0);
 await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),0);
 for(const edit of [false,true]){
   assert(await run('__sdGate.beat()'));
   await editor.fill('你好');
   await page.waitForTimeout(300);
   await editor.press('Enter');
   await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
   await page.waitForTimeout(350);
   assert.equal(await page.evaluate(()=>sent),Number(edit));
   if(edit){await editor.press('End');await editor.press('!');}
   await editor.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:13});
   await editor.press('Enter');
   await page.waitForFunction(n=>sent===n,1+Number(edit));
   assert.equal(await page.evaluate(()=>bodySent),edit?'Hello!':'Hello');
   await editor.evaluate(el=>el.dispatchEvent(window.lastEnter));
   assert.equal(await page.evaluate(()=>sent),1+Number(edit));
 }
 assert.equal(drafts,2);
 // Quill re-emits input on resume after the active translation was invalidated.
 translation='Assad';
 await editor.fill('阿萨德');
 await editor.press('Enter');
 await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
 await run(`(()=>{
   Object.defineProperty(document,'hidden',{value:true,configurable:true});
   document.dispatchEvent(new Event('visibilitychange'));
   delete document.hidden;
   document.dispatchEvent(new Event('visibilitychange'));
 })()`);
 await editor.dispatchEvent('input');
 const resumeReads=log.filter(op=>op==='verifyDraft').length;
 await editor.press('Enter');
 await page.waitForFunction(()=>sent===3);
 assert.equal(await page.evaluate(()=>bodySent),'Assad');
 assert.ok(log.filter(op=>op==='verifyDraft').length>resumeReads);
 translation='Hello';
 // Expiration only reminds the user. Exercise both manual Enter routes.
 hooks.sdTyping=hooks.replyDue=hooks.replyRead=async()=>({ok:true});
 await page.locator('#bt-rail [data-bt-action="replyClock"]').click();
 const reminder=page.locator('#bt-reply-clock');
 await reminder.locator('select').selectOption('custom');
 await reminder.locator('input').fill('5');
 await reminder.getByText('开始',{exact:true}).click();
 await editor.fill('');
 await editor.pressSequentially('ff');
 await reminder.waitFor({state:'hidden',timeout:8000});
 assert.equal(await page.evaluate(()=>sent),3);
 await run('__sdGate.beat()');
 await editor.press('Enter');
 await page.waitForFunction(()=>sent===4);
 assert.equal(await page.evaluate(()=>bodySent),'ff');
 const timerPulses=[];
 hooks.sdTyping=async d=>{timerPulses.push(d);return {ok:true};};
 const timerButton=page.locator('#bt-rail [data-bt-action="replyClock"]');
 await timerButton.click();
 await reminder.locator('select').selectOption('60');
 await reminder.getByText('开始',{exact:true}).click();
 await editor.fill('你好');
 await editor.press('Enter');
 await page.waitForFunction(()=>document.querySelector('.ql-editor').textContent.trim()==='Hello');
 await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
 assert.equal(await page.evaluate(()=>sent),4);
 // Read synchronously so the next clock tick cannot repair a lost pressed state.
 assert.deepEqual(await timerButton.evaluate(button=>{
   document.dispatchEvent(new CustomEvent('bt-crm-state',{detail:''}));
   return [button.ariaPressed,document.querySelector('#bt-reply-clock').hidden];
 }),['true',false],'closing customer details preserves the active timer during confirmation');
 assert.equal(await timerButton.getAttribute('aria-pressed'),'true');
 await editor.press('Enter');
 await page.waitForFunction(()=>sent===5);
 assert.equal(await page.evaluate(()=>bodySent),'Hello');
 assert.equal(await timerButton.getAttribute('aria-pressed'),'false');
 assert.equal(await reminder.isVisible(),false);
 assert.ok(timerPulses.some(p=>p.on));
 assert.deepEqual(timerPulses.filter(p=>!p.on),[{thread:'signal:demo-A',on:false}]);
 hooks.sdTyping=async()=>({ok:true});
 console.log('PASS Signal Enter closes only the approved reply timer');
 await page.evaluate(()=>window.sent=3);
 // A silent Quill commit after translation and a hidden/restored window
 // both leave an older trusted input record behind.
 for(const reason of ['rev','epoch']){
   const before=await page.evaluate(()=>sent);
   const body=reason==='rev'?'Hello!':'Fresh draft';
   if(reason==='rev'){
     await editor.fill('你好');
     await editor.press('Enter');
     await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
     await editor.evaluate(el=>{
       const q=Quill.find(el.parentElement);
       q.insertText(q.getLength()-1,'!','silent');
     });
   }else{
     await editor.fill(body);
     await run(`(()=>{
       Object.defineProperty(document,'hidden',{value:true,configurable:true});
       document.dispatchEvent(new Event('visibilitychange'));
       delete document.hidden;
       document.dispatchEvent(new Event('visibilitychange'));
     })()`);
   }
   const checks=log.filter(op=>op==='verifyDraft').length;
   await editor.press('Enter');
   await page.waitForFunction(n=>sent===n+1,before);
   assert.equal(await page.evaluate(()=>bodySent),body);
   assert.ok(log.filter(op=>op==='verifyDraft').length>checks);
 }
 // Signal inserts image embeds from its own picker. Quill.getText omits
 // them and there may be no native beforeinput or input event.
 function mountNativeEmoji(el,modern=false){
   const q=Quill.find(el.parentElement);
   class Emoji extends (modern ? Quill.import('parchment').EmbedBlot : Quill.import('formats/image')){
     // Newer Signal builds use a text-bearing Parchment span. Older builds
     // expose an image embed whose alt text is omitted by Quill.getText().
     static formats(){return {};}
     static blotName='emoji';
     static tagName=modern?'SPAN':'IMG';
     static className=modern?'FunStaticEmoji':'emoji';
     static create(data){
       if(modern){
         const node=super.create();
         node.role='img';node.contentEditable='false';node.dataset.emoji=data.value;
         node.classList.add('FunStaticEmoji--Blot');node.innerText=data.value;return node;
       }
       const node=document.createElement('img');
       node.alt=data.value;node.contentEditable='false';return node;
     }
     static value(node){return {value:node.dataset.emoji || node.alt};}
   }
   Quill.register(Emoji);
   document.querySelector('[aria-label=Emoji]').onclick=()=>{
     const panel=document.createElement('div');
     panel.className='FunPopover';
     panel.innerHTML=modern?'<div role="dialog" class="FunPopover__Dialog"><button class="FunItem__Button" id="pickFace"><span role="img" data-emoji="😃" class="FunStaticEmoji">😃</span></button></div>':'<button id="pickFace">😃</button>';
     document.body.append(panel);
     if(window.pickMode==='restore')el.hidden=true;
     panel.querySelector('button').focus();
     panel.onclick=()=>{
       panel.remove();el.hidden=false;
       if(window.pickMode==='delta'||window.pickMode==='space'){
         const Delta=Quill.import('delta');
         const change=new Delta().retain(q.getLength()-1).delete(0);
         if(window.pickMode==='space')change.insert(' ');
         q.updateContents(change.insert({emoji:{value:'😃'}}),'user');
       }else q.insertEmbed(q.getLength()-1,'emoji',{value:'😃'},'user');
       q.setSelection(q.getLength()-1,0,'silent');
       if(window.pickMode==='input')el.dispatchEvent(new InputEvent('input',{bubbles:true}));
     };
   };
 }
 await editor.evaluate(mountNativeEmoji);
 // 真实宿主在连接期间持续发心跳。各独立输入场景要从已连接状态开始，
 // 避免慢机器上前一组运行时间耗尽 12 秒租期，导致测试只走断线保护。
 for(const mode of ['restore','silent','input','only','delta','space']){
   assert(await run('__sdGate.beat()'));
   const before=await page.evaluate(mode=>{window.pickMode=mode;return sent;},mode);
   const prefix=mode==='only'?'':'Hello';
   if(mode==='delta'||mode==='space'){await editor.fill('');await editor.pressSequentially(prefix);}else await editor.fill(prefix);
   await page.locator('[aria-label=Emoji]').click();
   await page.locator('#pickFace').click();
   assert.equal(await editor.locator('img[alt="😃"]').count(),1);
   assert.equal(await page.evaluate(()=>sent),before);
   const checks=log.filter(op=>op==='verifyDraft').length;
   await editor.press('Enter');
   await page.waitForFunction(n=>sent===n+1,before).catch(async err=>{
     console.error(mode,await page.locator('#ct-toast').allTextContents());throw err;
   });
   assert.equal(await page.evaluate(()=>bodySent),prefix+(mode==='space'?' ':'')+'😃');
   assert.ok(log.filter(op=>op==='verifyDraft').length>checks);
 }
 translation='What?';
 // Quill may add a terminal empty paragraph after the host has verified the write.
 // Some renderers dispatch an input for the change, others only mutate the DOM.
 for(const kind of ['input','silent','quote']){
   assert(await run('__sdGate.beat()'));
   await editor.fill('什么？');
   await editor.press('Enter');
   await page.waitForFunction(()=>document.querySelector('.ql-editor').innerText.trim()==='What?');
   const sends=await page.evaluate(()=>sent);
   await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
   const checks=log.filter(op=>op==='verifyDraft').length;
   await editor.evaluate((el,kind)=>{
     const q=Quill.find(el.parentElement);
     q.insertText(q.getLength()-1,'\n','silent');
     if(kind==='quote')el.closest('.CompositionArea').insertAdjacentHTML('afterbegin','<div class="module-quote">另一条消息</div>');
     if(kind==='input')el.dispatchEvent(new InputEvent('input',{bubbles:true}));
   },kind);
   assert.equal(await editor.locator('p').count(),2);
   if(kind==='quote'){
     // 只回推这一次模拟宿主心跳的时间。断线时先拦截，恢复连接后仍须拒绝已变更的引用。
     assert(await run(`(()=>{
       const stale=performance.now()-12001;
       Object.defineProperty(performance,'now',{value:()=>stale,configurable:true});
       try{return __sdGate.beat(true);}finally{delete performance.now;}
     })()`));
     await editor.press('Enter');
     await page.locator('#ct-toast').filter({hasText:'发送保护尚未就绪或与指挥舱断开'}).waitFor();
     assert.equal(await page.evaluate(()=>sent),sends);
     assert(await run('__sdGate.beat()'));
   }
   await editor.press('Enter');
   if(kind==='quote'){
     await page.locator('#ct-toast').filter({hasText:'草稿、引用或会话已改变'}).waitFor();
     assert.equal(await page.evaluate(()=>sent),sends);
   }else{
     await page.waitForFunction(n=>sent===n+1,sends).catch(async err=>{
       console.error(kind,await page.locator('#ct-toast').allTextContents());throw err;
     });
     assert.equal(await page.evaluate(()=>bodySent),'What?');
     assert.ok(log.filter(op=>op==='verifyDraft').length>checks);
   }
 }
 translation='Hello';
 drafts=0;
 // The button-enabled variant also exercises stale and opaque editor models.
 await page.goto('about:blank');
 await page.goto(require('node:url').pathToFileURL(path.join(dir,'background.html')).href+'?buttons');
 contextId=(await s.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'})).executionContextId;
 await page.locator('#ct-ui').waitFor({state:'attached'});
 await send.click();await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),0);
 assert(await run('__sdGate.beat()'));
 await send.click();assert.equal(await page.evaluate(()=>sent),0);
 await page.evaluate(()=>{
   const root=document.querySelector('.CompositionArea');
   root.insertAdjacentHTML('beforeend','<span id="emojiLabel" hidden>添加表情符号、表情贴图或 GIF</span><button id="emoji" aria-labelledby="emojiLabel"><svg width="16" height="16"></svg></button>');
   document.querySelector('#emoji').onclick=()=>document.body.insertAdjacentHTML('beforeend','<div id="aux" role="dialog"><input placeholder="搜索 GIF"><button id="gif">GIF</button></div>');
 });
 for(const text of ['hello','你好']){
   await editor.fill(text);
   await page.locator('#emoji svg').click();
   assert.equal(await page.locator('#aux').count(),1);
   assert.equal(await editor.textContent(),text);
   if(text==='hello')await page.locator('#aux').evaluate(n=>n.remove());
 }
 // 输入框有中文时，Signal 自己的表情面板（FunPopover）里点表情要能插进去（以前被发送前检查拦掉）
 await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div class="FunPopover" data-fun-overlay><div class="FunPopover__Dialog" role="dialog"><button class="FunItem__Button" id="smile">😃</button></div></div>');
   document.querySelector('#smile').onclick=()=>document.querySelector('.ql-editor').append('😃');});
 await page.locator('#smile').click();
 assert.equal(await editor.textContent(),'你好😃');
 await page.locator('.FunPopover').evaluate(n=>n.remove());
 await editor.fill('你好');
 await page.locator('#aux input').pressSequentially('funny cat');
 assert.equal(await page.locator('#aux input').inputValue(),'funny cat');
 await page.evaluate(()=>{document.querySelector('#aux').innerHTML='<h2>编辑昵称</h2><input type="text"><button id="rename">保存</button>';
   document.querySelector('#rename').onclick=()=>document.querySelector('#aux').remove()});
 await page.locator('#aux input').fill('联系人');
 await page.locator('#rename').click();
 assert.equal(await page.locator('#aux').count(),0);
 await send.click();assert.equal(await page.evaluate(()=>sent),0);
 await page.evaluate(()=>document.querySelector('#emoji').remove());
 await page.evaluate(()=>{
   const area=document.querySelector('.CompositionArea');
   area.insertAdjacentHTML('beforeend','<canvas class="AttachmentPreview"></canvas>');
   area.insertAdjacentHTML('beforebegin','<div class="module-ConversationHeader" data-id="demo-A"><div class="module-ConversationHeader__header__info__title">Alice</div></div>');
   window.selected=document.querySelector('[data-id="demo-A"].module-conversation-list__item--contact-or-conversation--is-selected');
   selected.remove();
 });
 assert.equal(await run('__sdGate.thread()'),'signal:demo-A');
 await send.click();assert.equal(await page.evaluate(()=>sent),0);
 await editor.fill('');
 const failures=[];
 hooks.readFailure=reason=>failures.push(reason);
 await page.evaluate(()=>{window.staleDraft='繁體𠀀';});
 await send.click();
 await page.locator('#ct-toast').filter({hasText:'附件说明'}).waitFor();
 assert.equal(await page.evaluate(()=>sent),0);
 assert.deepEqual(failures,['mismatch']);
 await page.evaluate(()=>{
   delete window.staleDraft;
   const q=document.querySelector('.ql-container');
   window.model=q.__quill;delete q.__quill;
 });
 await send.click();
 for(let i=0;failures.length<2&&i<100;i++)await page.waitForTimeout(10);
 assert.deepEqual(failures,['mismatch','unavailable']);
 assert.equal(await page.evaluate(()=>sent),0);
 delete hooks.readFailure;
 await page.evaluate(()=>{
   document.querySelector('.ql-container').__quill=window.model;
   window.finalClicks=0;
   document.addEventListener('bt-final-click',()=>finalClicks++);
 });
 hooks.verifyDraft=async d=>{
   assert.equal(d.stage,'media');
   await page.evaluate(()=>{window.staleDraft='迟到的中文';});
   return 'ok';
 };
 await send.click();
 await page.waitForFunction(()=>window.staleDraft);
 await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>sent),0,'model changed after CDP read');
 delete hooks.verifyDraft;
 await page.evaluate(()=>{delete window.staleDraft;});
 await send.click();
 await page.waitForFunction(()=>sent===1);
 assert.equal(await page.evaluate(()=>finalClicks),1);
 // The container expando may still point at an old instance for the same root.
 const conflicts=[];
 hooks.readFailure=reason=>conflicts.push(reason);
 await page.evaluate(()=>{
   const c=document.querySelector('.ql-container');
   const current={root:c.__quill.root,getText:()=>'底层中文\n'};
   window.Quill={find:n=>n===c?current:null};
 });
 for(const text of ['','Hello']){
   await editor.fill(text);
   await send.click();
   for(let i=0;conflicts.length<(text?2:1)&&i<100;i++)await page.waitForTimeout(10);
   assert.equal(await page.evaluate(()=>sent),1,'conflicting Quill binding '+text);
 }
 assert.deepEqual(conflicts,['mismatch','mismatch']);
 delete hooks.readFailure;
 await page.evaluate(()=>{delete window.Quill;});
 for(const text of ['', 'Hello']){
   await editor.fill(text);
   await page.evaluate(()=>{
     document.addEventListener('bt-final-click',()=>window.staleDraft='后到中文',{once:true});
   });
   await send.click();
   await page.waitForFunction(()=>window.staleDraft);
   assert.equal(await page.evaluate(()=>sent),1,'Quill changed in final click '+text);
   await page.evaluate(()=>{delete window.staleDraft;});
 }
 await page.evaluate(()=>{
   delete document.querySelector('.ql-container').__quill;
   window.staleDraft='不可见的原文';
 });
 const unreadable=[];
 hooks.readFailure=reason=>unreadable.push(reason);
 await editor.fill('Opaque draft');
 await send.click();
 for(let i=0;!unreadable.length&&i<100;i++)await page.waitForTimeout(10);
 delete hooks.readFailure;
 assert.deepEqual(unreadable,['unavailable']);
 assert.equal(await page.evaluate(()=>sent),1,'DOM alone cannot authorize a Signal send');
 await page.evaluate(()=>{
   delete window.staleDraft;
   document.querySelector('.ql-container').__quill=window.model;
   const b=document.querySelector('button[aria-label=Send]');
   b.ariaLabel=b.textContent='Send photo';
 });
 await editor.fill('Hello');
 await page.locator('button[aria-label="Send photo"]').click();
 await page.waitForFunction(()=>sent===2);
 await page.evaluate(()=>{
   const b=document.querySelector('button[aria-label="Send photo"]');
   b.ariaLabel=b.textContent='Send';
   sent=1;
   document.body.insertAdjacentHTML('beforeend','<div role="dialog" class="AttachmentPreview"><textarea style="width:110px">配文中文</textarea><canvas></canvas><button id="addPic" aria-label="Send">发送</button></div>');
   document.querySelector('#addPic').onclick=()=>sent++;
 });
 await page.locator('#addPic').click();
 await page.locator('[role=dialog] textarea').press('Enter');
 await page.waitForFunction(()=>document.querySelector('#addPic').parentElement.querySelector('textarea').value==='Hello');
 await page.waitForTimeout(630);
 assert.equal(drafts,1);
 drafts=0;
 assert.equal(await page.evaluate(()=>sent),1,'untitled Signal attachment preview');
 for(const variant of ['labelled','svg','role-image']){
   await page.locator('#addPic').evaluate((b,variant)=>{
     const d=b.parentElement;
     d.className=variant==='role-image'?'':'AttachmentPreview';
     d.style.background='linear-gradient(white,grey)';
     d.querySelector('canvas')?.remove();
     if(variant==='role-image')d.insertAdjacentHTML('afterbegin','<div role=img aria-label="Photo preview"></div>');
     d.insertAdjacentHTML('afterbegin','<span hidden id="send-description">Send photo</span>');
     b.removeAttribute('aria-label');b.removeAttribute('aria-labelledby');
     if(variant==='labelled')b.setAttribute('aria-labelledby','send-description');
     b.type='button';b.innerHTML='<svg width="24" height="24"><path d="M1 1L23 12L1 23Z"/></svg>';
   },variant);
   await run('__sdGate.beat()');
   const box=page.locator('[role=dialog] textarea');
   await box.fill(({labelled:'附图说明',svg:'照片配文','role-image':'图片说明'})[variant]);
   await page.locator('#addPic svg').click();
   await box.press('Enter');
   await page.waitForFunction(()=>document.querySelector('#addPic').parentElement.querySelector('textarea').value==='Hello')
     .catch(async e=>{console.error(variant,drafts,await box.inputValue(),await page.locator('#ct-toast').allTextContents());throw e;});
   await page.waitForTimeout(630);
   assert.equal(await page.evaluate(()=>sent),1,variant+' cannot send a Chinese caption by click or Enter');
   if(variant==='labelled'){
     await page.locator('#addPic svg').click();
     await page.waitForFunction(()=>sent===2);
     await page.evaluate(()=>{sent=1;});
   }
   await page.locator('#send-description').evaluate(n=>n.remove());
 }
 drafts=0;
 await page.locator('#addPic').evaluate(n=>n.parentElement.remove());
 await page.evaluate(()=>{
   document.querySelector('.AttachmentPreview').remove();
   const b=document.querySelector('button[aria-label=Send]');
   b.removeAttribute('aria-label');b.innerHTML='<svg width="18" height="18"><path stroke="blue" d="M1 9L7 14L17 1"/></svg>';b.className='CompositionArea__button-edit';
 });
 await editor.fill('漢字');await page.locator('.CompositionArea__button-edit svg').click();
 assert.equal(await page.evaluate(()=>sent),1);
 await editor.fill("What's it on?");await page.locator('.CompositionArea__button-edit svg').click();
 await page.waitForFunction(()=>sent===2);
 await page.evaluate(()=>{
   selected.innerHTML='<div class="module-conversation-list__item--contact-or-conversation__content__header__name">Alice</div>';
   document.body.prepend(selected);
 });
 const header=page.locator('.module-ConversationHeader');
 const blue=page.locator('.CompositionArea__button-edit');
 let expectedSends=2;
 async function sendCurrentBody(){
   await blue.click();
   await page.waitForFunction(n=>sent===n,++expectedSends);
 }
 for(const reason of ['id','title']){
   await editor.fill('approved for Alice');
   await header.evaluate((n,reason)=>{
     if(reason==='id')n.dataset.id='demo-B';else n.firstChild.textContent='Bob';
   },reason);
   await sendCurrentBody();
   assert.equal(await run('__sdGate.thread()'),'');
   await header.evaluate(n=>{n.dataset.id='demo-A';n.firstChild.textContent='Alice';});
   await editor.fill('');
 }
 await header.evaluate(n=>{selected.replaceChildren();n.removeAttribute('data-id');});
 for(const attr of ['alt','aria-label','title']){
   await header.evaluate(n=>{n.firstChild.innerHTML='Alex <img class="emoji" width="20" height="20" alt="🌝">';});
   await run('__sdGate.beat()');
   await editor.fill('Old draft '+attr);
   await header.evaluate((n,attr)=>{
     const title=n.firstChild;
     (attr==='alt'?title.firstElementChild:title).setAttribute(attr,attr==='alt'?'🌞':'Bob');
   },attr);
   await sendCurrentBody();
   await header.evaluate(n=>{n.firstChild.removeAttribute('title');n.firstChild.removeAttribute('aria-label');});
 }
 await header.evaluate(n=>{n.firstChild.textContent='Alice';});
 await editor.fill('Only for Alice');
 await header.evaluate(n=>{n.firstChild.textContent='Bob';});
 await sendCurrentBody();
 await header.evaluate(n=>{n.firstChild.textContent='Alice';});
 await editor.fill('Rechecked for Alice');
 await sendCurrentBody();
 await header.evaluate(n=>{selected.remove();n.removeAttribute('data-id');});
 assert.match(await run('__sdGate.thread()'),/^signal:header-/);
 await page.evaluate(()=>{
   selected.replaceChildren();
   const b=document.querySelector('.CompositionArea__button-edit');
   b.ariaLabel=b.textContent='Send';b.className='';sent=0;
   document.querySelector('.module-ConversationHeader').replaceWith(selected);
 });
 await editor.fill('你好');
 await page.evaluate(()=>{
   document.body.insertAdjacentHTML('beforeend','<div role="dialog" id="gifPreview"><h2>添加消息</h2><canvas></canvas><textarea style="width:110px"></textarea><button>发送</button></div>');
   window.previewClicks=0;
   document.querySelector('#gifPreview button').onclick=()=>window.previewClicks++;
 });
 const caption=page.locator('#gifPreview textarea');
 await caption.evaluate(n=>{window.detachedCaption=n;n.remove();});
 await run('__sdGate.beat()');
 await page.locator('#gifPreview button').click();
 await page.waitForFunction(()=>previewClicks===1);
 await page.evaluate(()=>{previewClicks=0;document.querySelector('#gifPreview').prepend(window.detachedCaption);});
 for(const [text,num] of [['',1],['nice',2],['中文',2],['OK 中文',2],['OK。',3]]){
   await caption.fill(text);
   assert(await run('__sdGate.beat()'));
   await page.locator('#gifPreview button').click();
   if(!text||text==='nice'||text==='OK。')await page.waitForFunction(n=>previewClicks===n,num);
   assert.equal(await page.evaluate(()=>previewClicks),num,'GIF caption '+text);
 }
 await caption.fill('含中文的图片说明');
 await caption.press('Enter');
 assert.equal(await page.evaluate(()=>sent),0,'Enter in a caption must not reach the native sender');
 await page.waitForFunction(()=>document.querySelector('#gifPreview textarea').value==='Hello');
 await page.waitForTimeout(630);
 assert.equal(drafts,1);
 assert.equal(await page.evaluate(()=>previewClicks),3);
 drafts=0;
 // Reuse the same preview at chat width, now with an independent caption.
 await caption.evaluate(el=>{el.style.width='370px';el.value='Prior caption';});
 assert(await run('__sdGate.beat()'));
 // Moving the host into the preview invalidates its old DevTools node ID.
 await page.locator('#gifPreview #bt-safe-composer').waitFor({state:'attached'});
 const gifPanel=await require('../fixtures/safe-panel.cjs')(page,s);
 await gifPanel.until(x=>x.field.visible&&x.field.placeholder==='添加配文');
 await gifPanel.fill('field','测试配文');
 // The preview can restore its own caption silently and notify us after Enter.
 // A late notification for the exact same draft must not invalidate translation.
 let notified=false;
 onDraft=async ()=>{
   await caption.evaluate(el=>el.dispatchEvent(new InputEvent('input',{bubbles:true})));
   notified=true;
 };
 try{
   await page.keyboard.press('Enter');
   await gifPanel.until(x=>x.field.value==='Hello');
   assert(notified);
 }finally{onDraft=null;}
 assert.equal(await caption.inputValue(),'Prior caption');
 assert.equal(await page.evaluate(()=>previewClicks),3);
 assert.equal(drafts,1,'exactly one translation for the first caption');
 assert.equal(await page.locator('#gifPreview #bt-safe-composer').count(),1);
 await page.locator('#gifPreview canvas').evaluate(n=>n.replaceWith(n.cloneNode()));
 await page.keyboard.press('Enter');
 await gifPanel.until(x=>x.field.value==='测试配文');
 assert.equal(await page.evaluate(()=>previewClicks),3);
 assert.equal(drafts,1,'a replacement alone cannot request a translation');
 await gifPanel.fill('field','新图片的新配文');
 await page.keyboard.press('Enter');
 await gifPanel.until(x=>x.field.value==='Hello');
 await gifPanel.fill('field','Hello 😊');
 await run('__sdGate.beat()');
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>previewClicks===4);
 assert.equal(await caption.inputValue(),'Hello 😊');
 assert.equal(await page.evaluate(()=>sent),0);
 assert.equal(drafts,2,'one translation per confirmed attachment, including its replacement');
 // A real change during the request still invalidates the result, even when
 // the website restores the previous value before the translation returns.
 await gifPanel.fill('field','保留这条修改');
 onDraft=()=>caption.evaluate(el=>{
   const initial=el.value;
   for(const value of ['Different caption',initial]){
     el.value=value;
     el.dispatchEvent(new InputEvent('input',{bubbles:true}));
   }
 });
 try{
   await page.keyboard.press('Enter');
   await gifPanel.until(x=>x.status.value.includes('输入区或引用已变化'));
   assert.equal((await gifPanel.snapshot()).field.value,'保留这条修改');
   assert.equal(await caption.inputValue(),'Hello 😊');
   assert.equal(await page.evaluate(()=>previewClicks),4);
   assert.equal(drafts,3);
 }finally{onDraft=null;}
 drafts=0;
 await page.locator('#gifPreview').evaluate(n=>n.remove());

 await run('__sdGate.beat()');
 await editor.focus();
 await editor.evaluate(el=>el.addEventListener('keydown',e=>{if(e.isComposing)window.candidate=true;}));
 await editor.dispatchEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true});
 assert.deepEqual(await page.evaluate(()=>[window.candidate,sent]),[true,0]);
 assert.ok(log.includes('lost hello') && log.includes('hello'));
 assert.equal(drafts,0);
 await editor.press('Enter');
 await page.waitForFunction(()=>document.querySelector('.ql-editor').textContent.trim()==='Hello');
 await page.waitForFunction(()=>!document.querySelector('.ct-busy'),null,{timeout:2500});
 await page.waitForTimeout(550);
 await page.locator('#ct-reverse').filter({hasText:'译文'}).waitFor();
 assert.equal(drafts,1);
 if(deepl){
   assert.ok(requests>=2);
   const reverse=page.locator('#ct-reverse');
   for(const [failure,text] of [[1,'DeepL 连接失败'],[2,'DeepL 456'],[0,'译文']]){
     reverseFailure=failure;
     await reverse.locator('button').click();
     await reverse.filter({hasText:text}).waitFor();
   }
   assert.equal(drafts,1);
 }
 assert.equal(await page.evaluate(()=>sent),0);
 await run('__sdGate.beat()');
 hooks.verifyDraft=async d=>{
   if(d.stage==='send')await page.evaluate(()=>{window.staleDraft='中文';});
   return 'ok';
 };
 await send.click();
 await page.locator('#ct-toast').filter({hasText:'不一致'}).waitFor();
 assert.equal(await page.evaluate(()=>sent),0,'Quill model and visible text disagree');
 delete hooks.verifyDraft;
 await page.evaluate(()=>{delete window.staleDraft;});
 await send.click();
 assert.equal(await page.evaluate(()=>sent),0,'revoked ticket does not revive');
 await editor.fill('你好');
 await editor.press('Enter');
 await page.waitForFunction(()=>document.querySelector('.ql-editor').textContent.trim()==='Hello');
 await page.waitForTimeout(650);
 await run('__sdGate.beat()');
 await send.click();await page.waitForFunction(()=>sent===1);
 await page.locator('.module-message__text .ct-row').filter({hasText:'译文'}).waitFor();
 assert.equal(await run('__sdGate.thread()'),'signal:demo-A');
 assert.equal(await run('typeof globalThis.openBeyondMediaDraft'),'function');
 assert(await run('!!globalThis.__btLoaded.crm'));
 const rail=page.locator('#bt-rail');
 await rail.locator('[data-bt-action="replyClock"]').click();
 const typing=[];
 hooks.sdTyping=async d=>{typing.push(d);return {ok:true};};
 const clock=page.locator('#bt-reply-clock');
 assert.equal(await clock.locator('select').inputValue(),'60');
 await clock.locator('select').selectOption('custom');
 await clock.locator('input').fill('60');
 await clock.getByText('开始',{exact:true}).click();
 assert.match(await clock.innerText(),/(?:正在请求输入状态|正在模拟输入|本地回复提醒).*0?(?:1:00|0:59)/);
 await clock.getByText('关闭',{exact:true}).click();
 assert.equal(await clock.isVisible(),false);
 for(let i=0;i<30&&typing.length<2;i++)await page.waitForTimeout(50);
 assert.deepEqual(typing.slice(0,2),[{thread:'signal:demo-A',on:true},{thread:'signal:demo-A',on:false}]);
 for(const id of ['translate','replies','crm','listen','more'])assert.equal(await rail.locator('[data-bt-action="'+id+'"]').count(),1,id);
 await require('./google-mini.cjs')(page,hooks);
 await rail.locator('[data-bt-action="translate"]').click();
 await page.locator('#bt-dock').waitFor({state:'visible'});
 await rail.locator('[data-bt-action="translate"]').click();
 await rail.locator('[data-bt-action="phoneShot"]').click();
 const phone=page.getByRole('dialog',{name:'手机截屏'});
 await phone.waitFor({timeout:3000});
 const png=await page.locator('body').screenshot();
 await page.evaluate(()=>document.addEventListener('paste',e=>{
   if(e.clipboardData.files.length){e.preventDefault();globalThis.testShot=e.clipboardData.files[0].type;}
 },{once:true,capture:true}));
 await phone.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:png},{timeout:3000});
 await phone.getByText('插入聊天框').click({timeout:5000});
 await page.waitForFunction(()=>window.testShot==='image/png',null,{timeout:3000});
 await phone.waitFor({state:'detached',timeout:3000});
 const toggle=id=>rail.locator('[data-bt-action="'+id+'"]').click();
 const calls=[];
 for(const op of ['sdPeek','sdCopy','sdExport','sdAll'])hooks[op]=async d=>{calls.push([op,d.id,d.split||'']);return op==='sdPeek'?[{line:'Only <b>text</b>'}]:'';};
 await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;left:10px;top:320px;padding:20px" data-id="demo-B" class="module-conversation-list__item--contact-or-conversation"><span class="module-conversation-list__item--contact-or-conversation__unread-indicator">2</span></div>'));
 await page.locator('[data-id="demo-B"]').hover();
 const peek=page.locator('[data-sd-peek]');await peek.waitFor();
 assert.equal(await peek.textContent(),'Only <b>text</b>');
 // 和网页端一样：鼠标移到预览框上不收起，能滚动；离开后才收起
 await peek.hover();await page.waitForTimeout(600);
 assert.equal(await peek.count(),1,'preview stays while hovered');
 assert.equal(await peek.evaluate(n=>getComputedStyle(n).pointerEvents),'auto');
 await page.mouse.wheel(0,40);await page.waitForTimeout(100);
 assert.equal(await peek.count(),1,'scrolling inside the preview keeps it');
 await page.mouse.move(450,200);await peek.waitFor({state:'detached'});
 for(const label of ['复制已加载对话（含发言人）','导出已加载聊天记录…','导出全部可读取记录…']){
   await toggle('more');await page.locator('#bt-more-tools').getByText('记录',{exact:true}).click();
   await page.locator('#bt-rail-menu').getByText(label,{exact:true}).click();
   if(label.includes('导出')){
     const modes=page.locator('#bt-rail-menu');
     assert.equal(await modes.locator('button').count(),7);
     await modes.getByText(label.includes('全部')?'每卷约 5 万字':'按周分卷',{exact:true}).click();
   }
 }
 await page.waitForTimeout(200);
 assert.deepEqual(calls,[['sdPeek','demo-B',''],['sdCopy','demo-A',''],['sdExport','demo-A','week'],['sdAll','demo-A','chars:50000']]);
 // Exercise the actual selection handler, using an isolated browser clipboard.
 await page.evaluate(()=>{
   const wrapper=document.createElement('section');
   wrapper.id='copy-fixture';
   wrapper.innerHTML='<div class="module-ConversationHeader__header__info__title">Alex</div><div class="module-message__text module-message__text--incoming">First<div data-tr-owned="1" class="ct-row"><span>第一句</span><button>刷新</button></div><time>22分钟</time></div><div class="module-message__text module-message__text--outgoing">Second<div data-tr-owned="1" class="ct-row"><span>第二句</span><button>智能回复</button></div></div>';
   document.body.append(wrapper);
   const [a,b]=wrapper.querySelectorAll('.module-message__text');
   a.insertAdjacentHTML('beforeend','<div data-tr-owned="1" class="ct-row"><span>重复译文</span></div>');
   b.insertAdjacentHTML('beforeend','<div data-tr-owned="1" class="ct-row"><span>翻译中…</span></div>');
   const r=document.createRange();r.setStart(a.firstChild,1);r.setEnd(b.querySelector('span').firstChild,2);
   getSelection().removeAllRanges();getSelection().addRange(r);
 });
 await page.keyboard.press('Control+c');
 assert.equal(await run('globalThis.__copiedDemo'),'irst\n译文：第一句\n\nSecond\n译文：第二');
 for(const [choice,expected] of [['partial','irs'],['original','Alex · 22分钟：First'],['translated','我：第二句'],['both','Alex · 22分钟：First\n译文：第一句\n\n我：Second\n译文：第二句']]){
   await page.evaluate(choice=>{
     const [a,b]=document.querySelectorAll('#copy-fixture .module-message__text');
     const r=document.createRange();globalThis.__copiedDemo=null;
     if(choice==='partial'){r.setStart(a.firstChild,1);r.setEnd(a.firstChild,4)}
     else r.selectNodeContents(choice==='both'?a.parentElement:choice==='original'?a.firstChild:b.querySelector('span').firstChild);
     getSelection().removeAllRanges();getSelection().addRange(r);
   },choice);
   await page.keyboard.press('Control+c');
   assert.equal(await run('globalThis.__copiedDemo'),expected);
 }
 await page.evaluate(()=>{
   document.querySelector('#copy-fixture').innerHTML='<div class="module-message"><div class="module-message__author">Alex</div><div class="module-quote"><time>引用时间</time></div><time datetime="2026-01-02T12:45:00Z">昨天</time><div class="module-message__text"> abc def ghi <br><img alt="😊"> end <div data-tr-owned="1" class="ct-row"><span>甲 乙 丙</span><button>刷新</button></div></div></div>';
 });
 const stamp=await run("globalThis.__btCustomerStamp(document.querySelector('#copy-fixture .module-message > time'))");
 assert.match(stamp,/GMT/);
 for(const [choice,expected] of [['spaces',' def '],['blank',' '],['break',' \n😊 '],['translation',' 乙 '],
   ['omit-space','abc def ghi \n😊 end '],['whole','Alex · '+stamp+'：abc def ghi \n😊 end']]){
   await page.evaluate(choice=>{
     const a=document.querySelector('#copy-fixture .module-message__text'),r=document.createRange();
     const t=a.querySelector('span').firstChild;
     if(choice==='translation'){r.setStart(t,1);r.setEnd(t,4);}
     else if(choice==='omit-space'){r.setStart(a.firstChild,1);r.setEnd(a,4);}
     else if(choice==='whole'){r.setStart(a,0);r.setEnd(a,4);}
     else if(choice==='break'){r.setStart(a.firstChild,12);r.setEnd(a.childNodes[3],1);}
     else {r.setStart(a.firstChild,4);r.setEnd(a.firstChild,choice==='blank'?5:9);}
     getSelection().removeAllRanges();getSelection().addRange(r);
   },choice);
   await run('globalThis.__copiedDemo=null');
   await page.keyboard.press('Control+c');
   assert.equal(await run('globalThis.__copiedDemo'),expected,choice);
 }
 await page.evaluate(()=>document.querySelector('#copy-fixture').remove());
 const unreadRow=page.locator('[data-id="demo-B"]');
 await unreadRow.evaluate(n=>{
   n.insertAdjacentHTML('afterbegin','<strong>Contact</strong><time>now</time><div class="module-conversation-list__item--contact-or-conversation__content__message__text">11</div>');
   n.onclick=()=>{n.dataset.previewClicked='true';throw Error('preview selected a conversation');};
 });
 const longSummary='消息'.repeat(200)+'结尾';
 await unreadRow.locator('div').evaluate((n,text)=>n.textContent=text,longSummary);
 let reads=0;
 hooks.sdPeek=async d=>{reads++;assert.equal(d.id,'demo-B');return [];};
 await unreadRow.hover();await peek.waitFor();
 await page.waitForTimeout(300);
 assert.equal(reads,1);assert.equal(await peek.textContent(),longSummary);
 assert.equal(await run('__sdGate.thread()'),'signal:demo-A');
 assert.equal(await unreadRow.locator('span').textContent(),'2');
 await unreadRow.locator('div').evaluate(n=>n.textContent='12');
 await peek.waitFor({state:'detached'});
 await page.mouse.move(450,200);
 hooks.sdPeek=async()=>[{line:'temporary',expires:Date.now()+1200}];
 await unreadRow.hover();await peek.filter({hasText:'temporary'}).waitFor();
 await peek.hover();await peek.waitFor({state:'detached',timeout:4000});
 await page.mouse.move(450,200);
 // 先验证列表摘要，再让迟到的结果返回。机器繁忙时，首次可见性检查本身可能超过 550 ms。
 const releasePeek=Promise.withResolvers();
 let previewRequest;
 hooks.sdPeek=async({id})=>{
   previewRequest=id;
   await Promise.all([releasePeek.promise,new Promise(r=>setTimeout(r,550))]);
   return [{line:'stale reply'}];
 };
 await unreadRow.hover();await peek.waitFor();assert.equal(await peek.textContent(),'12');
 await page.mouse.move(450,200);
 releasePeek.resolve();
 await page.waitForTimeout(750);
 assert.equal(previewRequest,'demo-B');
 assert.equal(await peek.count(),0);
 assert.equal(await unreadRow.getAttribute('data-preview-clicked'),null,'hover preview must not select the conversation');
 await run('__sdGate.beat()');
 const icon=id=>rail.locator('[data-bt-action="'+id+'"] svg').innerHTML();
 assert.notEqual(await icon('appearance'),await icon('settings'));
 store['bt:hanMode:v1']={'':true};
 assert.equal(await rail.locator('[data-bt-action=han]').count(),0);
 await run('__sdGate.beat()');
 await editor.fill('中文');
 const dialogResults=[];
 const answer=async d=>{dialogResults.push(d.message());if(dialogResults.length===2)await d.accept();else await d.dismiss();};
 page.on('dialog',answer);
 await editor.press('Enter');
 await page.waitForFunction(()=>document.querySelector('.ql-editor').textContent.trim()==='Hello');
 await page.waitForTimeout(700);
 assert.deepEqual(dialogResults,[],'legacy override Enter still translates');
 assert.equal(await page.evaluate(()=>sent),1);
 await editor.fill('中文');
 await run('__sdGate.beat()');
 await send.click();
 assert.equal(await page.evaluate(()=>sent),1);
 await send.click();
 await send.dispatchEvent('click');
 assert.equal(await page.evaluate(()=>sent),1,'legacy override cannot release Chinese');
 assert.deepEqual(dialogResults,[]);
 page.off('dialog',answer);
 delete store['bt:hanMode:v1'];
 await editor.fill('');
 const moreBtn=rail.locator('[data-bt-action="more"]');
 const moreMenu=page.locator('#bt-more-tools');
 await toggle('more');
 assert.equal(await moreMenu.getByText('拦中文',{exact:true}).isVisible(),false);
 const pins=moreMenu.getByRole('button',{name:/^固定/});
 for(let i=0;i<16&&await pins.count();i++)await pins.first().click();
 assert.equal(await moreBtn.isVisible(),false);
 for(const id of ['translate','listen','history','settings']){
   const item=rail.locator('[data-bt-action="'+id+'"]');
   await item.click({button:'right'});
   await page.locator('#bt-rail-menu').getByText('取消固定').click();
   assert.equal(await item.isVisible(),false);await toggle('more');
   assert.equal(await pins.count(),1);await pins.first().click();
   assert.equal(await moreBtn.isVisible(),false);
 }
 await toggle('appearance');
 const panel=page.locator('#ct-appearance');
 const pick=name=>panel.getByRole('button',{name,exact:true}).click();
 await pick('海洋蓝');await pick('图标和文字');
 const toolsRow=page.locator('.module-message__container .bt-ops').first();
 for(const zoom of [1,1.25,1.5]){
   await page.locator('.module-message__container').first().evaluate((n,z)=>n.style.zoom=z,zoom);
   await page.waitForTimeout(120);
   assert(await toolsRow.evaluate(n=>{
     const end=n.lastChild.getBoundingClientRect(),time=n.closest('.module-message__container').querySelector('.module-message__metadata').getBoundingClientRect();
     return end.right<time.left&&end.top<time.top&&end.bottom>time.bottom&&n.lastChild.querySelector('span').getBoundingClientRect().width>0;
   }),'time and actions must share a line');
 }
 await page.locator('.module-message__container').first().evaluate(n=>n.style.zoom=1);
 await pick('对方气泡');await pick('图片');
 const image=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=c.height=16;return c.toDataURL().split(',')[1]});
 await panel.locator('input[type=file]').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
 await panel.getByText('更换图片').waitFor();
 assert(await toolsRow.evaluate(n=>getComputedStyle(n.closest('.module-message__container'),'::before').backgroundImage.includes('data:image/webp')));
 await pick('移除');await pick('完成');
 await page.waitForTimeout(250);
 assert.equal(store['gm:translate:chat-tr-all-v3:file://'].bubbleDesign.mode,1);
 await rail.locator('[data-bt-action="history"]').click({button:'right'});
 await page.locator('#bt-rail-menu').getByText('取消固定').click();
 for(const id of ['replies','listen']){
   await toggle(id);
   await page.locator('#bt-dock').waitFor({state:'visible'});
   assert.match(await page.locator('#bt-dock').innerText(),id==='listen'?/录音/:/回复/);
   if(id==='replies'){
     await page.locator('#bt-dock').getByText('shared-1',{exact:false}).first().waitFor();
     libraryRevision++;
     await run('globalThis.__btRefreshReplies()');
     await page.locator('#bt-dock').getByText('shared-2',{exact:false}).first().waitFor();
   }
   await toggle(id);
 }
 await toggle('more');
 await page.locator('#bt-more-tools').waitFor({state:'visible'});
 await toggle('more');
 await toggle('crm');
 await page.locator('#wa-crm-panel').waitFor({state:'visible'});
 await toggle('crm');
 await run('globalThis.openBeyondMediaDraft({ui:document.querySelector("#ct-ui"),onClose:()=>{}});true');
 await page.waitForTimeout(500);
 assert.deepEqual(media,['/api/bt-media-bridges','/api/adult-gif/search']);
 await run('globalThis.closeBeyondMediaDraft();true');
 await toggle('translate');
 const mode=page.getByLabel('回车发送方式');
 const initial=await mode.inputValue();
 await mode.selectOption('shortcut');
 await page.getByLabel('设置翻译快捷键').click();
 await page.keyboard.press('Alt+t');
 await toggle('translate');
 await run('__sdGate.beat()');
 await editor.fill('你好');
 await editor.press('Enter');
 assert.equal(await editor.textContent(),'你好');
 assert.equal(await page.evaluate(()=>sent),1);
 await editor.press('Alt+t');
 await page.waitForFunction(()=>document.querySelector('.ql-editor').textContent.trim()==='Hello');
 await page.locator('#ct-toast').filter({hasText:'已翻译，再按 Enter 或点击发送'}).waitFor();
 await editor.press('Enter');
 await page.waitForFunction(()=>sent===2);
 await toggle('translate');
 await mode.selectOption(initial);
 await toggle('translate');
 await page.evaluate(()=>{
   const chat=document.createElement('section');chat.id='signal-chat';
   chat.append(...document.querySelectorAll('.CompositionArea,.module-message__text'));
   const outer=document.createElement('div');
   chat.className=outer.className='ConversationPanel';
   outer.append(chat);document.body.append(outer);chat.hidden=true;
 });
 await rail.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('bt-railed')),false);
 assert(await run('__sdGate.beat()'));
 await page.locator('#signal-chat').evaluate(n=>n.hidden=false);
 await rail.waitFor({state:'visible'});
 assert(await page.evaluate(()=>document.documentElement.classList.contains('bt-railed')));
 await editor.evaluate(n=>{n.className='changed-composer';n.textContent='中文草稿';});
 await send.click();await page.locator('.changed-composer').press('Enter');
 assert.equal(await page.evaluate(()=>sent),2);
 await page.locator('.changed-composer').evaluate(n=>{n.className='ql-editor';n.textContent='Hello';});
 await page.evaluate(()=>{window.closedChats=0;window.addEventListener('keydown',e=>{
   if(e.ctrlKey&&e.shiftKey&&e.key==='C'){closedChats++;e.preventDefault();}
 });});
 await editor.press('Escape');
 await editor.fill('');
 await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<div id="test-modal" role="dialog">modal</div>');});
 await editor.press('Escape');
 await page.locator('#test-modal').evaluate(n=>n.remove());
 await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div id="side" class="ConversationPanel">settings</div>'));
 await editor.press('Escape');
 await page.locator('#side').evaluate(n=>n.remove());
 await editor.press('Shift+Escape');
 assert.equal(await page.evaluate(()=>closedChats),0);
 await run('__sdGate.beat()');
 await editor.press('Escape');
 assert.equal(await page.evaluate(()=>closedChats),1);
 assert.equal(await page.evaluate(()=>sent),2);
 await editor.fill('Hello');
 await run('globalThis.__sdBoot=false');
 assert.equal(await run('__sdGate.beat()'),false);
 assert.equal(await run('__sdGate.beat(true)'),true);
 await send.click();await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),2);
 await editor.focus();await page.keyboard.press('End');
 await page.keyboard.insertText(' 世界');
 assert.equal(await editor.textContent(),'Hello');
 await editor.evaluate(n=>{n.textContent='Hello 世界'});
 await send.click();await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),2);
 await editor.evaluate(n=>{n.textContent='再见'});
 await send.click();await editor.press('Enter');
 assert.equal(await page.evaluate(()=>sent),2);
 await run('globalThis.__sdBoot=true');
 assert(await run('__sdGate.beat()'));
 await editor.focus();await page.keyboard.press('End');await page.keyboard.insertText(' again');
 assert.equal(await editor.textContent(),'再见 again');
 assert.equal(await page.evaluate(()=>sent),2);
 await run('__sdGate.stop()');
 assert.equal(await page.locator('#ct-ui').count(),0);
 await page.waitForTimeout(2200);
 assert.equal(await page.locator('#ct-ui').count(),0);
 if(!deepl)await require('./edited-draft.cjs')(page,{url:page.url(),desktop:true,session:s});
 console.log('PASS Signal desktop plaintext-only Enter, reverse, Alt+T, IME, Esc, rail, replies, CRM, recording panel, bubble, Chinese guard, tray companion tools, hover preview, history actions, pinning and teardown');
 }finally{await b.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});

// Release verification: Windows Signal upgrade, tray, rail and guard checks passed in run 461.
