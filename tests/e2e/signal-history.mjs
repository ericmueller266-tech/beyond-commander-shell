import fs from 'node:fs';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
const {TranslationScheduler}=await import(pathToFileURL(path.resolve(process.argv[2],'public/translation-scheduler.js')));
import path from 'node:path';
import assert from 'node:assert/strict';

const source=fs.readFileSync(path.resolve(process.argv[2],'public/workspace-tools.js'),'utf8');
function section(a,b){
  const i=source.indexOf(a),j=source.indexOf(b,i);
  assert(i>=0&&j>i,a);
  return source.slice(i,j);
}
const core={};
vm.runInNewContext(fs.readFileSync(path.resolve(process.argv[2],'public/bt-translate-core.js'),'utf8'),core);
const code=section('function pageTranslations()', 'import ')+
  section('async function translateText(', 'async function translateDraft(')+
  section('let rendered=new WeakMap()', 'const messageList=document.querySelector')+
  ';this.pageHistory=pageTranslations();';
for(const hostname of ['localhost','example.org'])for(const status of [401,429]){
  const msg={id:'m',conversationId:'a',text:'你好朋友'},room={id:'a',expireTimer:60};
  const state={activeId:'a',messages:[msg],conversations:[room]};
  const calls=[],db=new Map();
  let reads=0;
  const noop=()=>{},cfg={bubble:'old',lang:'en',profiles:{},translationContext:1};
  const ctx={__btTranslateCore:core.__btTranslateCore,state,cfg,location:{hostname},epoch:0,configRev:0,scopeReady:true,account:'one',
    cacheIdentity:(...parts)=>JSON.stringify(parts),jobs:new Map(),performance,AbortSignal,
    clearTimeout,setTimeout,MODELS:{},normalizeModel:(_,v)=>v,normalizeAPIFormat:noop,
    isAIProvider:()=>false,isCustomProvider:()=>false,configSignatureParts:()=>[],
    metric:noop,chatKey:noop,correctionFor:noop,nativeVariant:noop,button:noop,
    btDesign:{decorate:noop},failureEntry:noop,recordFailure:noop,failureWhy:noop,
    el:()=>({setAttribute:noop,replaceChildren:noop}),scheduler:new TranslationScheduler(),
    cache:{get:k=>{reads++;return db.get(k)},set:(k,v)=>db.set(k,v)},
    api:async(_,req)=>{
      calls.push(JSON.parse(req.body));
      if(calls.length===1)throw Error('HTTP '+status);
      return {text:'translated '+calls.length};
    }};
  vm.runInNewContext(code,ctx);
  function row(){
    let box;
    const host={querySelector:()=>box,append:b=>box=b};
    return Object.assign(new EventTarget(),{isConnected:true,matches:()=>false,querySelector:()=>host});
  }
  const first=row();
  await ctx.bubble(first,msg);
  cfg.bubble='new';ctx.configRev++;
  await ctx.bubble(first,msg);
  assert.deepEqual(calls.map(x=>x.provider),['old','new']);
  cfg.bubble='third';cfg.profiles.third={model:'latest'};cfg.translationContext=8;ctx.configRev++;
  await ctx.bubble(first,msg);
  assert.equal(calls.length,2,'changing provider or context keeps the visible translation');
  cfg.lang='fr';ctx.configRev++;
  await ctx.bubble(first,msg);
  assert.equal(calls.length,3,'changing target translates the visible bubble immediately');
  assert.equal(calls[2].to,'fr');
  state.activeId='b';state.messages=[];ctx.pageHistory.reconcile(state);
  state.activeId='a';state.messages=[msg];ctx.pageHistory.reconcile(state);
  await ctx.bubble(row(),msg);
  assert.equal(calls.length,3,'a remounted bubble reuses the current language');
  assert.equal(calls[1].to,'en');
  const read=(to='fr')=>ctx.translateText({lane:'bubble',id:'a',message:'m',text:msg.text,to});
  assert.equal(await read('en'),'translated 2');
  assert.equal(await read(),'translated 3');
  await ctx.bubble(first,msg,true);
  assert.equal(calls[0].interactive,false);
  assert.equal(calls[3].interactive,true);
  assert.equal(calls[3].to,'fr');
  assert.equal(calls[3].model,'latest');
  assert.equal(calls[3].provider,'third');
  assert.equal(await read(),'translated 4');
  assert.equal(await read('en'),'translated 2');
  assert.equal(calls.length,4,'both languages are cached independently');
  assert.equal(reads,0);assert.equal(db.size,0);
  assert(calls.every(x=>x.cache===null));
  state.messages=[];ctx.pageHistory.reconcile(state);
  state.messages=[msg];room.expireTimer=0;
  assert.equal(await read(),'translated 5');
  await ctx.bubble(first,msg,true);
  assert.equal(await read(),'translated 6');
  if(hostname==='localhost')assert.equal(calls[5].cache.force,true);
  else assert.equal([...db.values()][0].text,'translated 6');
}
console.log('Signal bubble history, retries, refresh and disappearing messages passed');

{
  const {INSTALL_SCRIPT}=await import(pathToFileURL(path.resolve(process.argv[2],'src/page-api.js')));
  const metrics={newest:{id:'m2'}}, loaded={messageIds:['m1'],metrics};
  const messagesLookup=Object.fromEntries(['m0','m1','m2'].map(id=>[id,{id,conversationId:'a',type:'incoming',body:id,attachments:[],timestamp:1}]));
  let loads=0;
  const conv={id:'a',get:()=>0,loadNewestMessages:async()=>{loads++;loaded.messageIds=['m1','m2']},loadOlderMessages:async()=>loaded.messageIds.unshift('m0')};
  const window={reduxStore:{getState:()=>({conversations:{messagesLookup,messagesByConversation:{a:loaded},conversationLookup:{a:{id:'a'}}}}),subscribe:()=>()=>{}},ConversationController:{get:()=>conv}};
  vm.runInNewContext(INSTALL_SCRIPT,{window,setTimeout,console});
  const read=(older=false)=>window.__sb.getMessages('a',{desktopExport:true,older});
  assert.equal((await read()).error,'load-failed','missing history boundary');
  metrics.oldest={id:'m0'};
  assert.equal((await read()).hasOlder,true);
  const all=await read(true);
  assert.equal(all.hasOlder,false);
  assert.equal(all.messages.length,3);
  assert.equal(loads,1);
  // At the bottom Signal trims old rows even when no user scrolls.
  loaded.messageIds=['m1','m2'];
  const centers=[];
  conv.loadOlderMessages=async()=>{loaded.messageIds=['m0','m1','m2'].slice(-2);};
  conv.loadAndScroll=async mid=>{centers.push(mid);loaded.messageIds=mid==='m1'?['m0','m1']:['m1','m2'];};
  const older=await window.__sb.getMessages('a',{desktopExport:true,older:true,fullWindow:true,limit:2});
  assert.equal(older.hasOlder,false);
  assert.equal(older.oldestLoaded,'m0');
  const restored=await window.__sb.getMessages('a',{desktopExport:true,restore:true});
  assert.equal(restored.messages.at(-1).id,'m2');
  assert.deepEqual(centers,['m1','m2']);
  conv.loadAndScroll=async()=>{loaded.messageIds=['m0'];};
  assert.equal((await read(true)).error,'load-failed','missing page overlap');
  loaded.messageIds=['m1','m2'];
  delete messagesLookup.m1;
  assert.equal((await read()).error,'load-failed','hole in loaded history');
}
