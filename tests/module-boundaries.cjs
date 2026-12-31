'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
function moduleFactory(file,name,environment={}){
  const source=fs.readFileSync(path.join(__dirname,'../frontend',file+'.js'),'utf8');
  return vm.runInNewContext(source+'\n;'+name,environment,{filename:file});
}

test('disabled reverse previews do not wake idle editors, rewrite hidden state or leave an old response visible',()=>{
  const cfg={reverse:'off'}, timers=new Set();
  let hidden=true,writes=0,layouts=0;
  const reverseBox={get hidden(){return hidden;},set hidden(value){writes++;hidden=value;}};
  const create=moduleFactory('core/translate/reverse','createReversePreview',{
    cfg,reverseBox,composing:false,anchorStrip:()=>layouts++,
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)
  });
  const preview=create();
  for(let i=0;i<50;i++){preview.cancelReverse();preview.scheduleReverse();}
  assert.deepEqual([timers.size,writes,layouts],[0,0,0]);
  cfg.reverse='edge';preview.scheduleReverse();preview.scheduleReverse();
  assert.equal(timers.size,1);
  hidden=false;
  cfg.reverse='off';preview.scheduleReverse();preview.scheduleReverse();
  assert.deepEqual([timers.size,writes,layouts,hidden],[0,1,1,true]);
});

test('workspace styles are loaded once, in manifest order, with no runtime imports',()=>{
  const {workspaceStyles}=require('../tools/frontend-source.cjs');
  assert.throws(()=>workspaceStyles('../ui/app'),/Unexpected stylesheet/);
  for(const entry of ['app','glass']){
    const root=path.join(__dirname,'../frontend');
    const files=fs.readdirSync(path.join(root,'workspace/styles',entry)).sort();
    const order=[...fs.readFileSync(path.join(root,'ui',entry+'.css'),'utf8').matchAll(/\/([\w-]+\.css)";/g)].map(m=>m[1]);
    assert.deepEqual([...order].sort(),files);
    const css=workspaceStyles(entry);
    assert.doesNotMatch(css,/@import\b/i);
    assert.equal(css,order.map(file=>fs.readFileSync(path.join(root,'workspace/styles',entry,file),'utf8').trimEnd()).join('\n\n')+'\n');
  }
});

test('entry points keep workspace metadata and message readers out of the early send lock',()=>{
  const {compile,workspaceSource,staticSource,moduleSource}=require('../tools/frontend-source.cjs');
  assert.equal(workspaceSource().match(/^\/\/ #update-notes$/gm)?.length,1);
  assert.doesNotMatch(workspaceSource('personalize.js'),/^\/\/ #/m);
  assert.throws(()=>moduleSource('../tools/build-patch-bundle.cjs'),/Unexpected source/);
  assert.throws(()=>moduleSource('workspace/../adapters/editor.js'),/Unexpected source/);
  assert.throws(()=>compile('// #include core/send-events.js','web',false,['core/send-events.js']),/Circular include/);
  const early=compile('// #factories','web'),chat=compile('// #factories','web',true);
  for(const name of ['waHeaderLabel','gvText']){
    assert.ok(chat.includes('function '+name+'('));
    assert.ok(!early.includes('function '+name+'('));
  }
  for(const text of [early,chat,staticSource('inject/signal-desktop-guard.js')])
    assert.doesNotMatch(text,/^\/\/ #(?:include|target|messages)/m);
});

test('long sessions release city and weather responses even without another contact switch',async()=>{
  let now=0, calls=0;
  const timers=[], maps=[];
  class Clock extends Date { static now(){return now;} }
  class TrackedMap extends Map { constructor(...args){super(...args);maps.push(this);} }
  const create=moduleFactory('crm/city-info','createCityInfo',{Date:Clock,Map:TrackedMap,
    setTimeout(fn,ms){timers.push({fn,at:now+ms});return timers.length;}});
  const {fetchWeather,crmCityInfo}=create(({url,onload,onerror})=>{
    calls++;
    if(url.includes('geocoding-api'))onload({status:200,responseText:JSON.stringify({results:[{name:'City',latitude:1,longitude:2}]})});
    else if(url.includes('forecast'))onload({status:200,responseText:JSON.stringify({current:{temperature_2m:18,weather_code:1}})});
    else onerror();
  });
  const weather=key=>new Promise(resolve=>fetchWeather(key,resolve));
  for(let i=0;i<100;i++){
    assert.equal((await weather('city'+i)).temp,18);
    assert.equal((await crmCityInfo('city'+i)).lat,1);
  }
  assert.deepEqual(maps.map(m=>m.size),[64,32]);
  const before=calls;
  await weather('CITY99'); await crmCityInfo('CITY99');
  assert.equal(calls,before);
  await weather('city0'); await crmCityInfo('city0');
  assert.ok(calls>before);
  assert.equal(timers.length,2);
  now=20*60000;
  timers.shift().fn();
  assert.deepEqual(maps.map(m=>m.size),[0,32]);
  now=30*60000;
  timers.shift().fn();
  assert.deepEqual(maps.map(m=>m.size),[0,0]);
  assert.equal(timers.length,0);
});

test('standalone response and token checks work without an editor or any chat state',()=>{
  const incomplete=moduleFactory('translation/completion','incompleteOutput');
  assert.ok(incomplete({candidates:[{finishReason:'MAX_TOKENS'}]}));
  assert.equal(incomplete({choices:[{finish_reason:'stop'}]}),false);
  const missing=moduleFactory('translation/protected-tokens','missingTokens');
  const draft='26.80 26.80 a@EXAMPLE.org';
  assert.deepEqual([...missing(draft,'a@example.org 26.80')],['26.80']);
  assert.deepEqual([...missing(draft,'a@example.org 26.80 26.80')],[]);
});

test('Signal and the web media picker embed the same trimmer',()=>{
  const trimmer=require('../tools/media-trimmer.cjs');
  assert.equal(require('../tools/signal-media-clip.cjs').trimmer,trimmer);
  const media=require('../tools/frontend-source.cjs').read('contentscript/wbx-media-draft.js');
  assert.equal(media.split(trimmer.toString()).length,2);
});

test('placement cannot reselect an older window or overwrite the host snapshot',()=>{
  const create=moduleFactory('workspace/state','createWorkspaceState');
  const one=create(), other=create();
  let requests=0, switches=0, shown=false;
  const select=(s,partial)=>one.accept(s,partial,()=>switches++);
  const apply=delta=>one.selection(delta,()=>requests++,select,value=>{shown=value;});
  const initial={activeId:1,layoutEpoch:4,workspaces:[{key:'A',tabId:1,unread:9}],external:[{id:2}],
    mutedBrowsers:['A'],navMode:true};
  select(initial,false);
  assert.equal(initial.workspaces[0].unread,9);
  assert.equal(one.read().workspaces[0].actualUnread,9);
  const next={activeId:2,layoutEpoch:5,navMode:true};
  apply(next);
  apply({...next,shownId:2});
  assert.ok(shown);
  assert.equal(switches,2);
  assert.equal(select(initial,false),null);
  apply({...next,layoutEpoch:4,shownId:1});
  assert.equal(one.read().shownId,2);
  apply({...next,activeId:7});
  select({...initial,locked:true,layoutEpoch:6},false);
  apply({...next,layoutEpoch:6});
  assert.equal(requests,2);
  assert.equal(other.read(),null);
  assert.equal(one.read().activeId,1);
});

const activity=(name,env)=>moduleFactory('core/translate/activity',name,env)();
test('only the current writer can change or release the active draft target',()=>{
  const first=activity('createEditorWrites'),second=activity('createEditorWrites');
  const stale=first.begin();
  first.expect('old');
  assert.throws(()=>first.begin());
  assert.equal(second.busy,false);
  stale.close();
  const current=first.begin();
  first.expect('new');
  stale.close();
  assert.equal(first.target,'new');
  current.close();
  assert.equal(first.target,null);
  assert.throws(()=>first.expect('new'));
});
test('a cancelled draft settling late cannot reset a new write or trigger a retry',async()=>{
  for(const failed of [false,true]){
    const draftTask=activity('createTranslationSlot'),editorWrites=activity('createEditorWrites');
    let resolve,reject,attempts=0,cancelled=0;
    const old={promise:new Promise((yes,no)=>{resolve=yes;reject=no;}),cancel(){cancelled++;}};
    const noop=()=>{}, messages=[];
    const env={draftTask,editorWrites,btSite:{},plainDraft:()=>null,navigator:{onLine:true},value:()=>'草稿',
      changed:noop,cancelConfirm:noop,cancelReverse:noop,gate:{revision:()=>1},translated:null,
      snapshot:()=>({text:'草稿'}),ensureUI:noop,usesContext:()=>false,webVariant:()=>'',cfg:{draft:'ai'},
      previewTask:{take:()=>null},clearPreview:noop,request:()=>{attempts++;return old;},
      notify:msg=>messages.push(msg),valid:()=>true,isAIProvider:()=>true,isRefusal:()=>true};
    const translate=moduleFactory('core/translate-draft','translateDraft',env);
    const done=translate({},true);
    assert.ok(draftTask.owns(old));
    draftTask.cancel();
    const fresh={};
    draftTask.track(fresh);
    const writer=editorWrites.begin();
    writer.target='Next message';
    if(failed)reject(Error('cancelled'));else resolve('late result');
    await done;
    assert.equal(attempts,1);
    assert.equal(cancelled,1);
    assert.deepEqual(messages,['正在翻译…']);
    assert.ok(draftTask.owns(fresh));
    assert.equal(editorWrites.target,'Next message');
    writer.close();
    draftTask.finish(fresh);
    assert.equal(draftTask.busy,false);
  }
});
test('confirmation expires for the owning draft and cannot transfer between editors',()=>{
  const callbacks=[];
  const create=moduleFactory('core/translate/activity','createDraftConfirmation',{
    setTimeout(fn,delay){assert.equal(delay,5000);return callbacks.push(fn);},clearTimeout(){}});
  let editor='a',hidden=0;
  const one=create(s=>s.editor===editor,()=>hidden++), other=create(()=>true,()=>{});
  one.prompt({editor});
  one.prompt({editor});
  callbacks[0]();
  assert.ok(one.matches());
  assert.equal(other.matches(),false);
  callbacks[1]();
  assert.equal(one.matches(),false);
  one.acceptWritten({editor});
  editor='b';
  one.invalidateChanged();
  editor='a';
  assert.equal(one.matches(),false);
  assert.equal(hidden,2);
});

test('only the original composer can restore its pair of drafts',()=>{
  const create=moduleFactory('core/composer-drafts','createComposerDrafts');
  const a=create(),b=create(),draft={value:'中文\n🥹'},held={value:'review'};
  a.rememberChat({key:'chat',draft,held,el:{},issued:true});
  assert.equal(b.get('chat'),undefined);
  assert.equal(a.get('chat').draft,draft);
  assert.equal(a.get('chat').held,held);
  assert.deepEqual(Object.keys(a.get('chat')),['draft','held']);
  b.rememberChat({key:'chat',draft:{value:''},held});
  a.clear();
  assert.equal(a.size,0);
  assert.equal(b.get('chat').held,held);
  b.rememberChat({key:'chat',draft:{value:''}});
  assert.equal(b.size,0);
  for(let i=0;i<101;i++)a.rememberChat({key:'k'+i,draft});
  assert.equal(a.size,100);
  assert.equal(a.get('k0'),undefined);
});

test('cancellation and late completion cannot consume a promoted preview or its successor',()=>{
  const create=moduleFactory('core/preview-job','createPreviewJob',{clearTimeout,setTimeout});
  const tasks=create(),other=create(),events=[];
  const first={matchesEdit:key=>key==='A',promote(){events.push('promoted');tasks.clear();},cancel(){events.push('wrong');}};
  const next={cancel(){events.push('cancelled');}};
  tasks.attach(first);
  assert.equal(other.take('A'),null);
  assert.equal(tasks.take('B'),null);
  assert.equal(tasks.take('A'),first);
  assert.equal(tasks.take('A'),null);
  tasks.attach(next);
  tasks.release(first);
  assert(tasks.owns(next));
  tasks.clear();tasks.clear();
  assert.deepEqual(events,['promoted','cancelled']);
});

test('a contact receipt cannot mark newer edits or unshown fields as saved',async()=>{
  const timers=new Set();
  const create=moduleFactory('crm/contact-session','createContactEdits',{
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)
  });
  const sent=[];
  let done;
  const edits=create({str:String,reportStatus(){},mutateContact(key,update,base){
    const next={...base};update(next);sent.push([key,next]);
    return new Promise(resolve=>{done=resolve;});
  }});
  const a={key:'one',contact:{name:'new'},base:{name:'old',notes:'before'},dirtyFields:new Set()};
  edits.touchField(a,'name');
  const first=edits.saveSession(a);
  a.contact.name='latest';
  edits.touchField(a,'name');
  done({name:'new',notes:'another update'});
  assert.equal(await first,true);
  assert.equal(a.dirty,true);
  assert.equal(a.base.notes,'before');
  assert.equal(a.base.name,'new');
  assert.equal(a.contact.name,'latest');
  assert.equal(timers.size,1,'one debounce timer per contact even across a late receipt');
  const retry=edits.saveSession(a);
  assert.equal(timers.size,0,'immediate write consumes the pending timer');
  done(null);
  assert.equal(await retry,false);
  assert(a.dirtyFields.has('name'));
  assert.equal(a.base.name,'new');
  const b={key:'two',dirtyFields:new Set()};
  edits.touchField(b,'name');
  edits.touchField(a,'name');
  edits.cancelSave(a);
  assert.equal(timers.size,1,'reloading one contact leaves the other timer intact');
  assert.deepEqual(sent.map(([key,item])=>[key,item.name]),[['one','new'],['one','latest']]);
});

test('independent translation queues skip cancelled work and release only once',()=>{
  const create=moduleFactory('core/hymt-queue','createHymtQueue');
  const a=create(),b=create(),order=[];
  let release,second;
  a.hyRun({},finish=>{release=finish;});
  const cancelled={priority:0};
  a.hyRun(cancelled,()=>order.push('wrong'));
  a.hyRun({priority:3},()=>order.push('background'));
  const foreground={priority:5};
  a.hyRun(foreground,finish=>{order.push('draft');second=finish;});
  b.hyRun({},()=>order.push('other'));
  cancelled.done=true;foreground.priority=1;a.sortHyQueue();
  release();release();
  assert.deepEqual(order,['other','draft']);
  second();
  assert.deepEqual(order,['other','draft','background']);
});

test('a delayed resize reports the current window, never the previously scheduled page',()=>{
  let state={activeId:11,layoutEpoch:1},scheduled,requests=0,cancelled=0;
  const reports=[];
  const bind=moduleFactory('workspace/host-layout','bindHostLayout',{
    window:{addEventListener(){}},ResizeObserver:class{observe(){}},getComputedStyle:()=>({}),
    requestAnimationFrame:cb=>{scheduled=cb;return ++requests;},cancelAnimationFrame:id=>{cancelled=id;}
  });
  const layout=bind({getBoundingClientRect:()=>({left:5,top:7,width:800,height:600})},
    {hostRect:r=>reports.push([r.activeId,r.epoch])},()=>state);
  layout.update(state);
  layout.update(state);
  for(let i=0;i<30;i++)layout.sendRect();
  assert.equal(requests,1);
  state={activeId:22,layoutEpoch:2};
  layout.update(state);
  assert.equal(cancelled,1,'switch replaces the queued old measurement');
  assert.deepEqual(reports,[[11,1],[22,2]]);
  // A callback already taken by the browser must still use the current owner.
  scheduled();
  assert.deepEqual(reports.at(-1),[22,2]);
  layout.sendRect();
  assert.equal(requests,2);
});
