import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const load=file=>import(pathToFileURL(path.resolve(process.argv[2],file)));
const {translate,looksLikeAnswer}=await load('src/translation-service.js');
const {uiError}=await load('public/ui-errors.js');
const input={provider:'openai',model:'gpt-4o-mini',key:'mock',to:'en',text:'我当然想在这里长期发展。这里有很多机会，我也想多留点时间陪家人。明年有机会的话我们可以一起去旅行。',context:['prior message marker']};
const english='Of course I want to stay here long term. There are many opportunities here, and I want more time with my family. We could travel together next year if we get the chance.';
const reply=t=>Response.json({choices:[{message:{content:t}}]});
let calls=0;
assert.equal(await translate(input,async()=>{calls++;return reply(english)}),english);
assert.equal(calls,1);
assert.equal(looksLikeAnswer('Of course I can help you translate that.',input.text),true);
assert.equal(looksLikeAnswer('Of course I can go tomorrow.','你什么时候来？'),true);
const bad='Sure, here is the translation';
let errors=0;
await assert.rejects(translate(input,async(url,options)=>{
    if(++errors===2)assert.ok(!options.body.includes('prior message marker'));
    return reply(bad);
}),e=>{const toast=uiError('翻译失败，原文保留：'+e.message);
    assert.match(toast,/翻译/);assert.doesNotMatch(toast,/桌面端/);return true});
assert.equal(errors,2);
let attempts=0;
await assert.rejects(translate(input,async()=>{if(++attempts===2)throw new TypeError('network');return reply(bad)}),/翻译重试失败/);
console.log('PASS Signal Web opener, genuine answers, isolated strict retry, failure reason and toast');

// Exercise the assembled Signal code, including the workbench patches applied during packaging.
import fs from 'node:fs';
import vm from 'node:vm';
const ui=fs.readFileSync(path.resolve(process.argv[2],'public/workspace-tools.js'),'utf8');
// Exercise both the correction variant and the IndexedDB/in-flight request variant.
const variants=ui.match(/JSON\.stringify\(\[provider,profile\.model[^\n]+?\]\)(?=;|,k=)/g);
assert.equal(variants.length,2);
for(const code of variants){
  const variant=(lane,context,mode='translate')=>vm.runInNewContext(code,{
    provider:'openai',profile:{model:'demo'},prompt:'',lane,context,mode,
    configSignatureParts:()=>[],isCustomProvider:()=>false,contextSignature:JSON.stringify
  });
  assert.equal(variant('bubble',['a']),variant('bubble',['b']));
  assert.notEqual(variant('draft',['a']),variant('draft',['b']));
  assert.notEqual(variant('bubble',['a'],'reply'),variant('bubble',['b'],'reply'));
}
const {isSameDraft}=await load('public/translation-cache.js');
const {chineseProblem}=await load('public/han-guard.js');
const draftCode=ui.slice(ui.indexOf('let draftRequest=0;'),ui.indexOf('let candidateEnter = false;'));
const guards=ui.slice(ui.indexOf('function modalBlocks('),ui.indexOf('function cacheDescriptor('));
for (const change of ['normal','room','quote','edit','modal','han','timeout']) {
  const state={activeId:'first',replyTo:{messageId:'a'}}, editor={value:'原始草稿',isConnected:true};
  let resolve, timer, modal=false, written='';
  const sandbox={state,input:editor,epoch:1,configRev:1,busy:false,composing:false,imeUntil:0,draftStatus:{},
    cfg:{draft:'google',profiles:{google:{name:'Google'}},lang:'en',reverse:'off'},
    snap:()=>({id:state.activeId,text:editor.value,epoch:1}),isSameDraft,chineseProblem,
    isAIProvider:()=>false,nativeVariant:()=>'',updateUndo(){},needsReview:()=>false,shortcutEnabled:()=>false,
    translateText:()=>new Promise(done=>{resolve=done;}),writeDraft:value=>{written=editor.value=value;},
    document:{querySelectorAll:()=>modal?[{contains:()=>false,closest:()=>null,getClientRects:()=>[1]}]:[]},
    getComputedStyle:()=>({visibility:'visible'}),setTimeout:fn=>{timer=fn;},clearTimeout(){}};
  const job=vm.runInNewContext(guards+'\n'+draftCode+'\ntranslateDraft()',sandbox);
  if(change==='room')state.activeId='second';
  if(change==='quote')state.replyTo=null;
  if(change==='edit')editor.value='新草稿';
  if(change==='modal')modal=true;
  if(change==='timeout')timer();
  resolve(change==='han'?'Hello 残留':'Hello');
  await job;
  assert.equal(written,change==='normal'?'Hello':'',change);
}
console.log('PASS Signal draft, room, reply, typing, modal, Han and timeout guards');

// Drive the packaged input and caption handlers with a deterministic clock.
const gateCode=ui.slice(ui.indexOf('function protectCaption('),ui.indexOf(' const sending=signalInputGate();'));
function control(value=''){
  const handlers={};
  return {value,isConnected:true,closest(){return null;},
    addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    async fire(type,options={}){
      const e={type,key:'Enter',isTrusted:true,preventDefault(){this.prevented=true;},
        stopImmediatePropagation(){this.stopped=true;},...options};
      for(const fn of handlers[type]||[])await fn(e);
      return e;
    }};
}
{
  const state={activeId:'room',replyTo:{messageId:'A'}};
  const input=control('Hello'),button=control(),document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
  let now=1000,translated=0,sent=0,timeout;
  const sandbox={state,input,document,Date:{now:()=>now},configRev:1,confirmed:null,busy:false,composing:false,
    imeUntil:0,applyingDraft:false,draftRequest:0,draftStatus:{},cfg:{draft:'edge',lang:'en'},
    productivity:{isOpen:()=>false},reviewGuard:()=>false,shortcutEnabled:()=>false,toast(){},
    setTimeout(fn){timeout=fn;},clearTimeout(){},chineseProblem,isSameDraft,
    snap:()=>({text:input.value,id:state.activeId,epoch:1}),
    translateDraft(){translated++;},translateText:async()=> 'Caption',
    sendPressed(e){if(gate.authorize(e)&&!gate.beforeSend())sent++;}};
  const gate=vm.runInNewContext(guards+'\n'+gateCode+'\nsignalInputGate()',sandbox);
  const approve=()=>{sandbox.confirmed={...sandbox.snap(),rev:1,safe:vm.runInNewContext('signalScope(state,input)',sandbox)};};
  const click={type:'click',detail:1,isTrusted:true,currentTarget:button};
  await input.fire('keydown');
  await input.fire('keyup');
  assert.equal(translated,1);
  assert.equal(sent,0);
  assert.equal(gate.authorize(click),false,'raw foreign text');
  approve();
  assert.ok(gate.authorize(click));now+=301;
  assert.ok(gate.beforeSend(),'expired');
  approve();assert.ok(gate.authorize(click));
  state.replyTo={messageId:'B'};
  assert.ok(gate.beforeSend(),'reply changed');
  approve();assert.ok(gate.authorize(click));
  assert.equal(gate.beforeSend(),false);assert.ok(gate.beforeSend(),'one shot');
  approve();now+=500;
  await input.fire('keydown');timeout();await input.fire('keyup');
  assert.equal(sent,0,'long hold');
  approve();now+=500;
  await input.fire('keydown');await input.fire('keydown',{repeat:true});await input.fire('keyup');
  assert.equal(sent,0,'repeated Enter');
  approve();now+=500;
  await input.fire('keydown');await input.fire('keyup');
  const queued=timeout;
  await input.fire('keydown');await input.fire('keyup');queued();
  assert.equal(sent,0,'double Enter on translated text');
  approve();now+=500;
  await input.fire('keydown');await input.fire('keyup');await input.fire('keyup');
  timeout();
  assert.equal(sent,1,'paired key only');
  approve();await input.fire('input');assert.equal(gate.authorize(click),false);
  assert.ok((await input.fire('beforeinput',{inputType:'insertParagraph'})).stopped);
  for(const type of ['keydown','keypress','keyup'])for(const ime of [{isComposing:true},{keyCode:229}]){
    const event=await input.fire(type,ime);
    assert.ok(!event.stopped&&!event.prevented);
  }
  for(const type of ['keydown','keypress','keyup'])
    assert.ok(!(await input.fire(type,{shiftKey:true})).stopped);
  assert.ok(!(await input.fire('beforeinput',{inputType:'insertLineBreak'})).stopped);
  const caption=control('说明');
  sandbox.caption=caption;sandbox.button=button;
  const release=vm.runInNewContext('protectCaption(caption,[button])',sandbox);
  assert.equal(release(click),false);
  for(const type of ['keydown','keypress','keyup'])for(const gesture of [{isComposing:true},{keyCode:229},{shiftKey:true}])
    assert.ok(!(await caption.fire(type,gesture)).stopped);
  assert.ok(!(await caption.fire('beforeinput',{inputType:'insertLineBreak'})).stopped);
  await caption.fire('keydown');assert.equal(caption.value,'Caption');
  assert.ok(release(click));assert.equal(release(click),false);
  now+=500;await caption.fire('keydown');state.replyTo=null;
  assert.equal(release(click),false);
}
console.log('PASS Signal Web single-use, expiry, keyup, held keys, IME, GIF caption and reply');

// Use the packaged gesture, review and native queue code. Observe only the
// final send calls so that a suppressed toast cannot look like a safe send.
const app=fs.readFileSync(path.resolve(process.argv[2],'public/app.js'),'utf8');
const statusCode=app.slice(app.indexOf('let statusRevision='),app.indexOf('// ---------- reactions ----------'))+
  app.slice(app.indexOf('function setStatus('),app.indexOf('let toastTimer'));
for(const late of ['ready','disconnected','error']){
  let resolve,reject;
  const sandbox={state:{},typingReady:false,liveSync492:null,$:()=>({}),
    renderThreadSubtitle(){},renderConversations(){},api:()=>new Promise((yes,no)=>{resolve=yes;reject=no;})};
  vm.runInNewContext(statusCode,sandbox);
  const pending=sandbox.loadStatus();
  sandbox.setStatus('ready',{state:late==='ready'?'offline':'online'});
  if(late==='error')reject(Error('stale fetch'));
  else resolve({status:late,desktop:{state:'online'}});
  await pending;
  assert.equal(sandbox.typingReady,late!=='ready','late '+late);
  const retry=sandbox.loadStatus();
  resolve({status:'ready',desktop:{state:'online'}});
  await retry;
  assert.equal(sandbox.typingReady,true);
}
console.log('PASS Signal Web late status, disconnection and recovery');
const manual=app.slice(app.indexOf('let reviewingManual = false;'),app.indexOf('async function sendMessage(review)'));
for(const change of ['normal','cancel','synthetic','repeat','room','input','ime','background','attachment','quote','enter','offline','unready','transport','drop','unknown']){
  const input=Object.assign(new EventTarget(),{value:'你好',isConnected:true});
  const document=Object.assign(new EventTarget(),{hidden:false});
  const state={activeId:'a',conversations:[{id:'a'}],pendingAttachments:[]};
  const event={type:change==='enter'?'keydown':'click',detail:1,isTrusted:change!=='synthetic',repeat:change==='repeat'};
  let sent=0,dialogs=0;
  const tools={authorize:()=>false,manualReady:()=>true,chineseAllowed:()=>true};
  const sandbox={document,state,event,workspaceTools:change==='unready'?null:tools,openToken:1,typingReady:change!=='offline',
    liveSync492:{snapshot:()=>({transport:change==='transport' || change==='drop'&&dialogs?'connecting':'open',
      status:'ready',desktop:change==='unknown'?'unknown':'online'})},
    $:()=>input,chineseProblem,toast(){},requireSendTarget:()=>true,parseFormatting:text=>({text}),
    window:{confirm(){dialogs++;return change!=='cancel';}},
    async api(){
      if(change==='room')state.activeId='b';
      if(change==='input')input.dispatchEvent(new Event('input'));
      if(change==='ime')input.dispatchEvent(new Event('compositionstart'));
      if(change==='background')document.dispatchEvent(new Event('visibilitychange'));
      if(change==='attachment')state.pendingAttachments.push({});
      if(change==='quote')state.replyTo={messageId:'other'};
      return {token:'once'};
    },
    sendMessage(review){if(review?.token==='once')sent++;}};
  await vm.runInNewContext(manual+'\nhandleSendGesture(event)',sandbox);
  assert.equal(sent,change==='normal'?1:0,change);
  assert.equal(dialogs,['synthetic','repeat','enter','offline','unready','transport','unknown'].includes(change)?0:1,change);
}
const {outgoingChineseProblem}=await load('public/han-guard.js');
const {createSendConfirmation}=await load('src/send-confirmation.js');
const queue=createSendConfirmation({},outgoingChineseProblem);
let queued=0;
const conversation={id:'a',enqueueMessageForSend(){queued++;return {id:'m',conversationId:'a'};}};
for(const payload of [{body:'hello 中文'},{body:'𠀀'},{body:'OK。'},{preview:[{title:'中文'}]},
  {attachments:[{caption:'中文'}]},{attachments:[{fileName:'中文.pdf'}]}]){
  assert.equal((await queue(conversation,'a',payload,true)).code,'blocked-chinese');
}
assert.equal(queued,0);
assert.ok((await queue(conversation,'a',{body:'Hello',quote:{text:'中文'}})).ok);
assert.equal(queued,1);
console.log('PASS Signal Web explicit review, cancellation and native outgoing checks');

const panelStyle=fs.readFileSync(path.resolve(process.argv[2],'public/glass-theme.css'),'utf8');
assert.match(ui,/querySelector\('#conversationView > \.thread-header'\)\.after\(bar\)/);
assert.match(ui,/el\('dialog',undefined,document.body\)/);
assert.match(ui,/createProductivityTools\(\{parent:panels.dialog/);
assert.match(ui,/btDesign.panel\(panels.appearance/);
assert.doesNotMatch(ui,/bar.after\(settings\)|appearance=el\('details',undefined,bar\)/);
assert.match(panelStyle,/#signalTranslationPanel\s*\{\s*position: fixed/);
assert.match(panelStyle,/width: min\(360px, calc\(100vw - 32px\)\)/);
assert.match(panelStyle,/\.settings-heading > button,[^{}]+\{[^}]*height: 28px;[^}]*font-size: 12px;/);
console.log('PASS Signal translation bar and independent panel layout');
