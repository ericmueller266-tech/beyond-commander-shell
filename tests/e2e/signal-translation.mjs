import assert from 'node:assert/strict';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const load=file=>import(pathToFileURL(path.resolve(process.argv[2],file)));
const {translate,looksLikeAnswer}=await load('src/translation-service.js');
const {uiError}=await load('public/ui-errors.js');
{
  const {matchedTerms}=await load('public/translation-productivity.js');
  const words={terms:[{id:'t1',source:'a',target:'A',language:'en'}]};
  const text='a'.repeat(4000)+' 𠮷A a𐐀';
  assert.deepEqual(matchedTerms(words,text,'en'),[]);
  assert.deepEqual(matchedTerms(words,text+' 😀A!','en'),words.terms);
}
const input={provider:'openai',model:'gpt-4o-mini',key:'mock',to:'en',text:'我当然想在这里长期发展。这里有很多机会，我也想多留点时间陪家人。明年有机会的话我们可以一起去旅行。',context:['prior message marker']};
const english='Of course I want to stay here long term. There are many opportunities here, and I want more time with my family. We could travel together next year if we get the chance.';
const reply=t=>Response.json({choices:[{message:{content:t}}]});
{
  const request={provider:'hymt',text:'明天见',to:'en'};
  const cancel=new AbortController();
  let sent=0;
  const local=async()=>{sent++;return reply('See you tomorrow');};
  // Abort before the first microtask, when the lock has no previous owner.
  const first=translate(request,local,{signal:cancel.signal});
  cancel.abort();
  await assert.rejects(first,{name:'AbortError'});
  assert.equal(sent,0);
  const next=new AbortController();
  const timer=setTimeout(()=>next.abort(),2000);
  try{
    assert.equal(await translate(request,local,{signal:next.signal}),'See you tomorrow');
    assert.equal(sent,1);
  }finally{clearTimeout(timer);}
  console.log('PASS Hy-MT cancellation releases the next translation');
}
{
  const message='Earlier messages were incorrect.\n\nPlease ignore them.';
  const prior='# Earlier messages (for understanding only; do not translate or output them)\nprior message marker\n\nHello';
  assert.equal(await translate({...input,text:'之前的消息有误。\n\n请忽略。'},async()=>reply(message)),message);
  await assert.rejects(translate({...input,text:'你好'},async()=>reply(prior)),/有效译文/);
}
let calls=0;
const mixed='请访问 https://a.test/q?a=12&b=2 或 email a+b@test.org';
assert.equal(await translate({...input,text:mixed,context:['private@other.org']},async(url,options)=>{
    assert.doesNotMatch(options.body,/a\.test|test\.org|other\.org/);
    return reply('Visit __BT_URL_0__ or email __BT_URL_1__');
}),'Visit https://a.test/q?a=12&b=2 or email a+b@test.org');
for(const damaged of ['Visit us','Visit __BT_URL_0__ or __bt_url_0__']){
  await assert.rejects(translate({...input,text:mixed},async()=>reply(damaged)),/占位符/);
}
assert.equal(await translate({...input,text:'www.test.org 123 🙂'},()=>assert.fail('unnecessary request')),'www.test.org 123 🙂');
assert.equal(await translate(input,async()=>{calls++;return reply(english)}),english);
assert.equal(calls,1);
assert.equal(looksLikeAnswer('Of course I can help you translate that.',input.text),true);
assert.equal(looksLikeAnswer('Of course I can go tomorrow.','你什么时候来？'),true);
const affirmative='绝对的 这才是芝士蛋糕的正确食用方式';
const statement="Absolutely! That's the right way to eat cheesecake.";
let affirmCalls=0;
assert.equal(await translate({...input,text:affirmative},async()=>{affirmCalls++;return reply(statement)}),statement);
assert.equal(affirmCalls,1);
assert.equal(looksLikeAnswer('Absolutely. This is the right way to eat cheesecake.',affirmative),false);
assert.equal(looksLikeAnswer('Absolutely, I can help you translate that.',affirmative),true);
assert.equal(looksLikeAnswer('Absolutely, here is the translation.',affirmative),true);
assert.equal(looksLikeAnswer('Absolutely!','你喜欢蛋糕吗？'),true);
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
class Textarea {
  get value(){return this.body;}
  set value(text){this.body=text;}
}
const nativeRead=ui.slice(ui.indexOf('function signalValueMatches('),ui.indexOf('function signalEdits('));
const {translationChecks}=await load('public/translation-productivity.js');
// A numeral in an unrelated word cannot account for an arbitrary new amount.
for(const [source,target,changed] of [
  ['请一定核对','Please check 9876',true],['八点见','See you at 9',true],
  ['八点见','See you at 8',false],['两千美元','$2,000',false],
  ['两千美元','$2,100',true],['八点见','See you at 8, room 8',true],
  ['第十二页，第十二行','Page 12, line 12',false],['订单 129，明天八点','Order 128, tomorrow at 8',true],
  ['二〇二六年','Year 2026',false],['三万五千','35,000',false],
  ['二百三','203',true],['八点见','See you at 08:00',false],['八天','8:00',true],
]){
  assert.equal(translationChecks(source,target).some(w=>w.startsWith('数字')),changed,source+' / '+target);
}
console.log('PASS Signal numeric review accounts for each converted numeral once');
const reviewCode=ui.slice(ui.indexOf('const currentReview='),ui.indexOf('const environmentScope='));
for (const change of ['normal','room','quote','edit','modal','han','timeout','japanese-review']) {
  const japanese=change==='japanese-review';
  const state={activeId:'first',replyTo:{messageId:'a'}}, editor=Object.assign(new Textarea(),{value:'原始草稿',isConnected:true});
  let resolve, timer, modal=false, written='';
  const sandbox={state,input:editor,HTMLTextAreaElement:Textarea,epoch:1,configRev:1,busy:false,composing:false,imeUntil:0,draftStatus:{},
    cfg:{draft:'google',profiles:{google:{name:'Google'}},lang:japanese?'ja':'en',reverse:'off'},
    snap:()=>({id:state.activeId,text:editor.value,epoch:1}),isSameDraft,chineseProblem,
    isAIProvider:()=>false,nativeVariant:()=>'',updateUndo(){},translationChecks,shortcutEnabled:()=>false,
    toast:message=>{sandbox.warning=message;},
    translateText:()=>new Promise(done=>{resolve=done;}),writeDraft:value=>{written=editor.value=value;},
    document:{querySelectorAll:()=>modal?[{contains:()=>false,closest:()=>null,getClientRects:()=>[1]}]:[]},
    getComputedStyle:()=>({visibility:'visible'}),setTimeout:fn=>{timer=fn;},clearTimeout(){}};
  const job=vm.runInNewContext(guards+'\n'+nativeRead+'\n'+reviewCode+'\n'+draftCode+'\ntranslateDraft()',sandbox);
  if(change==='room')state.activeId='second';
  if(change==='quote')state.replyTo=null;
  if(change==='edit')editor.value='新草稿';
  if(change==='modal')modal=true;
  if(change==='timeout')timer();
  resolve(japanese?'元の下書きです。':change==='han'?'Hello 残留':'Hello');
  await job;
  if(japanese){
    assert.equal(written,'元の下書きです。');
    assert.doesNotMatch(sandbox.draftStatus.textContent,/译文为空/);
    assert.match(sandbox.draftStatus.textContent,/核对/);
    assert.equal(sandbox.reviewGuard(),true,'first send still requires review');
    assert.match(sandbox.warning,/日语译文/);
    assert.equal(sandbox.reviewGuard(),false,'second gesture acknowledges the warning');
    console.log('PASS Signal Web nonempty Japanese review label and first-send warning');
    continue;
  }
  assert.equal(written,change==='normal'?'Hello':'',change);
}
console.log('PASS Signal draft, room, reply, typing, modal, Han and timeout guards');

// Drive the packaged input and caption handlers with a deterministic clock.
const gateCode=ui.slice(ui.indexOf('function protectCaption('),ui.indexOf(' const sending=signalInputGate();'));
function control(value=''){
  const handlers={};
  return Object.assign(new Textarea(),{value,isConnected:true,closest(){return null;},
    addEventListener(type,fn){(handlers[type]??=[]).push(fn);},
    async fire(type,options={}){
      const e={type,key:'Enter',isTrusted:true,preventDefault(){this.prevented=true;},
        stopImmediatePropagation(){this.stopped=true;},...options};
      for(const fn of handlers[type]||[])await fn(e);
      return e;
    }});
}
{
  // Dispatch the capture phase as well as the final action. The same button
  // stays mounted when the translation replaces its source under the pointer.
  const results={};
  for(const kind of ['draft','caption','emptyReply','emptyStable']){
    const input=control('说明'),caption=control(kind.startsWith('empty')?'':'说明'),button=control(),gif=control();
    const state={activeId:'fixture',composerId:'fixture',pendingAttachments:[],replyTo:{messageId:'one'}};
    const document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
    const reply=Promise.withResolvers();
    const ctx=vm.createContext({input,caption,button,gif,document,state,HTMLTextAreaElement:Textarea,
      configRev:1,confirmed:null,epoch:1,busy:false,composing:false,imeUntil:0,draftStatus:{},
      cfg:{draft:'edge',lang:'en',profiles:{edge:{name:'Edge'}},reverse:'off'},
      snap:()=>({text:input.value,id:state.activeId,epoch:1}),isSameDraft,chineseProblem,
      shortcutEnabled:()=>false,productivity:{isOpen:()=>false},needsReview:()=>false,reviewGuard:()=>false,
      translateText:()=>reply.promise,writeDraft:value=>{input.value=value;},isAIProvider:()=>false,
      nativeVariant:()=>'',toast(){},setTimeout(){},clearTimeout(){},updateUndo(){}});
    const gate=vm.runInContext(guards+'\n'+draftCode+'\n'+gateCode+'\nsignalInputGate()',ctx);
    const release=vm.runInContext('protectCaption(caption,[gif])',ctx);
    const target=kind==='draft'?button:gif;
    const gesture={button:0,pointerId:1,currentTarget:target,detail:1};
    const down=()=>target.fire('pointerdown',gesture);
    const up=async()=>{
      await target.fire('pointerup',gesture);
      const click=await target.fire('click',gesture);
      return !click.stopped && (kind==='draft'?gate.authorize(click)&&!gate.beforeSend():release(click));
    };
    if(kind.startsWith('empty')){
      if(kind==='emptyReply')state.replyTo={messageId:'another'};
      await down();results[kind]=await up();
    }else{
      const translating=kind==='draft'?ctx.translateDraft():caption.fire('keydown');
      await down();
      reply.resolve('Caption');
      await translating;
      assert.equal((kind==='draft'?input:caption).value,'Caption');
      results[kind]=await up();
      if(!results[kind]){
        await down();
        assert.equal(await up(),true,'a fresh press must confirm the visible translation '+kind);
      }
    }
  }
  assert.deepEqual(results,{draft:false,caption:false,emptyReply:false,emptyStable:true});
  console.log('PASS Signal press before translation, fresh confirmation and captionless reply identity');
}
{
  const {TranslationScheduler}=await load('public/translation-scheduler.js');
  const scheduler=new TranslationScheduler({limit:1});
  const translateCode=ui.slice(ui.indexOf('async function translateText('),ui.indexOf('let draftRequest=0;'));
  const requests=[];
  const state={activeId:'room',replyTo:{messageId:'A'},messages:[]};
  const input=control('Hello'),button=control(),document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
  let now=1000,translated=0,sent=0,timeout;
  const sandbox={state,input,document,HTMLTextAreaElement:Textarea,Date:{now:()=>now},configRev:1,confirmed:null,busy:false,composing:false,
    imeUntil:0,applyingDraft:false,draftRequest:0,draftStatus:{},cfg:{draft:'edge',lang:'en'},
    productivity:{isOpen:()=>false},needsReview:()=>false,reviewGuard:()=>false,shortcutEnabled:()=>false,toast(){},
    setTimeout(fn){timeout=fn;},clearTimeout(){},chineseProblem,isSameDraft,
    snap:()=>({text:input.value,id:state.activeId,epoch:1}),
    translateDraft(){translated++;},scheduler,epoch:1,performance,AbortSignal,scopeReady:Promise.resolve(),account:'fixture',
    location:{hostname:'localhost'},jobs:new Map(),cache:{get:async()=>null,set:async()=>{}},
    isAIProvider:()=>false,isCustomProvider:()=>false,MODELS:{},normalizeModel:()=>'',normalizeAPIFormat:()=>'',
    configSignatureParts:()=>[],cacheIdentity:(...args)=>JSON.stringify(args),metric(){},
    api:async(url,{body})=>{requests.push([url,JSON.parse(body)]);return {text:'Caption'};},
    sendPressed(e){if(gate.authorize(e)&&!gate.beforeSend())sent++;}};
  sandbox.cfg.profiles={edge:{}};
  const gate=vm.runInNewContext(guards+'\n'+translateCode+'\n'+gateCode+'\nsignalInputGate()',sandbox);
  const approve=()=>{sandbox.confirmed={...sandbox.snap(),rev:1,safe:vm.runInNewContext('signalScope(state,input)',sandbox)};};
  const click={type:'click',detail:1,isTrusted:true,currentTarget:button};
  await input.fire('keydown');
  await input.fire('keyup');
  assert.equal(translated,0);
  assert.equal(sent,1,'raw foreign text uses normal send verification');
  assert.equal(gate.authorize(click),false,'unchanged text cannot reuse authorization');
  approve();
  assert.ok(gate.authorize(click));now+=301;
  assert.ok(gate.beforeSend(),'expired');
  state.editing={messageId:'previous'};
  approve();assert.ok(gate.authorize(click));
  state.editing.messageId='different';
  assert.ok(gate.beforeSend(),'the edit target changed in place');
  state.editing=null;
  approve();assert.ok(gate.authorize(click));
  state.replyTo={messageId:'B'};
  assert.ok(gate.beforeSend(),'reply changed');
  approve();assert.ok(gate.authorize(click));
  assert.equal(gate.beforeSend(),false);assert.ok(gate.beforeSend(),'one shot');
  approve();now+=500;
  await input.fire('keydown');
  assert.equal(sent,2,'send before keyup');
  await input.fire('keydown',{repeat:true});await input.fire('keyup');
  assert.equal(sent,2,'repeated Enter');
  input.value='？！';await input.fire('input');
  await input.fire('keydown');await input.fire('keyup');await input.fire('keyup');
  assert.equal(input.value,'?!');
  assert.equal(sent,3,'one shot after verified punctuation');
  sandbox.busy=true;
  await input.fire('keydown');
  assert.equal(sandbox.busy,true);
  sandbox.busy=false;
  await input.fire('input',{isTrusted:false});assert.equal(gate.authorize(click),false);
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
  assert.deepEqual(requests.map(([url,body])=>[url,body.text,body.interactive]),[['/api/translate','说明',true]]);
  assert.ok(release(click));assert.equal(release(click),false);
  caption.value="What's it on?";await caption.fire('input');assert.ok(release(click));
  caption.value='。';await caption.fire('input');assert.ok(release(click));assert.equal(caption.value,'.');
  caption.value='';await caption.fire('input');assert.ok(release(click),'image without caption');
  let resume;
  const holding=scheduler.enqueue({priority:0,run:()=>new Promise(resolve=>{resume=resolve;})});
  caption.value='旧说明';await caption.fire('input');now+=500;
  const stale=caption.fire('keydown');
  await new Promise(done=>setImmediate(done));
  state.replyTo={messageId:'changed'};
  resume();await holding;await stale;
  assert.equal(requests.length,1,'a queued caption cannot outlive its quote');
  assert.equal(caption.value,'旧说明');
  state.pendingAttachments=[{id:'first'}];
  caption.value='New caption';await caption.fire('input');
  state.pendingAttachments=[{id:'second'}];
  assert.equal(release(click),false,'do not reuse the approval on a replacement file');
  state.pendingAttachments=[];
  caption.value='说明';await caption.fire('input');now+=500;await caption.fire('keydown');state.replyTo=null;
  assert.equal(release(click),false);
}
console.log('PASS Signal Web single-use, expiry, keyup, held keys, IME, GIF caption and reply');

// Run the packaged translator and both authorization steps. Keep the
// textarea's backing value independent from an overridden instance value.
for(const kind of ['period','word','click','han','han-removed','clear','thread','reply','config','hidden','write-mismatch','review','untrusted','shortcut','resume','resume-thread','resume-reply','resume-edit']){
  const input=control('非常非常好'),button=control();
  const document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
  const state={activeId:'room',composerId:'room',replyTo:{messageId:'A'},replyRevision:0};
  let now=1000,requests=0,queued;
  const sent=[],out='Very, very good.',short=out.slice(0,-1);
  const sandbox={document,input,state,HTMLTextAreaElement:Textarea,Date:{now:()=>now},epoch:1,configRev:1,confirmed:null,
    busy:false,composing:false,imeUntil:0,draftStatus:{},cfg:{draft:'edge',lang:'en',profiles:{edge:{name:'Edge'}},reverse:'off'},
    snap:()=>({text:input.value,id:state.activeId,epoch:1}),chineseProblem,isSameDraft,shortcutEnabled:Object.assign(()=>kind==='shortcut',{chord:()=>'F4'}),
    writeDraft:value=>{
      input.value=value;
      if(kind==='write-mismatch'){
        input.body='中文原文';
        Object.defineProperty(input,'value',{configurable:true,value});
      }
    },translateText:async()=>{requests++;return out;},
    isAIProvider:()=>false,nativeVariant:()=>'',updateUndo(){},needsReview:()=>kind==='review',reviewGuard:()=>false,
    productivity:{isOpen:()=>false},setTimeout(fn,ms){if(ms===250)queued=fn;},clearTimeout(){},
    sendPressed(e){if(gate.authorize(e)&&!gate.beforeSend())sent.push(input.body);}};
  const gate=vm.runInNewContext(guards+'\n'+draftCode+'\n'+gateCode+'\nsignalInputGate()',sandbox);
  const enter=async()=>{
    await input.fire('keydown');await input.fire('keyup');
    await new Promise(done=>setImmediate(done));
    if(queued){const send=queued;queued=null;send();}
    now+=500;
  };
  const edit=async(text,inputType='insertText',trusted=true)=>{
    await input.fire('beforeinput',{inputType,isTrusted:trusted});
    input.value=text;
    await input.fire('input',{inputType,isTrusted:trusted});
  };
  await enter();
  if(kind==='shortcut'){
    assert.equal(requests,0);
    assert.equal(input.value,'非常非常好');
    assert.match(sandbox.draftStatus.textContent,/F4/);
    await sandbox.translateDraft();
  }
  assert.equal(input.value,out);
  assert.deepEqual(sent,[]);
  if(kind.startsWith('resume')){
    state.conversations=[{id:'room',title:'Alice'}];
    sandbox.window={confirm(){assert.fail('unexpected resume prompt');}};
    document.hidden=true;
    await document.fire('visibilitychange');
    assert.equal(sandbox.confirmed,null);
    document.hidden=false;
    await document.fire('visibilitychange');
    if(kind==='resume-thread')state.activeId='another';
    if(kind==='resume-reply')state.replyRevision++;
    if(kind==='resume-edit')input.value='changed by script';
    assert.deepEqual(sent,[]);
    await enter();
    assert.deepEqual(sent,['resume','resume-reply'].includes(kind)?[out]:[],kind);
    continue;
  }
  if(kind==='write-mismatch'){
    assert.equal(sandbox.confirmed,null);
    assert.ok(!gate.authorize({type:'click',detail:1,isTrusted:true,currentTarget:button}));
    continue;
  }
  await edit(short,'deleteContentBackward',kind!=='untrusted');
  if(kind==='word')await edit('Very, very nice');
  if(kind==='click')await edit(short+' 😊');
  if(kind==='han'||kind==='han-removed')await edit(short+' 很好');
  if(kind==='han-removed')await edit(short,'deleteContentBackward');
  if(kind==='clear'){await edit('','deleteContentBackward');await edit('New message');}
  if(kind==='thread')state.activeId='another';
  if(kind==='reply')state.replyRevision++;
  if(kind==='config')sandbox.configRev++;
  if(kind==='hidden'){
    input.body='中文原文';
    Object.defineProperty(input,'value',{get:()=>short});
  }
  if(kind==='click')sandbox.sendPressed({type:'click',detail:1,isTrusted:true,currentTarget:button});
  else await enter();
  const good=['period','word','click','han-removed','clear','shortcut','reply','config'].includes(kind);
  assert.deepEqual(sent,good?[input.value]:[],kind);
  assert.equal(requests,kind==='han'?2:1,kind);
}
console.log('PASS Signal Web manual edits, scope, native textarea mismatch and direct foreign text');

// Use the packaged gesture, review and native queue code. Observe only the
// final send calls so that a suppressed toast cannot look like a safe send.
const app=fs.readFileSync(path.resolve(process.argv[2],'public/app.js'),'utf8');
assert.doesNotMatch(app,/当前收件人：|无法核对收件人或正文|收件人：.*recipient\.title/);
const readyCode=app.slice(app.indexOf('function composerReadyForSend('),app.indexOf('function acceptConversationResponse('));
for(const [composerId,threadLoading,ready] of [['A',false,true],['B',false,false],['A',true,false]]) {
  const state={activeId:'A',composerId,threadLoading,conversations:[{id:'A'}],draftNeedsReview:true};
  const updateCode=app.slice(app.indexOf('function updateSendEnabled()'),app.indexOf('// Optimistic preview of a staged attachment'));
  const button={};
  state.pendingAttachments=[];
  vm.runInNewContext(readyCode+updateCode+'\nupdateSendEnabled()', {state,deferredChatClock:null,$:key=>key==='#sendBtn'?button:{value:'Hi 😊'}});
  assert.equal(button.disabled,!ready);
  assert.equal(vm.runInNewContext(readyCode+'\nrequireSendTarget()', {state,traceRecipient(){},toast(){}}),ready);
}
const composerDrafts=app.slice(app.indexOf('const conversationDrafts = new Map();'),app.indexOf('function recoverFailedDraft('));
const fileCases=['change','paste','drop','translated','synthetic','quote','replace','late','chat','epoch','text','composing','hidden'];
for(const kind of ['fresh-quote-emoji','fresh-quote-late','fresh-quote-han','restore','missing','synthetic','body','thread','quote','new-quote','late-quote','file','han','late','model',
  ...fileCases.map(k=>'append-'+k)]){
  const input=control('Restored\nmessage'),button=control();
  const document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
  const state={activeId:'A',composerId:'A',pendingAttachments:[],conversations:[{id:'A',title:'Alice'}]};
  const sandbox={state,input,document,HTMLTextAreaElement:Textarea,configRev:1,confirmed:null,busy:false,composing:false,
    imeUntil:0,applyingDraft:false,draftRequest:0,draftStatus:{},productivity:{isOpen:()=>false},
    needsReview:()=>false,reviewGuard:()=>false,chineseProblem,isSameDraft,snap:()=>({text:input.value,id:state.activeId,epoch:1}),
    shortcutEnabled:()=>false,$:()=>input,renderPending(){},renderReplyBanner(){},autoGrow(){},updateSendEnabled(){},
    window:{confirm(){assert.fail('unexpected recovery prompt');}}};
  const gate=sandbox.workspaceTools=vm.runInNewContext(guards+'\n'+gateCode+'\nsignalInputGate()',sandbox);
  if(kind.startsWith('append-')){
    const change=kind.slice(7);
    const first={fileName:'one.txt'},second={fileName:'two.txt'};
    state.pendingAttachments.push(first);
    input.value='Caption';
    await input.fire('input',{isTrusted:true});
    const gesture={type:'keydown',isTrusted:true};
    if(change==='translated'){
      assert.equal(gate.authorize(gesture),true);
      sandbox.confirmed.original='这是配文';
    }
    const append=gate.watchAttachments({isTrusted:change!=='synthetic',type:['drop','paste'].includes(change)?change:'change'});
    if(change==='quote')state.replyTo={messageId:'new'};
    if(change==='replace')state.pendingAttachments[0]={...first};
    if(change==='chat')state.activeId=state.composerId='B';
    if(change==='epoch')state.replyRevision=2;
    if(change==='text')input.value='Different caption';
    if(change==='composing')sandbox.composing=true;
    if(change==='hidden')document.hidden=true;
    if(change==='synthetic'){
      assert.equal(append,undefined);
      state.pendingAttachments.push(second);
    }else append(second);
    sandbox.composing=false;
    document.hidden=false;
    assert.equal(state.pendingAttachments[1],second);
    assert.equal(gate.beforeSend(),true,'adding a file cannot authorize a send');
    const valid=['change','paste','drop','translated','late'].includes(change);
    assert.equal(gate.authorize(gesture),valid,kind);
    if(change==='late')state.pendingAttachments[1]={...second};
    assert.equal(gate.beforeSend(),!valid||change==='late',kind);
    assert.equal(gate.beforeSend(),true,'one-shot permit');
    continue;
  }
  if(kind.startsWith('fresh-quote')){
    state.replyTo={messageId:'one'};input.value='Sounds good ';
    await input.fire('input',{isTrusted:true});
    input.value=kind==='fresh-quote-han'?'中文 😃':'Sounds good 😃';
    await input.fire('input',{isTrusted:false});
  }else if(kind==='missing')await input.fire('input',{isTrusted:false});
  else{
    if(kind==='file')state.pendingAttachments.push({});
    if(kind==='han')input.value='English 中文';
    vm.runInNewContext(composerDrafts+`
      captureComposerDraft('A');state.activeId='B';restoreComposerDraft('B');
      state.activeId='A';restoreComposerDraft('A');configRev++;`,sandbox);
  }
  if(kind==='body')input.value='changed';
  if(kind==='thread')state.activeId='B';
  if(kind==='quote')state.replyRevision++;
  if(kind==='new-quote')state.replyTo={messageId:'new'};
  const event={type:'keydown',isTrusted:kind!=='synthetic'};
  assert.equal(gate.authorize(event),['fresh-quote-emoji','fresh-quote-late','restore','missing','quote','new-quote','late-quote','late','model'].includes(kind),kind);
  if(kind==='late-quote'||kind==='fresh-quote-late')state.replyTo={messageId:'other'};
  if(kind==='thread')assert.match(sandbox.draftStatus.textContent,/聊天正在切换/);
  if(kind==='file')assert.match(sandbox.draftStatus.textContent,/附件/);
  if(kind==='body')assert.match(sandbox.draftStatus.textContent,/草稿已变化/);
  if(kind==='late')state.activeId='B';
  if(kind==='model'){input.body='中文';Object.defineProperty(input,'value',{value:'Restored\nmessage'});}
  assert.equal(gate.beforeSend(),!['fresh-quote-emoji','restore','missing','quote','new-quote'].includes(kind),kind);
  assert.ok(gate.beforeSend(),'send authorization cannot be reused');
}
console.log('PASS Signal Web silent draft verification, trusted gesture and late changes');
console.log('PASS Signal Web trusted attachment append, replaced files, quote, conversation, input and late changes');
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
for(const change of ['normal','cancel','synthetic','repeat','room','input','ime','background','attachment','quote','enter','offline','unready','transport','drop','unknown','language']){
  const input=Object.assign(new EventTarget(),{value:'你好',isConnected:true});
  const document=Object.assign(new EventTarget(),{hidden:false});
  const state={activeId:'a',conversations:[{id:'a'}],pendingAttachments:[]};
  const event={type:change==='enter'?'keydown':'click',detail:1,isTrusted:change!=='synthetic',repeat:change==='repeat'};
  let sent=0,dialogs=0;
  const tools={authorize:()=>false,manualReady:()=>true,chineseAllowed:()=>true,reviewLanguage:()=> 'zh-CN'};
  const sandbox={document,state,event,fileReads:new Map(),workspaceTools:change==='unready'?null:tools,openToken:1,typingReady:change!=='offline',
    liveSync492:{snapshot:()=>({transport:change==='transport' || change==='drop'&&dialogs?'connecting':'open',
      status:'ready',desktop:change==='unknown'?'unknown':'online'})},
    $:()=>input,chineseProblem,toast(){},requireSendTarget:()=>true,parseFormatting:text=>({text}),
    window:{confirm(){dialogs++;return change!=='cancel';}},
    async api(url,opts){
      assert.equal(JSON.parse(opts.body).language,'zh-CN');
      if(change==='room')state.activeId='b';
      if(change==='language')tools.reviewLanguage=()=>null;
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

{
  const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
  const code=section('const conversationDrafts = new Map();','function messageBelongsToActive(')+
    section('async function addPendingFiles(', 'const editingAttachmentIds =')+
    section('function viewOnceEligible()', 'function updateSendEnabled(')+
    section('async function sendMessage(review)','function autoGrow()');
  for(const change of ['more','reply','other-chat','empty','edited','late-file','multi']){
    const original={id:1,kind:'image',fileName:'one.png',contentType:'image/png',base64:'AQID',viewOnce:true};
    const next={id:2,kind:'file',fileName:'next.txt',contentType:'text/plain',base64:'BAUG'};
    const input={value:change==='edited'?' first draft\n':''},tray={classList:{add(){},remove(){}},replaceChildren(fragment){this.children=fragment?.items||[];}};
    const state={activeId:'a',composerId:'a',pendingAttachments:change==='edited'?[]:[original]};
    const requests=[],errors=[];
    let reject,finishReading,confirmed=0;
    const ctx=vm.createContext({MAX_PENDING_FILES:5,MAX_PENDING_FILE_BYTES:1024,attachSeq:1,kindForType:()=> 'file',
      replyClock:{captureSend(id){assert.equal(id,'a');return ()=>{confirmed++;};}},
      readFileAsBase64:()=>new Promise(done=>{finishReading=done;}),state,crypto,recipientMatches:()=>true,$:id=>id==='#composerInput'?input:id==='#attachTray'?tray:{appendChild(){}},
      workspaceTools:{beforeSend:()=>false,restoredDraft(){}},sendBridgeReady:()=>true,requireSendTarget:()=>true,
      validateOutgoingDraft:()=>true,blockChinese:()=>false,closeEmojiPop(){},tryGifCommand:()=>false,
      parseFormatting:text=>({text}),traceRecipient(){},warmTimer:null,lastWarmed:'',autoGrow(){},cancelReply(){},
      updateSendEnabled(){},renderReplyBanner(){},scrollToBottom(){},quoteSendFailure:()=>null,
      toast:t=>errors.push(t),messageRow:()=>({classList:{add(){}},querySelector:()=>null}),
      document:{createDocumentFragment:()=>({items:[],appendChild(item){this.items.push(item);}})},
      el:(tag,attrs)=>({tag,...attrs}),isEditableImage:()=>false,iconForKind:()=>'',outgoingAttachmentName:n=>n,
      api:(url,opts)=>{requests.push(JSON.parse(opts.body));return new Promise((_,fail)=>{reject=fail;});}});
    vm.runInContext(code,ctx);
    if(change==='multi'){
      state.pendingAttachments.push(next);
      ctx.renderPending();
      const pending=ctx.sendMessage();
      assert.equal(requests.length,0,'cannot send view-once as regular media');
      await pending;
      assert.equal(confirmed,0,'rejected media must keep its timer');
      assert.equal(original.viewOnce,true);
      continue;
    }
    const pending=ctx.sendMessage();
    assert.equal(requests.length,1);
    if(change!=='edited')assert.equal(requests[0].viewOnce,true);
    const adding=change==='late-file'?ctx.addPendingFiles([{size:3,name:'late.txt',type:'text/plain'}]):null;
    if(change==='more'||change==='other-chat')state.pendingAttachments.push(next);
    if(change==='edited')input.value='next draft';
    if(change==='reply')state.replyTo={messageId:'next'};
    if(change==='other-chat'){
      ctx.captureComposerDraft('a');state.activeId='b';ctx.restoreComposerDraft('b');input.value='B';
    }
    reject(Error('offline'));await pending;
    if(adding){finishReading('BAUG');await adding;assert.equal(state.pendingAttachments[0].fileName,'late.txt');}
    if(change==='other-chat'){
      assert.equal(input.value,'B');assert.equal(state.pendingAttachments.length,0);
      state.activeId='a';ctx.restoreComposerDraft('a');
    }
    assert.equal(original.viewOnce,true,'preserve view once after '+change);
    if(change!=='empty'){
      assert.ok(!state.pendingAttachments.includes(original),'keep two drafts separate');
      if(change==='edited')assert.equal(input.value,'next draft');
      if(change==='reply')assert.equal(state.replyTo.messageId,'next');
      if(change==='more'||change==='other-chat')assert.equal(state.pendingAttachments[0],next);
      const recover=tray.children.find(item=>item.tag==='button'&&/恢复/.test(item.text));
      assert.ok(recover,change);
      recover.onclick();
      assert.ok(!state.pendingAttachments.includes(original));
      if(change==='edited')assert.equal(input.value,'next draft');
      input.value='';state.pendingAttachments=[];state.replyTo=null;ctx.renderPending();
      tray.children.find(item=>item.tag==='button'&&/恢复/.test(item.text)).onclick();
    }
    if(change==='edited')assert.equal(input.value,' first draft\n');
    else assert.deepEqual([...state.pendingAttachments],[original]);
    assert.equal(state.replyTo,null);
    assert.equal(requests.length,1,'recovery never sends');
    assert.equal(confirmed,0,'failed send and recovery must keep the timer');
  }
  console.log('PASS Signal failed draft and next text, quote or attachment isolated, view-once retained');
}

{
  const {outgoingImageName,outgoingAttachmentName}=await load('public/han-guard.js');
  const batch=[['合同.pdf','application/pdf'],['旅行.MP4','video/mp4'],['照片.png','image/png'],['report.docx','application/msword']];
  for(const action of ['send','forward']){
    const files=batch.map(([fileName,contentType])=>({fileName,contentType,base64:'AQID'}));
    const input={value:'Hello'},state={activeId:'a',pendingAttachments:files};
    const calls=[];
    const env={state,crypto,input,files,fileReads:new Map(),document:{activeElement:null},chineseProblem,outgoingImageName,outgoingAttachmentName,
      $:id=>id==='#composerInput'?input:{appendChild(){}},sendBridgeReady:()=>true,requireSendTarget:()=>true,
      workspaceTools:{beforeSend:()=>false},blockChinese:chineseProblem,validateOutgoingDraft:text=>!chineseProblem(text),
      closeEmojiPop(){},tryGifCommand:()=>false,parseFormatting:text=>({text}),traceRecipient(){},
      warmTimer:null,lastWarmed:'',autoGrow(){},renderPending(){},cancelReply(){},updateSendEnabled(){},
      messageRow:()=>({classList:{add(){}},querySelector:()=>null}),scrollToBottom(){},replyClock:null,
      revokePreview(){},scheduleRefreshActive(){},maybeMarkActiveRead(){},toast(){},
      fetch:async()=>({ok:true,blob:async()=>({size:3})}),blobToBase64:async()=>'AQID',
      api:async(url,options)=>{calls.push([url,JSON.parse(options.body)]);return {ok:true,conversationId:'a'};}};
    const entry=action==='send'?app.slice(app.indexOf('async function sendMessage(review)'),app.indexOf('function autoGrow()'))+'\nsendMessage()':
      app.slice(app.indexOf('async function forwardTo('),app.indexOf('function openForwardPicker('))+"\nforwardTo({id:'src',text:'Hello',attachments:files},'a','A')";
    await vm.runInNewContext(entry,env);
    assert.equal(calls.length,1,action);
    if(action==='forward'){
      for(const failure of ['http','network','empty','size','pending','voice','encode']){
        const errors=[];
        const bad=files.map(f=>({...f}));
        if(failure==='pending')bad[1].pending=true;
        if(failure==='voice')bad[1].kind='voice';
        await vm.runInNewContext(entry,{...env,files:bad,toast:(text,error)=>{if(error)errors.push(text);},
          async fetch(path){
            if(!path.endsWith('/1'))return env.fetch(path);
            if(failure==='network')throw Error('offline');
            return {ok:failure!=='http',blob:async()=>({size:failure==='empty'?0:failure==='size'?100*1024*1024:3,broken:true})};
          },blobToBase64:async blob=>failure==='encode'&&blob.broken?'':'AQID'});
        assert.equal(calls.length,1,'no partial forward: '+failure);
        assert.equal(errors.length,1,failure);
      }
    }
    const [[url,{attachments,text}]]=calls;
    assert.equal(url,'/api/conversations/a/send');
    assert.equal(text,'Hello');
    assert.deepEqual(attachments.map(a=>a.fileName),['attachment-1.pdf','attachment-2.MP4','image-3.png','report.docx'],action);
    assert.deepEqual(files.map(a=>a.fileName),batch.map(a=>a[0]));
    assert(attachments.every((a,i)=>a.base64==='AQID'&&a.contentType===batch[i][1]));
    assert.ok((await queue(conversation,'a',{body:text,attachments})).ok);
    assert.equal((await queue(conversation,'a',{body:'未批准',attachments})).code,'blocked-chinese');
    assert.equal((await queue(conversation,'a',{body:text,attachments:[{...attachments[0],caption:'未批准'}]})).code,'blocked-chinese');
  }
  assert.equal(queued,3);
  console.log('PASS Signal Web normal send and forward preserve files and protect captions');
}

const panelStyle=fs.readFileSync(path.resolve(process.argv[2],'public/glass-theme.css'),'utf8');
assert.match(ui,/body\.append\(bar\)/);
assert.match(ui,/el\('dialog',undefined,document.body\)/);
assert.match(ui,/createProductivityTools\(\{parent:panels.dialog/);
assert.match(ui,/btDesign.panel\(panels.appearance/);
assert.doesNotMatch(ui,/bar.after\(settings\)|appearance=el\('details',undefined,bar\)/);
assert.match(panelStyle,/#signalTranslationPanel\s*\{\s*position: fixed/);
assert.match(panelStyle,/width: min\(360px, calc\(100vw - 32px\)\)/);
assert.match(panelStyle,/\.settings-heading > button,[^{}]+\{[^}]*height: 28px;[^}]*font-size: 12px;/);
console.log('PASS Signal translation bar and independent panel layout');

{
  const {normalizeChatPreferences,chatPreferences,BT_WB_LANGUAGES,normalizeWorkbench,rememberCorrection,correctionFor}=await load('public/translation-workbench.js');
  const record={scope:'fixture',lane:'bubble',source:'你好',text:'manual',variant:'v1'};
  for(const [to] of BT_WB_LANGUAGES){
    const row={...record,to};
    const saved=rememberCorrection(normalizeWorkbench(),row);
    const restored=normalizeWorkbench(JSON.parse(JSON.stringify(saved)));
    assert.equal(correctionFor(restored,row)?.text,row.text,to);
    assert.equal(correctionFor(restored,{...row,scope:'other'}),null);
  }
  assert.throws(()=>rememberCorrection(normalizeWorkbench(),{...record,to:'invalid'}),/人工修订格式错误/);
  console.log('PASS Signal correction memory for all menu languages',BT_WB_LANGUAGES.length);
  const manual={lang:'ja',draft:'local',reverse:'off',bubble:'local'};
  const storage=new Map();
  const context={normalizeChatPreferences,account:'account',configKey:'global',settings:{hidden:true},
    chatKey:()=> 'first',structuredClone,saveCfg:()=>true,applySessionPreferences(){},refreshSessionControls(){},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    cfg:{chatSendModes:{first:'quick'},workbench:{defaults:{},defaultsByScope:{scope:{}},chats:{first:manual}}}};
  vm.runInNewContext(ui.slice(ui.indexOf('function applyCommanderChoices('),ui.indexOf('async function pullShared(')),context);
  context.applyCommanderChoices({draft:{revision:'1',value:'google'},lang:{revision:'1',value:'es'},sendMode:{revision:'1',value:'shortcut'}});
  const wb=context.cfg.workbench;
  assert.deepEqual(wb.chats.first,manual);
  assert.equal(chatPreferences(wb,'scope','new').lang,'es');
  assert.equal(chatPreferences(wb,'scope','new').draft,'google');
  assert.equal(context.cfg.defaultSendMode,'shortcut');
  assert.equal(context.cfg.chatSendModes.first,'quick');
  console.log('PASS Signal global defaults preserve conversation language, provider and send mode');
}

// Release each real packaged handler's asynchronous dependency explicitly.
// The image dialog has already closed by the time its bytes are encoded.
{
  const section=(a,b)=>app.slice(app.indexOf(a),app.indexOf(b,app.indexOf(a)));
  const observed={};
  {
    const input=control('Retry edit'),button=control();
    const state={activeId:'test',composerId:'test',pendingAttachments:[],editing:{messageId:'m1'}};
    const document=Object.assign(control(),{activeElement:input,querySelector:()=>button,querySelectorAll:()=>[]});
    const ctx=vm.createContext({input,document,state,button,HTMLTextAreaElement:Textarea,configRev:1,confirmed:null,
      composing:false,imeUntil:0,busy:false,applyingDraft:false,draftRequest:0,draftStatus:{},
      productivity:{isOpen:()=>false},needsReview:()=>false,reviewGuard:()=>false,
      toast(){},isSameDraft,chineseProblem,snap:()=>({text:input.value,id:state.activeId,epoch:1})});
    const gate=vm.runInContext(guards+'\n'+gateCode+'\nsignalInputGate()',ctx);
    const click={type:'click',isTrusted:true,detail:1,currentTarget:button};
    for(const body of ['','Retry edit']){
      ctx.caption=control(body);
      const approve=vm.runInContext('protectCaption(caption,[button])',ctx);
      observed[body?'gifWithEdit':'gifEmptyEdit']=approve(click);
    }
    const attempt=()=>gate.authorize(click)&&!gate.beforeSend();
    observed.first=attempt();
    observed.replay=!gate.beforeSend();
    state.sending=true;
    observed.busy=attempt();
    state.sending=false;
    observed.retry=attempt();
    state.editing.messageId='other';
    observed.wrongEdit=attempt();
  }
  const input=Object.assign(new EventTarget(),{value:'First revision'});
  const state={activeId:'test',composerId:'test',editing:{messageId:'m1',original:'Original'}};
  const edits=[];
  let ack;
  const edit=vm.createContext({state,$:q=>q==='#composerInput'?input:{classList:{add(){}}},
    requireSendTarget:()=>true,blockChinese:()=>false,parseFormatting:text=>({text}),
    validateOutgoingDraft:()=>true,rowByMid:()=>null,scheduleRefreshActive(){},updateSendEnabled(){},
    restoreComposerDraft(){input.value='Parked draft';},toast(){},
    api:(path,{body})=>{edits.push([path,JSON.parse(body).text]);return new Promise(done=>{ack=done;});}});
  vm.runInContext(section('function cancelEdit(', '// ----- delete -----'),edit);
  const first=edit.submitEdit();
  input.value='Original';
  ack({ok:true});
  await first;
  observed.afterEdit=[input.value,state.editing?.messageId];
  if(state.editing){
    const next=edit.submitEdit();
    ack({ok:true});
    await next;
  }
  observed.edits=edits;
  observed.afterSave=input.value;

  const mediaCode=section('const editingAttachmentIds =','function removePending(')+manual;
  for(const change of ['encode','park','other']){
    const item={id:1,fileName:'before.png',contentType:'image/png',base64:'AQID'};
    const state={activeId:'test',composerId:'test',conversations:[],pendingAttachments:[item]};
    const conversationDrafts=new Map(),sent=[],revoked=[];
    let finish;
    const ctx=vm.createContext({state,conversationDrafts,File,atob,MAX_PENDING_FILE_BYTES:1024,fileReads:new Map(),
      editImage:async()=>new File(['edited'],'after.png',{type:'image/png'}),
      readFileAsBase64:()=>new Promise(done=>{finish=done;}),imageDims:async()=>({width:1,height:1,url:'new'}),
      renderPending(){},updateSendEnabled(){},revokePreview:file=>revoked.push(file.fileName),toast(){},
      workspaceTools:{authorize:()=>true},typingReady:true,
      liveSync492:{snapshot:()=>({transport:'open',status:'ready',desktop:'online'})},
      sendMessage(){sent.push(state.pendingAttachments[0].fileName);}});
    vm.runInContext(mediaCode,ctx);
    const pending=ctx.editPendingImage(item);
    await new Promise(done=>setImmediate(done));
    assert.equal(typeof finish,'function');
    const gesture={type:'click',isTrusted:true,detail:1};
    if(change==='encode')ctx.handleSendGesture(gesture);
    else{
      conversationDrafts.set('test',{attachments:[item]});
      if(change==='park'){state.editing={messageId:'m1'};state.pendingAttachments=[];}
      else{state.activeId=state.composerId='second';state.pendingAttachments=[{id:2,fileName:'other.png'}];ctx.handleSendGesture(gesture);}
    }
    finish('BAUG');
    await pending;
    if(change==='encode')ctx.handleSendGesture(gesture);
    observed[change]=[sent,revoked,conversationDrafts.get('test')?.attachments[0].fileName??null];
  }
  const path='/api/conversations/test/messages/m1/edit';
  assert.deepEqual(observed,{
    gifWithEdit:false,gifEmptyEdit:false,first:true,replay:false,busy:false,retry:true,wrongEdit:false,
    afterEdit:['Original','m1'],edits:[[path,'First revision'],[path,'Original']],afterSave:'Parked draft',
    encode:[['after.png'],['before.png'],null],park:[[],['before.png'],'after.png'],
    other:[['other.png'],['before.png'],'after.png']
  });
  console.log('PASS Signal delayed edit receipts, pending image replacement and parked attachments');
}
