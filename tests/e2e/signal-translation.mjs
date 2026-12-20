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
    translateText:()=>new Promise(done=>{resolve=done;}),writeDraft:value=>{written=value;},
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
