const {attach,store,hooks}=require('./inject-host.cjs');
const {chromium}=require('playwright');
const sites=['web.whatsapp.com/','www.messenger.com/t/123','www.facebook.com/messages/t/123','www.instagram.com/direct/t/123/','instagram.com/direct/t/123/','voice.google.com/u/0/messages?itemId=demo','www.textnow.com/messaging','web.snapchat.com/','www.snapchat.com/web','www.pof.com/inbox','pof.com/inbox'];
function layout(site,contextTest=false){
 const gv=site.includes('voice.google'),wa=site.includes('whatsapp'),ig=site.includes('instagram'),pof=site.includes('pof.');
 const row=(side,text)=>{
 const body=gv?'<gv-message-item><div class="message-row '+side+'"><div class="subject-content-container bubble native"><gv-annotation class="content">'+text+'</gv-annotation></div></div></gv-message-item>':wa?'<div class="native"><div data-pre-plain-text="user"><span class="selectable-text" dir="auto">'+text+'</span></div></div>':pof?'<div class="native"><p>'+text+'</p></div>':'<div class="native"><div class="message-text" dir="auto">'+text+'</div></div>';
 return '<li role="row" class="'+side+(wa?' message-'+side.slice(0,side==='incoming'?2:3):'')+'">'+body+'</li>';
 };
 const editor=gv?'<gv-message-entry><textarea class="cdk-textarea-autosize message-input" placeholder="Message" id="entry"></textarea></gv-message-entry>':wa||ig||site.includes('facebook')||site.includes('messenger')?'<div role="textbox" contenteditable="true" aria-label="Message" id="entry"></div>':'<textarea placeholder="Message" id="entry"></textarea>';
 const tags=gv?'gv-message-list':'ul';
 if(contextTest)return layout(site).replace(row('incoming','See you tomorrow')+row('outgoing','Sounds good'),
   row('outgoing','Rivers are full')+row('incoming','bank')+row('outgoing','Deposit the money')+row('incoming','bank'));
 return '<!doctype html><meta charset="utf-8"><style>body{font:16px Arial;padding:40px}main{width:770px}li{display:flex;padding:15px}li.outgoing{justify-content:end}.native{width:fit-content;max-width:420px;padding:13px;background:#eee;border-radius:18px}.outgoing .native{background:#1363db}#entry{width:700px;height:45px;border:1px solid}gv-message-item,gv-message-list,gv-message-entry{display:block}</style><div id="app"><div id="side"><div id="pane-side"></div></div><main role="main" id="main"><header><span title="Alex">Alex</span></header><'+tags+(ig?' data-pagelet="IGDMessagesList"':pof?' id="conversation-message-list"':'')+'>'+row('incoming','See you tomorrow')+row('outgoing','Sounds good')+'</'+tags+'><footer>'+editor+(wa?'<button aria-label="Save edit" data-icon="checkmark">✓</button>':'<button aria-label="Send">Send</button>')+'</footer></main></div><script>window.sends=0;document.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.defaultPrevented)sends++});document.querySelector("button").onclick=()=>sends++</script>';
}
// During a real click the site may navigate before the extension's listener
// runs. The old row can still be on screen when sync() adopts a local channel.
async function checkReplyOwner(browser,custom){
 const assert=require('node:assert/strict');
 const origin='https://www.messenger.com',site='www.messenger.com/t/123';
 const key='gm:translate:chat-tr-all-v3:'+origin,previous=store[key],priorFetch=hooks.fetch;
 const defaults={bubble:'hymt',draft:'off',reverse:'off',lang:'en'};
 const chat=JSON.stringify(['partition:',JSON.stringify([origin,'thread','123'])]);
 const provider=custom?'custom:abcdabcd-1234-5678-abcd-123456789abc':'deepseek';
 const profile=custom?{name:'Fixture',key:'fixture',model:'fixture-chat',baseUrl:'https://fixture.example/v1'}:
   {name:'DeepSeek',key:'fixture',model:'deepseek-chat'};
 store[key]={...defaults,livePreview:false,persistCache:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,
   profiles:{[provider]:profile},workbench:{version:1,defaults,chats:{[chat]:{...defaults,bubble:provider}}}};
 const context=await browser.newContext({serviceWorkers:'block'}),external=[],errors=[];
 const html=layout(site).replace('<main ','<main data-thread-id="123" ');
 try{
   await context.route('**/*',route=>route.request().isNavigationRequest()&&route.request().url()===origin+'/t/123'
     ?route.fulfill({contentType:'text/html',body:html}):route.abort());
   hooks.fetch=d=>{
     const host=new URL(d.url).hostname;
     if(host!=='127.0.0.1')external.push(host);
     const content=String(d.body).includes('聊天参谋')?'明天见\n好呀\n几点见':'正常译文';
     const result=host==='translate.googleapis.com'?[[['明天见']]]:{choices:[{message:{content}}]};
     return {status:host==='127.0.0.1'?503:200,url:d.url,headers:{'content-type':'application/json'},
       body:Buffer.from(JSON.stringify(result)).toString('base64')};
   };
   const page=await context.newPage();
   page.setDefaultTimeout(8000);
   page.on('pageerror',e=>errors.push(e.message));
   const session=await context.newCDPSession(page);
   await attach(session,[]);
   await page.goto(origin+'/t/123');
   await require('../fixtures/translation-pane.cjs')(page);
   const lane=page.getByLabel('消息翻译通道',{exact:true});
   assert.equal(await lane.inputValue(),provider);
   await page.waitForFunction(()=>document.querySelectorAll('.ct-row>span').length===2&&
     [...document.querySelectorAll('.ct-row>span')].every(n=>n.textContent==='正常译文'));
   const reply=page.locator('.incoming [aria-label="智能回复"]');
   external.length=0;
   await reply.click();
   await page.locator('#ct-reply .ct-opt').first().waitFor();
   assert.deepEqual(await page.locator('#ct-reply .ct-opt').allTextContents(),['明天见','好呀','几点见']);
   assert.deepEqual(external,[custom?'fixture.example':'api.deepseek.com']);
   if(custom){
     const ui=await require('../fixtures/safe-panel.cjs')(page,session);
     // Same message, same node, different ID before applying the suggestion.
     const choice=page.locator('#ct-reply .ct-opt').first();
     await choice.evaluate(button=>button.addEventListener('click',()=>{
       document.querySelector('.incoming').dataset.messageId='replacement';
     },{capture:true,once:true}));
     await choice.click();
     await page.locator('#ct-toast').filter({hasText:'消息已变化'}).waitFor();
     assert.equal(await page.locator('#ct-reply .ct-opt').count(),0);
     assert.equal((await ui.snapshot()).field.value,'');
     assert.equal(await page.locator('#entry').innerText(),'');
     assert.equal(await page.evaluate(()=>sends),0);
     assert.deepEqual(errors,[]);
     console.log('PASS custom AI generates suggestions but a recycled message cannot apply them');
     return;
   }
   await page.locator('#ct-reply header button').click();
   assert.equal(await page.locator('#ct-reply .ct-opt').count(),0);
   external.length=0;
   await reply.evaluate(button=>button.addEventListener('click',()=>{
     history.replaceState({},'','/t/456');
     document.querySelector('main').dataset.threadId='456';
   },{capture:true,once:true}));
   await reply.click();
   assert.equal(await lane.inputValue(),'hymt');
   await page.waitForFunction(()=>document.querySelector('#ct-reply:not([hidden]) .ct-opt')||
     /消息已变化|聊天已切换|智能回复/.test(document.querySelector('#ct-toast:not([hidden])')?.textContent||''));
   assert.deepEqual(external,[],'reply for the previous chat used an external channel after switching to local');
   assert.equal(await page.locator('#ct-reply').isHidden(),true);
   assert.equal(await page.locator('#entry').innerText(),'');
   assert.equal(await page.evaluate(()=>sends),0);
   assert.deepEqual(errors,[]);
   console.log('PASS AI reply stays with its bubble and service on a same-click local chat switch');
 }finally{
   await context.close();
   hooks.fetch=priorFetch;
   if(previous)store[key]=previous;else delete store[key];
 }
}
(async()=>{
 const b=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER}),failed=[];
 try{
 if(!process.env.ONLY||process.env.ONLY==='reply-ownership')for(const custom of [false,true])await checkReplyOwner(b,custom);
 if(!process.env.ONLY||process.env.ONLY==='held-reply')await require('./held-reply.cjs')(b);
 const web=await b.newPage();
 await web.setContent(['incoming','outgoing'].map(side=>'<div class="msg-row '+side+'"><div class="bubble">Hello<div class="message-translation"><span>你好</span><div class="translation-actions"><button>刷新</button><button>修正</button><button>回复建议</button><button>复制</button></div></div></div></div>').join(''));
 await web.addScriptTag({content:'window.design='+require('../../tools/bubble-design.cjs').toString()});
 const webOK=await web.evaluate(()=>{
   const cfg={bubbleDesign:{mode:1,0:{fill:2,a:'#4643c4',b:'#8845c9'},1:{fill:2,a:'#fffaff',b:'#e8d9ff'}}};
   const designer=window.design(()=>cfg,()=>{},()=>{},true);
   designer.apply();
   return [...document.querySelectorAll('.bubble')].every((bubble,i)=>{
     const row=bubble.querySelector('.message-translation');
     designer.decorate(row,row.querySelector('.translation-actions'),!i,bubble);
     return getComputedStyle(bubble).backgroundImage.includes('gradient')&&row.querySelectorAll('button svg').length===4;
   });
 });
 console.log('Signal Web shared designer',webOK);
 if(!webOK)failed.push('Signal Web');
 await web.close();
 if(!process.env.ONLY||'web.snapchat.com/'.includes(process.env.ONLY)){
   const p=await b.newPage(),url='https://web.snapchat.com/',key='gm:translate:chat-tr-all-v3:https://web.snapchat.com';
   const assert=require('node:assert/strict'),requests=[];
   store[key]={lang:'en',bubble:'off',draft:'off',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   hooks.fetch=async d=>{
     if(!d.url.startsWith('http://127.0.0.1:'))requests.push(d.url);
     return {status:503,url:d.url,headers:{},body:''};
   };
   try{
     const html='<!doctype html><meta charset="utf-8"><style>main,textarea{width:640px}#history{height:320px;overflow:auto}#history>div{margin-left:auto;width:100px;min-height:25px;background:#eef;border-radius:8px}</style>'+
       '<main id="main" data-conversation-id="test"><div id="history" role="log">'+
       '<div>Ordinary English</div>'.repeat(150)+'</div><footer><textarea placeholder="Message" aria-label="Message"></textarea></footer></main>';
     await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:html}):r.abort());
     await attach(await p.context().newCDPSession(p),[]);
     await p.goto(url);
     await p.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
     const warning=p.locator('#history [data-bt-han-warning]');
     const change=text=>p.locator('#history>div').first().evaluate((n,value)=>n.firstChild.data=value,text);
     await change('好');
     await warning.waitFor({timeout:8000});
     await change('OK');
     await warning.waitFor({state:'detached',timeout:8000});
     await change('中文');
     await warning.waitFor({timeout:8000});
     assert.deepEqual(requests,[]);
     console.log('PASS flat history warning, single Han and recycled messages with translation off');
   }finally{await p.close();delete store[key];}
 }
 for(const site of ['www.pof.com/inbox','voice.google.com/u/0/messages?itemId=demo']){
   if(process.env.ONLY&&!site.includes(process.env.ONLY))continue;
   const p=await b.newPage(),url='https://'+site,key='gm:translate:chat-tr-all-v3:'+new URL(url).origin;
   const assert=require('node:assert/strict');
   store[key]={lang:'en',bubble:'off',draft:'off',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   try{
     const html=layout(site).replace(/<\/(ul|gv-message-list)>/,'<li>History</li>'.repeat(140)+'</$1>');
     await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:html}):r.abort());
     await attach(await p.context().newCDPSession(p),[]);
     await p.goto(url);
     await p.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
     const body=p.locator('li.outgoing .native :is(p,gv-annotation)').first();
     const warning=p.locator('li.outgoing [data-bt-han-warning]');
     await body.scrollIntoViewIfNeeded();
     await body.evaluate(n=>n.firstChild.data='普通中文');
     await warning.waitFor({timeout:8000});
     await body.evaluate(n=>n.firstChild.data='English');
     await warning.waitFor({state:'detached',timeout:8000});
     await body.evaluate(n=>n.firstChild.data='𠀀测试');
     await warning.waitFor({timeout:8000});
     assert.equal(await warning.count(),1);
     await body.evaluate(n=>n.firstChild.data='Emoji');
     await warning.waitFor({state:'detached',timeout:8000});
     await body.evaluate(n=>{
       const img=document.createElement('img');
       img.className='emoji';img.width=16;img.height=16;img.alt='中文';
       n.append(img);
     });
     await warning.waitFor({timeout:8000});
     await body.evaluate(n=>n.querySelector('img').remove());
     await warning.waitFor({state:'detached',timeout:8000});
     await body.evaluate(async n=>{
       const canvas=document.createElement('canvas');
       canvas.width=canvas.height=16;
       const img=new Image(16,16);
       img.className='emoji';img.alt='中文';img.src=canvas.toDataURL();
       await img.decode();
       n.append(img);
     });
     await warning.waitFor({timeout:8000});
     assert.equal(await p.evaluate(()=>sends),0);
     console.log('PASS long history warning after row reuse',site);
   }finally{await p.close();delete store[key];}
 }
 if(!process.env.ONLY||'web.whatsapp.com/'.includes(process.env.ONLY)){
   const p=await b.newPage(),url='https://web.whatsapp.com/',key='gm:translate:chat-tr-all-v3:https://web.whatsapp.com';
   const assert=require('node:assert/strict'),requests=[];
   store[key]={lang:'en',bubble:'off',draft:'off',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   hooks.fetch=async d=>{
     if(!d.url.startsWith('http://127.0.0.1:'))requests.push(d.url);
     return {status:503,url:d.url,headers:{},body:''};
   };
   try{
     const html=layout('web.whatsapp.com/').replace('See you tomorrow','对方发的中文').replace('Sounds good','好');
     await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:html}):r.abort());
     await attach(await p.context().newCDPSession(p),[]);
     await p.goto(url);
     // The warning must identify the affected outgoing message even when
     // translation is off. Don't imply a manual override or flag the sender.
     const warning=p.locator('li.outgoing [data-bt-han-warning]');
     await warning.waitFor({timeout:8000});
     assert.equal(await p.locator('[data-bt-han-warning]').count(),1);
     assert.match(await warning.innerText(),/这条消息的原文含中文.*撤回/);
     assert.doesNotMatch(await warning.innerText(),/放中文/);
     assert.equal(await p.locator('li.incoming .ct-row').count(),0);
     assert.deepEqual(requests,[]);
   }finally{await p.close();delete store[key];}
 }
 if(!process.env.ONLY||'web.whatsapp.com/'.includes(process.env.ONLY))for(const echo of [
   'Me: 你好\nThem: 你好','# Earlier messages (for understanding only; do not translate or output them)\nprior marker\n\n你好'
 ]){
   const p=await b.newPage(),url='https://web.whatsapp.com/',key='gm:translate:chat-tr-all-v3:https://web.whatsapp.com';
   const assert=require('node:assert/strict'),calls=[];
   store[key]={profiles:{deepseek:{name:'DeepSeek',key:'demo',model:'deepseek-chat'}},bubble:'deepseek',draft:'off',reverse:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
   hooks.fetch=async d=>{
     const body=String(d.body),bank=body.includes('bank');
     if(bank)calls.push(body);
     const content=body.includes('Deposit')?'银行':bank?(body.includes('Rivers')?echo:'河岸'):'河流';
     return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify({choices:[{message:{content}}]})).toString('base64')};
   };
   try{
     await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:layout('web.whatsapp.com/',true)}):r.abort());
     await attach(await p.context().newCDPSession(p),[]);
     await p.goto(url);
     const rows=p.locator('li.incoming .ct-row>span');
     const check=async()=>{
       await rows.first().filter({hasText:'未使用上下文'}).waitFor({timeout:8000});
       await rows.last().filter({hasText:'银行'}).waitFor({timeout:8000});
       assert.deepEqual(await rows.allTextContents(),['河岸 · 本次译文未使用上下文','银行']);
     };
     await check();
     const before=calls.length;
     await p.locator('li.incoming').first().evaluate(n=>{const copy=n.cloneNode(true);copy.querySelector('.ct-row').remove();n.replaceWith(copy);});
     await check();
     assert.equal(calls.length,before);
   }finally{await p.close();delete store[key];}
 }
 for(const provider of ['deepl','edge'])for(const site of sites){
 if(process.env.ONLY&&!site.includes(process.env.ONLY))continue;
 const url='https://'+site,p=await b.newPage({viewport:{width:1280,height:850}});
 p.setDefaultTimeout(4000);
 const err=[],calls=[];
 p.on('pageerror',e=>err.push(e.message));
 store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={profiles:{deepl:{name:'DeepL',key:'demo:fx'}},bubble:provider,draft:provider,reverse:'off',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,bubbleDesign:{mode:1,0:{fill:2,a:'#4643c4',b:'#8845c9'},1:{fill:2,a:'#fffaff',b:'#e8d9ff'}}};
 hooks.fetch=async d=>{
 const body=String(d.body);calls.push(d.url);
 return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify(d.url.includes('deepl.com')?{translations:[{text:body.includes('明天')?'See you tomorrow':'中文译文'}]}:[{translations:[{text:body.includes('明天')?'See you tomorrow':'中文译文',to:body.includes('明天')?'en':'zh-Hans'}]}])).toString('base64')};
 };
 try{
 await p.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:layout(site)}):r.abort());
 const session=await p.context().newCDPSession(p),ime=[];
 hooks.imeState=data=>ime.push(data);
 await attach(session,[]);
 await p.goto(url);
 // 译文行先占位，两个方向的翻译分别返回。等正文和操作栏都完成再取样。
 await p.waitForFunction(()=>{
   const rows=[...document.querySelectorAll('.ct-row')];
   return rows.length===2&&rows.every(row=>row.querySelector(':scope > span')?.innerText.includes('中文译文'))
     &&document.querySelectorAll('.bt-ops button svg').length===5;
 },null,{timeout:4100});
 const report=await p.evaluate(()=>{
 const bubbles=[...document.querySelectorAll('.native')];
 return {rail:!!document.querySelector('#bt-rail'),translated:document.querySelectorAll('.ct-row').length===2&&[...document.querySelectorAll('.ct-row>span')].every(s=>s.innerText.includes('中文译文')),paint:bubbles.every((n,i)=>getComputedStyle(n).backgroundImage.includes('gradient')&&n.dataset.btPaint===(i?'out':'in')),icons:document.querySelectorAll('.bt-ops button svg').length===5};
 });
 const supportsImages=!site.includes('pof.');
 for(const id of ['phoneShot','media','crm']){
   report[id]=(await p.locator('#bt-rail [data-bt-action="'+id+'"]').count())===(supportsImages?1:0);
 }
 report.shotPin=(await p.locator('#bt-more-tools [aria-label="固定截屏"]').count())===(supportsImages?1:0);
 const editor=p.locator('#entry');
 const panel=await p.locator('#bt-safe-composer').isVisible()?await require('../fixtures/safe-panel.cjs')(p,session,true):null;
 const composingText=async text=>{if(!panel)return editor.evaluate((n,text)=>n===document.activeElement&&(n.value||n.innerText).includes(text),text);
   const {field}=await panel.snapshot();return field.focused&&field.value.includes(text);};
 if(provider==='deepl'){
   await p.evaluate(()=>{
     window.signals=[];
     window.chat='123@lid';
     window.require=name=>({
       WAWebChatCollection:{ChatCollection:{getActive:()=>({id:{_serialized:window.chat}})}},
       WAWebChatStateBridge:{sendChatStateComposing:id=>signals.push('on:'+id._serialized),
         sendChatStatePaused:id=>signals.push('off:'+id._serialized)}
     })[name];
     document.querySelector('#entry').addEventListener('input',()=>signals.push('input'));
     document.querySelector('main').dataset.threadId='first';
   });
   const clock=p.locator('#bt-reply-clock');
   await p.locator('#bt-rail [data-bt-action="replyClock"]').click();
   await clock.getByText('开始',{exact:true}).click();
   const wa=site.includes('whatsapp');
   await p.evaluate(()=>{window.chat='456@lid';document.querySelector('main').dataset.threadId='second';});
   await p.waitForTimeout(2350);
   const switched=await clock.isHidden();
   await p.evaluate(()=>{window.chat='123@lid';document.querySelector('main').dataset.threadId='first';});
   await clock.getByText('关闭',{exact:true}).click();
   const events=await p.evaluate(()=>window.signals);
   report.typing=switched&&JSON.stringify(events)===JSON.stringify(wa?['on:123@lid','on:123@lid','off:123@lid']:['input'])&&
     await editor.evaluate(n=>!(n.value||n.innerText))&&await p.evaluate(()=>sends===0);
   if(!report.typing)console.log('typing events',events);
   await p.evaluate(()=>{delete document.querySelector('main').dataset.threadId;});
   if(panel)await panel.click('field');else await editor.focus();
   await session.send('Input.imeSetComposition',{text:'ming',selectionStart:4,selectionEnd:4});
   await p.waitForTimeout(450);
   const held=await composingText('ming');
   await session.send('Input.insertText',{text:'明'});
   for(let n=0;n<30&&ime.length<2;n++)await p.waitForTimeout(50);
   // Separate the user's next Enter from the 80 ms candidate-commit guard.
   await p.waitForTimeout(120);
   report.ime=held&&JSON.stringify(ime)==='[{"active":true},{"active":false}]'&&await composingText('明');
 }
 if(panel){
   // 两条译文撑高历史区后，旧坐标仍可能在安全框内，等真正点击时却已落在消息行上。
   // 同一帧核对原生框及安全框位置，不能只检查 Shadow DOM 内的命中。
   await panel.until(({field:f})=>{
     const b=f.nativeRect;
     return b && f.visible && f.clickable && f.x>=b.left && f.x<b.right && f.y>=b.top && f.y<b.bottom;
   });
   await panel.fill('field','明天见');await p.keyboard.press('Enter');
   await panel.until(s=>s.field.value==='See you tomorrow');
   report.translateInput=await editor.evaluate(n=>!(n.value||n.innerText));
 }else{
 await editor.fill('明天见');await editor.press('Enter');
 await p.waitForFunction(()=>{const n=document.querySelector('#entry');return (n.value||n.innerText).includes('See you tomorrow')},null,{timeout:3500}).catch(()=>{});
 report.translateInput=await editor.evaluate(n=>(n.value||n.innerText).includes('See you tomorrow'));

 }
 if(provider==='deepl'&&site.includes('whatsapp')){
   await p.getByText(/^已替换/).first().waitFor();
   await p.locator('#bt-rail [data-bt-action="more"]').click();
   await p.locator('#bt-more-tools').getByText('术语',{exact:true}).click();
   await p.getByText('修订记忆',{exact:true}).click();
   await p.locator('[aria-label="人工修订译文"]').fill('See you later');
   await p.getByText('保存修订并应用',{exact:true}).click();
   await p.getByText('修订已记住并填入草稿，请核对后发送',{exact:true}).waitFor();
   await p.waitForFunction(()=>document.querySelector('#entry').innerText==='See you later');
   report.appliedDraft=await p.locator('.bp-head').isHidden()&&await p.evaluate(()=>sends===0);
 }
 if(provider==='edge'&&site.includes('whatsapp')){
   const row=p.locator('.incoming .ct-row');
   await require('../fixtures/translation-pane.cjs')(p);
   await p.locator('select[aria-label="发送语言"]').selectOption('it',{force:true});
   await row.hover();
   await p.locator('[aria-label="修正并记住"]').first().click();
   await p.locator('[aria-label="人工修订译文"]').fill('明天再见');
   await p.getByText('保存修订并应用',{exact:true}).click();
   await p.getByText(/修订已记住|消息已变化|修订保存失败/).first().waitFor();
   report.correctAfterSettings=await row.evaluate(n=>n.innerText.includes('明天再见'));
   await p.getByText('忘记这条修订',{exact:true}).click();
   await row.filter({hasText:'中文译文'}).waitFor();
   report.forgotCorrection=await p.getByText('当前聊天已保存 0 条',{exact:true}).isVisible();
   await p.locator('.bp-head').getByText('关闭',{exact:true}).click();
   await row.hover();
   await p.locator('[aria-label="修正并记住"]').first().click();
   await p.locator('[aria-label="人工修订译文"]').fill('不可写入其他消息');
   await p.locator('.incoming').evaluate(n=>n.dataset.id='replacement');
   await p.getByText('保存修订并应用',{exact:true}).click();
   await p.locator('.bp-status').filter({hasText:'消息已变化，请重新打开修订'}).waitFor();
   report.replacedBubbleBlocked=await row.evaluate(n=>!n.innerText.includes('不可写入其他消息'));
 }
 report.block=await p.evaluate(()=>sends===0);
 if(provider==='deepl'&&site.includes('whatsapp')){
   await p.evaluate(()=>{
     window.sentTexts=[];
     const record=()=>sentTexts.push(document.querySelector('#entry').innerText);
     document.querySelector('footer button').addEventListener('click',record);
     document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.defaultPrevented)record();});
   });
   await editor.press('Enter');
   await p.waitForFunction(()=>sends>0);
   report.sentCorrection=await p.evaluate(()=>sends===1&&sentTexts.length===1&&sentTexts[0]==='See you later');
 }
 report.clean=err.length===0;
 report.route=provider==='deepl'?calls.filter(u=>u.includes('api-free.deepl.com/v2/translate')).length>=3:!calls.some(u=>u.includes('deepl.com'));
 if(provider==='edge'){
   const requests=()=>calls.filter(u=>u.includes('edge.microsoft.com')).length;
   const before=requests();
   await p.locator('li.outgoing').evaluate(n=>{
     const source=n.querySelector('.native .content,.native .selectable-text,.native p,.native .message-text');
     source.firstChild.nodeValue='hello 王';
   });
   const warning=p.locator('li.outgoing [data-bt-han-warning] strong');
   await warning.waitFor();
   report.warning=await warning.evaluate(n=>getComputedStyle(n).color==='rgb(180, 35, 24)'&&n.innerText==='⚠ 这条消息的原文含中文，请核对，必要时尽快撤回');
   report.noLeakTranslation=requests()===before&&await p.locator('li.outgoing .ct-actions').count()===0;
   await p.locator('li.outgoing').evaluate(n=>{
     const source=n.querySelector('.native .content,.native .selectable-text,.native p,.native .message-text');
     source.firstChild.nodeValue='Goodbye';
   });
   await p.locator('li.outgoing .ct-row>span').filter({hasText:'中文译文'}).waitFor();
   report.restoredTranslation=await warning.count()===0;
 }
 if(Object.values(report).includes(false))console.log(calls,await p.locator('main').evaluate(n=>[n.innerText.slice(0,140),n.querySelector('li').outerHTML.slice(0,330),n.offsetWidth]));
 console.log(provider,site,JSON.stringify(report),err.join(','));
 if(Object.values(report).includes(false))failed.push(site);
 }catch(e){console.log(site,e.message.slice(0,160));failed.push(site)}finally{await p.close()}
 }}finally{await b.close()}
 if(failed.length)process.exitCode=1;
})()
