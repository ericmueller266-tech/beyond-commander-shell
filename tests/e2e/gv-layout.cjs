const {attach,hooks,store}=require('./inject-host.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
store['gm:translate:chat-tr-all-v3:https://voice.google.com']={bubble:'edge',draft:'edge',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
const requests=[];
hooks.fetch=async d=>{
 const u=new URL(d.url);
 if(u.hostname==='edge.microsoft.com'){
    requests.push(String(d.body||''));
    return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{text:'中文译文',to:'zh-Hans'}]}])).toString('base64')};
 }
 return {status:502,url:d.url,headers:{},body:''};
};
const row=(kind,msg)=>`<li><gv-message-item class="end-of-cluster gv-animations da ng-star-inserted"><div class="full-container end-of-cluster has-status ${kind} start-of-cluster"><div class="container"><div class="status timestamp visible">18:46</div><div class="cdk-visually-hidden">Your message, hidden label</div><div class="message-row ${kind}"><div class="bubble-container"><div class="subject-content-container bubble"><div dir="auto" class="ng-star-inserted"><gv-annotation class="content">${msg}</gv-annotation></div></div></div><div class="options-button-container"><button>Options</button></div></div></div></div></gv-message-item></li>`;
const layout=`<!doctype html><meta charset="utf-8"><style>gv-message-list,gv-message-entry,gv-message-item,gv-thread-details-pane-content{display:block} .messaging-view{display:flex}.threads{width:300px}.thread-detail-container{flex:1;min-width:0}.list{box-sizing:border-box;max-width:480px;margin:auto}.message-row.outgoing{flex-direction:row-reverse;justify-content:start!important}.message-row{display:flex}.outgoing.message-row{justify-content:flex-end}.bubble{background:#cee3ff;padding:12px;border-radius:19px;max-width:280px}.cdk-visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}textarea{width:180px}.outgoing gv-annotation{display:contents}li{list-style:none}</style>
<div role="main" class="messaging-view"><div class="threads"><gv-thread-list><gv-thread-list-item>Never translate sidebar</gv-thread-list-item></gv-thread-list></div>
<div class="thread-detail-container"><gv-thread-details><mat-drawer-content class="mat-drawer-content main" role="region"><gv-thread-details-pane-content class="content"><div class="container"><gv-message-list><section role="region"><div class="messages-container"><ul class="list">${row('outgoing','We made it over to text')}${row('incoming','Meet me at the cafe')}${row('outgoing','Okay')}</ul></div></section></gv-message-list></div></gv-thread-details-pane-content>
<div class="message-entry-container"><gv-message-entry><div class="message-input-container"><div class="input-and-actions-row"><textarea class="cdk-textarea-autosize message-input" placeholder="短信"></textarea><gv-message-actions><button>Photo</button></gv-message-actions></div></div></gv-message-entry></div></mat-drawer-content></gv-thread-details></div><aside><input placeholder="Enter number"></aside></div>`;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 const page=await browser.newPage({viewport:{width:1350,height:930}});
 await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:layout}):r.abort());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const session=await page.context().newCDPSession(page);
 await page.addInitScript(()=>window.addEventListener('keydown',e=>{
   if(e.isTrusted && e.key==='Enter')window.keyTarget=e.target.id||e.target.tagName;
 },true));
 await attach(session,[]);
 await page.goto('https://voice.google.com/u/0/messages?itemId=demo');
 await page.waitForFunction(()=>[...document.querySelectorAll('gv-message-item .ct-row')].filter(n=>n.innerText.includes('中文译文')).length===3,null,{timeout:7000});
 await page.waitForTimeout(440);
 const rows=await page.locator('gv-message-item').evaluateAll(list=>list.map(n=>[...n.querySelectorAll('.ct-row')].map(x=>x.innerText)));
 console.log('GV rows:',rows.length,'requests:',requests.length);
 assert.equal(rows.filter(r=>r.length===1&&r[0].includes('中文译文')).length,3);
 assert.equal(await page.locator('.threads .ct-row, aside .ct-row,.cdk-visually-hidden .ct-row').count(),0);
 assert.equal(await page.locator('gv-message-item .bubble > .ct-row[translate="no"]').count(),3);
 assert.equal(await page.locator('gv-message-item .ct-row > span').first().evaluate(el=>getComputedStyle(el).overflowWrap),'anywhere');
 assert.equal(requests.length,3);
 assert.deepEqual(requests.flatMap(x=>JSON.parse(x)).sort(),['Meet me at the cafe','Okay','We made it over to text']);
 assert.equal(await page.locator('gv-message-item .outgoing .ct-row').count(),2);
 assert.equal(await page.locator('gv-message-entry textarea').inputValue(),'');
 await page.evaluate(()=>{
   const outer=document.createElement('div');outer.className='content-container';
   outer.innerHTML='<gv-threads-view><gv-message-entry></gv-message-entry></gv-threads-view><gv-call-sidebar><div class="root"><gv-in-call><gv-make-call-panel>dial</gv-make-call-panel></gv-in-call></div></gv-call-sidebar><mat-nav-list><div class="navListItemWrapper"><a class="navListItem" href="/u/0/messages"></a></div><div class="navListItemWrapper"><a class="navListItem" href="/u/0/voicemail"></a><div class="navItemBadge"><span class="mat-badge-content mat-badge-active">7</span></div></div></mat-nav-list>';
   document.body.append(outer);
 });
 const dial=page.locator('gv-call-sidebar');
 assert.equal(await dial.isVisible(),false);
 await page.locator('gv-in-call').evaluate(n=>n.append(document.createElement('gv-active-call')));
 assert.equal(await dial.isVisible(),true);
 await page.locator('gv-active-call,.content-container gv-message-entry').evaluateAll(ns=>ns.forEach(n=>n.remove()));
 assert.equal(await dial.isVisible(),true);
 const code=require('fs').readFileSync(require('path').join(__dirname,'../../src/Core/Core.Unread.cs'),'utf8').split('const string VoiceUnread = """')[1].split('"""')[0];
 assert.equal(await page.evaluate(code),0);
 await page.locator('.navListItemWrapper').first().evaluate(n=>n.insertAdjacentHTML('beforeend','<div class="navItemBadge"><span class="mat-badge-content mat-badge-active">3</span></div>'));
 assert.equal(await page.evaluate(code),3);
 await page.locator('.navItemBadge').first().evaluate(n=>n.classList.add('mat-badge-hidden'));
 assert.equal(await page.evaluate(code),0);
 await page.locator('mat-nav-list').evaluate(n=>n.insertAdjacentHTML('afterend','<nav id="compact"><a href="/u/0/messages?x=1"><span class="mat-badge-content">12+</span></a></nav>'));
 assert.equal(await page.evaluate(code),12);
 await page.locator('#compact').evaluate(n=>n.remove());
 assert.equal(await page.evaluate(code),0);
 await page.locator('gv-message-list ul').evaluate((list,rows)=>list.insertAdjacentHTML('beforeend',rows),
   row('incoming','Nice one').replace('class="message-row','aria-hidden="true" class="message-row')+
   row('incoming','Aw').replace('class="content"','class="content" aria-hidden="true"')+
   row('outgoing','Heading home').replace('class="content"','class="message-content"')+
   row('incoming','Hidden copy').replace('class="message-row','style="display:none" class="message-row')+
   row('incoming','image caption placeholder').replace('<gv-annotation','<gv-annotation hidden'));
 await page.waitForTimeout(1800);
 const more=await page.locator('gv-message-item').evaluateAll(items=>items.slice(3).map(item=>item.querySelectorAll('.ct-row').length));
 console.log('GV dynamic rows',more);
 assert.deepEqual(more,[1,1,1,0,0]);
 assert.equal(requests.length,6);
 const grip=page.locator('[data-bt-gv-grip]');
 const width=async sel=>Math.round((await page.locator(sel).first().boundingBox()).width);
 await grip.waitFor({state:'visible',timeout:5000});
 assert.equal(await width('.threads'),300);
 assert(await width('ul.list')>700);
 const box=await grip.boundingBox();
 await page.mouse.move(box.x+3,box.y+10);await page.mouse.down();
 await page.mouse.move(box.x+103,box.y+10,{steps:4});await page.mouse.up();
 assert.equal(await width('.threads'),400);
 await page.evaluate(()=>document.querySelector('.message-row.incoming .bubble').style.width='1200px');
 assert(await width('.message-row.incoming .bubble')<=await width('.message-row.incoming')*.65+1);
 await page.setViewportSize({width:800,height:850});
 await page.waitForFunction(()=>document.querySelector('.threads').offsetWidth<400);
 await page.setViewportSize({width:1350,height:930});
 await page.waitForFunction(()=>document.querySelector('.threads').offsetWidth===400);
 await page.evaluate(()=>history.pushState({},'', '/u/0/calls'));
 await grip.waitFor({state:'detached',timeout:4000});
 assert.equal(await width('ul.list'),480);
 await page.evaluate(()=>history.pushState({},'', '/u/0/messages?itemId=other'));
 await grip.waitFor({state:'visible',timeout:4000});
 assert.equal(await width('.threads'),400);
 await page.reload();
 await grip.waitFor({state:'visible',timeout:5000});
 assert.equal(await width('.threads'),400);
 await page.evaluate(()=>document.documentElement.style.zoom='0.8');
 await page.waitForTimeout(180);
 assert(Math.abs(await width('.threads')-320)<=1);
 await page.evaluate(()=>document.documentElement.style.zoom='1');
 await grip.dblclick();
 assert.equal(await width('.threads'),300);
 assert.equal(await page.locator('gv-message-entry textarea').inputValue(),'');
 const editor=page.locator('gv-message-entry textarea');
 const conversation=page.url();
 let navigations=0;
 page.on('request',r=>{if(r.isNavigationRequest())navigations++;});
 await page.evaluate(()=>{
   window.gvClicks=[];
   document.body.insertAdjacentHTML('afterbegin','<mat-nav-list><a class="navListItem" href="/u/2/messages">Other account</a><a class="navListItem" href="/u/0/voicemail">Voicemail</a><a class="navListItem" hidden href="/u/0/messages">Hidden</a></mat-nav-list>');
   document.querySelector('mat-nav-list').onclick=e=>gvClicks.push(e.target.getAttribute('href'));
 });
 await editor.press('Escape');
 await page.waitForTimeout(150);
 assert.equal(page.url(),conversation);
 await page.evaluate(()=>{
   const menu=document.querySelector('mat-nav-list');
   menu.insertAdjacentHTML('beforeend','<a id="gv-msg" class="navListItem" href="/u/0/messages">消息</a>');
   document.querySelector('#gv-msg').onclick=e=>{if(!e.defaultPrevented)history.pushState({},'',e.currentTarget.href);};
 });
 const panel=await require('../fixtures/safe-panel.cjs')(page,session);
 await panel.fill('field','unsent');await page.keyboard.press('Escape');
 assert.equal((await panel.snapshot()).field.value,'unsent');assert.equal(page.url(),conversation);
 assert.equal(await editor.inputValue(),'');
 await page.keyboard.press('Control+a');await page.keyboard.press('Backspace');
 await page.evaluate(()=>{const d=document.createElement('dialog');d.textContent='preview';document.body.append(d);d.showModal();});
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
 assert.equal(page.url(),conversation);
 await editor.press('Shift+Escape');assert.equal(page.url(),conversation);
 await page.evaluate(()=>{
   window.gvSelected=0;
   for(const key of ['keydown','keyup'])document.addEventListener(key,e=>{
     if(e.key==='Escape'){gvSelected++;e.preventDefault();e.stopImmediatePropagation();}
   },true);
 });
 await page.locator('gv-message-list button').first().press('Escape');
 await page.waitForURL('https://voice.google.com/u/0/messages',{timeout:5000});
 await grip.waitFor({state:'visible',timeout:5000});
 await page.evaluate(()=>history.pushState({},'', '/u/0/messages?itemId=again'));
 await editor.press('Escape');
 await page.waitForURL('https://voice.google.com/u/0/messages',{timeout:5000});
 assert.deepEqual(await page.evaluate(()=>gvClicks),['/u/0/messages','/u/0/messages']);
 await page.evaluate(()=>{
   history.pushState({},'', '/u/0/messages?itemId=unhandled');
   document.querySelector('#gv-msg').onclick=null;
 });
 await editor.press('Escape');await page.waitForTimeout(180);
 assert(page.url().endsWith('itemId=unhandled'));
 assert.equal(await page.evaluate(()=>gvSelected),0);
 assert.equal(navigations,0);
 assert.equal(await page.evaluate(()=>gvClicks.length),3);
 assert.deepEqual(errors,[]);
 console.log('PASS GV Escape clicks only the active account Messages link without document navigation');
 await page.goto(conversation);
 const mediaPanel=await require('../fixtures/safe-panel.cjs')(page,session);
 await page.evaluate(()=>{
   const entry=document.querySelector('gv-message-entry');
   entry.insertAdjacentHTML('beforeend','<button id="mms" aria-label="发送消息"><span>彩信</span></button>');
   window.sent=[];window.sentIds=[];
   entry.querySelector('#mms').onclick=()=>{
     const field=entry.querySelector('textarea');
     sentIds.push([...entry.querySelectorAll('gv-attachment-preview')].map(n=>n.dataset.attachmentId));
     sent.push(field.value);
     field.value='';
     field.dispatchEvent(new Event('input',{bubbles:true}));
     entry.querySelectorAll('gv-attachment-preview').forEach(tile=>tile.remove());
   };
 });
 const image=async (wrapped=false,id='sample')=>{
   await page.evaluate(({wrapped,id})=>{
     const preview=document.createElement('gv-attachment-preview');
     preview.dataset.attachmentId=id;
     const img=new Image(48,48);
     img.src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"/>';
     const parent=wrapped?preview.appendChild(document.createElement('button')):preview;
     parent.append(img);
     document.querySelector('.message-input-container').prepend(preview);
     return img.decode();
   },{wrapped,id});
   await mediaPanel.until(s=>s.field.clickable);
 };
 // Thumbnail insertion and translated history can shift this row between
 // reading a static coordinate and clicking. Target the live composer and
 // prove that Enter goes to its field, never the document behind it.
 const focusMediaField=async ()=>{
   await page.locator('#bt-safe-composer').click({timeout:3000});
   assert((await mediaPanel.snapshot()).field.focused,'GV Enter must target the safe composer after reflow');
 };
 const mms=page.locator('#mms span');
 await image(false,'first');
 await mms.click();
 await page.waitForFunction(()=>sent.length===1,null,{timeout:3000});
 await image(true,'second');
 await page.locator('#mms').evaluate(b=>b.removeAttribute('aria-label'));
 await focusMediaField();
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>sent.length===2,null,{timeout:3000});
 assert.deepEqual(await page.evaluate(()=>sent),['','']);
 assert.deepEqual(await page.evaluate(()=>sentIds),[['first'],['second']]);
 await image();
 await editor.evaluate(el=>{el.value='旧草稿';});
 await mms.click();
 assert.equal(await editor.inputValue(),'旧草稿');
 await editor.evaluate(el=>{el.value='';});
 hooks.verifyDraft=async data=>{
   assert.equal(data.stage,'media');
   await page.locator('gv-attachment-preview img').evaluate(n=>n.replaceWith(n.cloneNode(true)));
   return 'ok';
 };
 await mms.click();
 await page.getByText('无法确认附件说明为空，未发送',{exact:true}).waitFor({timeout:3000});
 delete hooks.verifyDraft;
 assert.deepEqual(await page.evaluate(()=>sent),['','']);
 await mediaPanel.fill('field','Photo caption');
 await mms.click();
 await page.waitForFunction(()=>sent.length===3,null,{timeout:3500});
 assert.deepEqual(await page.evaluate(()=>sent),['','','Photo caption']);
 await mediaPanel.until(s=>s.field.value==='');
 await page.evaluate(()=>{
   document.querySelector('#mms').insertAdjacentHTML('afterbegin','<mat-icon>send</mat-icon>');
   const tile=document.createElement('gv-attachment-preview');
   tile.style.cssText='display:block;width:48px;height:48px;background-image:url("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==")';
   document.querySelector('.message-input-container').prepend(tile);
 });
 await mms.click();
 await page.waitForFunction(()=>sent.length===4,null,{timeout:3000});
 assert.deepEqual(await page.evaluate(()=>sent),['','','Photo caption','']);
 await image();
 const warning=page.getByText('无法确认附件说明为空，未发送',{exact:true});
 await warning.waitFor({state:'hidden',timeout:7500});
 hooks.verifyDraft=async data=>{
   assert.equal(data.stage,'media');
   await mediaPanel.fill('field','Late caption');
   return 'ok';
 };
 await mms.click();
 await warning.waitFor({timeout:3500});
 delete hooks.verifyDraft;
 assert.equal((await mediaPanel.snapshot()).field.value,'Late caption');
 assert.deepEqual(await page.evaluate(()=>sent),['','','Photo caption','']);
 await focusMediaField();
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>sent.length===5,null,{timeout:3500});
 assert.deepEqual(await page.evaluate(()=>sent),['','','Photo caption','','Late caption']);
 await mediaPanel.until(s=>!s.field.busy && !s.field.value);
 // An upload can appear outside the textarea row while the final host read is pending.
 await page.locator('#mms').evaluate(b=>b.setAttribute('aria-label','发送消息'));
 await mediaPanel.fill('field','Plain approved');
 let inserted=false;
 hooks.verifyDraft=async ({stage})=>{
   if(stage==='send'){await image(false,'late');inserted=true;}
   return 'ok';
 };
 await page.keyboard.press('Enter');
 await mediaPanel.until(s=>inserted && !s.field.busy);
 delete hooks.verifyDraft;
 assert.equal(await page.evaluate(()=>sent.length),5,'late attachment cannot join a plain send');
 assert.equal((await mediaPanel.snapshot()).field.value,'Plain approved');
 await mms.click();
 await page.waitForFunction(()=>sent.length===6);
 assert.deepEqual(await page.evaluate(()=>[sent.at(-1),sentIds.at(-1)]),['Plain approved',['late']]);
 await mediaPanel.until(s=>!s.field.busy && !s.field.value);
 await image(true,'ready');
 await warning.waitFor({state:'hidden',timeout:7500});
 hooks.verifyDraft=async ({stage})=>{
   assert.equal(stage,'media');
   await page.locator('gv-attachment-preview').evaluate(n=>n.insertAdjacentHTML('afterend',
     '<gv-attachment-preview data-attachment-id="pending"><img width="48" height="48"></gv-attachment-preview>'));
   return 'ok';
 };
 await mms.click();
 await warning.waitFor({timeout:3500});
 delete hooks.verifyDraft;
 assert.equal(await page.locator('[data-attachment-id="pending"]').count(),1);
 assert.equal(await page.evaluate(()=>sent.length),6,'an additional loading tile revokes media approval');
 await page.locator('[data-attachment-id="pending"]').evaluate(n=>n.remove());
 // An upload tile stays visible while the site hides its image behind a spinner.
 await warning.waitFor({state:'hidden',timeout:7500});
 hooks.verifyDraft=async ({stage})=>{
   assert.equal(stage,'media');
   await page.locator('gv-attachment-preview').evaluate(n=>n.insertAdjacentHTML('afterend',
     '<gv-attachment-preview data-attachment-id="spinner" style="display:inline-block;width:48px;height:48px"><img hidden></gv-attachment-preview>'));
   return 'ok';
 };
 await mms.click();
 await Promise.race([warning.waitFor({timeout:3500}),page.waitForFunction(()=>sent.length>6,null,{timeout:3500})]);
 delete hooks.verifyDraft;
 assert.equal(await page.evaluate(()=>sent.length),6,'a spinner with a hidden image cannot join an approved MMS');
 await page.locator('[data-attachment-id="spinner"]').evaluate(n=>n.remove());
 const thumb=page.locator('gv-attachment-preview img');
 const src=await thumb.getAttribute('src');
 await thumb.evaluate(async n=>{n.src='data:image/png,bad';await n.decode().catch(()=>{});});
 await mms.click();
 await page.getByText('图片尚未加载完成，请核对附件后重试',{exact:true}).waitFor({timeout:3500});
 assert.equal(await page.evaluate(()=>sent.length),6);
 await thumb.evaluate(async(n,src)=>{
   n.src=src;
   await n.decode();
   const wrapper=document.createElement('gv-message-attachment');
   n.replaceWith(wrapper);
   wrapper.append(n);
 },src);
 // Let the site request native focus. Record the real key target after any
 // synchronous handoff instead of clicking the overlay to manufacture focus.
 await editor.evaluate(el=>{
   window.keyTarget=null;
   el.focus();
 });
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>sent.length===7);
 const target=await page.evaluate(()=>keyTarget);
 assert(['TEXTAREA','bt-safe-composer'].includes(target),target);
 assert.deepEqual(await page.evaluate(()=>[sent.at(-1),sentIds.at(-1)]),['',['ready']]);
 console.log('PASS GV late attachment, pending tile, broken image and explicit retry, Enter target',target);
 // A rejected send can leave a second editable draft alongside the first.
 // Adding a picture makes the field read-only during the next approval.
 const entered=Promise.withResolvers(),resume=Promise.withResolvers();
 hooks.verifyDraft=async ({stage})=>{
   if(stage!=='write')return 'ok';
   entered.resolve(true);
   return resume.promise;
 };
 await mediaPanel.fill('field','First');
 await page.keyboard.press('Enter');
 assert(await Promise.race([entered.promise,page.waitForTimeout(4000)]));
 await page.keyboard.insertText('Second');
 resume.resolve('block');
 await mediaPanel.until(s=>s.swap.clickable && s.field.value==='Second');
 let refused=false;
 hooks.verifyDraft=async ()=>{refused=true;return 'block';};
 await image(false,'retry');
 await mms.click();
 await mediaPanel.until(s=>refused && !s.field.busy && s.field.value==='Second' && s.swap.clickable);
 delete hooks.verifyDraft;
 assert.equal(await page.evaluate(()=>sent.length),7);
 await mediaPanel.click('swap');
 await mediaPanel.until(s=>s.field.value==='First' && s.swap.clickable);
 assert.equal((await mediaPanel.snapshot()).field.value,'First','a rejected staged retry must retain both drafts');
 await mediaPanel.click('swap');
 await mediaPanel.until(s=>s.field.value==='Second');
 await mms.click();
 await mediaPanel.until(s=>!s.field.busy && s.field.value==='First' && !s.swap.visible);
 assert.deepEqual(await page.evaluate(()=>[sent.length,sent.at(-1),sentIds.at(-1)]),[8,'Second',['retry']]);
 console.log('PASS GV staged rejection preserves both drafts and retries only the selected caption');
 // Keep the natural focus from the first send. No focus(), field clicks or
 // keyboard targeting between the two images, even after a layout change.
 await mediaPanel.fill('field','');
 await image(false,'click-first');
 await mms.click();
 await page.waitForFunction(()=>sent.length===9,null,{timeout:3500});
 await image(true,'enter-second');
 await page.evaluate(()=>{window.keyTarget=null;});
 await page.keyboard.press('Enter');
 const natural=await page.evaluate(()=>window.keyTarget);
 console.log('::notice title=GV natural target::',natural);
 await page.waitForFunction(()=>sent.length===10,null,{timeout:3500});
 assert(['TEXTAREA','bt-safe-composer','mms'].includes(natural),natural);
 assert.deepEqual(await page.evaluate(()=>[sent.slice(8),sentIds.slice(8)]),[['',''],[['click-first'],['enter-second']]]);
 await image(false,'a');
 await image(false,'b');
 for(const mode of ['reorder','replace']){
   await warning.waitFor({state:'hidden',timeout:7500});
   let changed=false;
   hooks.verifyDraft=async ({stage})=>{
     assert.equal(stage,'media');
     await page.locator('gv-attachment-preview').first().evaluate((tile,mode)=>{
       if(mode==='reorder')tile.nextElementSibling.after(tile);
       else tile.dataset.attachmentId='replacement';
     },mode);
     changed=true;
     return 'ok';
   };
   try{
     await mms.click();
     await warning.waitFor({timeout:3500});
     assert(changed);
     assert.equal(await page.evaluate(()=>sent.length),10,'attachment identity changed before approval');
   }finally{delete hooks.verifyDraft;}
 }
 await mms.click();
 await page.waitForFunction(()=>sent.length===11,null,{timeout:3500});
 assert.deepEqual(await page.evaluate(()=>[sent.length,sent.at(-1),sentIds.at(-1)]),[11,'',['replacement','b']]);
 console.log('PASS GV natural Enter after click, reorder, changed attachment identity and explicit retry');
 await page.locator('#mms').evaluate(b=>b.remove());
 console.log('PASS GV image click / Enter, unchanged attachment, stale draft and caption');
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
