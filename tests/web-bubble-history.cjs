const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(process.argv[2]||path.join(__dirname,'../payload/resources/app/patch/contentscript/wbx-translate.js'),'utf8');
const production=fs.readFileSync(path.join(__dirname,'../frontend/core/translation-pipeline.js'),'utf8')+'\n'+source.slice(source.indexOf('    const historyCache='),source.indexOf('    let scanRound'));
function fixture(replies=[]){
 let calls=0,chat='a',history=['hello'],hot=null;
 const db=new Map(),records=new Map(),context={records,messageRules:{},translationCache:require('./fixtures/frontend.cjs').translationCache,cache:require('./fixtures/frontend.cjs').translationCache(),pendingBubbles:new Map(),orphanJobs:new Set(),cacheGeneration:0,configRev:0,cacheEpoch:0,cfg:{bubble:'hymt',persistCache:true},HAN:/中文/,TC:require(path.join(__dirname,'../payload/resources/app/patch/contentscript/bt-translate-core.js')),usesContext:p=>p==='hymt'||p==='deepl',original:n=>n.source,isAIProvider:()=>false,getRecentContext:()=>history,contextSignature:JSON.stringify,isIncoming:()=>true,webVariant:(lane,src,to,ctx)=>JSON.stringify([lane,to,ctx]),webChatKey:()=>chat,location:{pathname:'/t/thread'},getCachedBubble:()=>hot,setCachedBubble(){},correctionFor:()=>null,styleText(){},metric(){},notify(){},button(){},bubbleItself:()=>false,make:()=>Object.assign(new EventTarget(),{dataset:{},isConnected:true,matches:()=>false,append(){},remove(){}}),
 __btWrite:async m=>{if(m.op==='bubble-read')return {text:db.get(m.key)};if(m.op!=='bubble-seed'||!db.has(m.key))db.set(m.key,m.text);return {};},
 request:()=>({started:true,cancel(){},promise:Promise.resolve(replies[calls++]??'译文'+calls)})};
 const policy=fs.readFileSync(path.join(__dirname,'../frontend/core/send-policy.js'),'utf8').match(/const hanOk = .*;/)[0];
 vm.runInNewContext(policy+'\n'+production,context);
 return {context,records,db,clearMemory:()=>vm.runInNewContext("historyCache.clear()",context),setHistory:v=>history=v,setChat:v=>chat=v,setHot:v=>hot=v,calls:()=>calls,
 async draw(id,source,force=false){const node={source,isConnected:true,closest:s=>s.startsWith('[data-message-id]')&&id?{getAttribute:k=>k==='data-mid'?id:null}:null,after(row){row.previousElementSibling=this}};context.translateBubble(node,force);await new Promise(setImmediate);return records.get(node).output;}};
}
test('Han warnings use the send language and never become cached translations',async()=>{
 const f=fixture(),c=f.context;
 c.isIncoming=()=>false;
 c.make=()=>Object.assign(new EventTarget(),{style:{},dataset:{},setAttribute(){},isConnected:true,matches:()=>false,append(){},remove(){}});
 for(const [lang,text] of [['en','hello 王'],['ja','今天晚上'],['ar','𠀀'],['ko','好']]){
   c.cfg.lang=lang;
   assert.equal(await f.draw(lang,text),undefined);
   assert.equal([...f.records.values()].at(-1).warning,true);
 }
 assert.equal(f.calls(),0);assert.equal(f.db.size,0);
 for(const [lang,text] of [['en','Sounds good'],['ja','明日会いましょう'],['yue','我搵你'],['zh-CN','你好']]){
   c.cfg.lang=lang;
   assert.ok(await f.draw(lang,text));
 }
 c.cfg.lang='fr';c.isIncoming=()=>true;
 assert.ok(await f.draw('in','你好'));
 assert.equal(f.calls(),5);
});
test('another tab clearing the cache prevents late writes into the new epoch',async()=>{
 const {context:c,draw,db}=fixture(),saved=[];
 let finish;
 c.setCachedBubble=(src,to,out)=>saved.push(out);
 c.request=()=>({started:true,cancel(){},promise:new Promise(resolve=>{finish=resolve})});
 await draw('1','First message');
 c.cacheEpoch++;
 finish('旧译文');
 await new Promise(setImmediate);
 assert.equal(db.size,0);
 assert.deepEqual(saved,[]);
 await draw('2','Second message');
 finish('新译文');
 await new Promise(setImmediate);
 assert.equal(db.size,1);
 assert.deepEqual(saved,['新译文']);
});

test('virtualized rows release subscribers and share one queued translation across 100 remounts',async()=>{
 const {context:c,records}=fixture();
 c.cfg.persistCache=false;
 let requests=0,cancelled=0,finish;
 c.request=()=>{requests++;return {started:false,cancel(){cancelled++},promise:new Promise(r=>finish=r)}};
 const mount=()=>{
   const el={source:'Long message',isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this}};
   c.translateBubble(el);
   return el;
 };
 for(let i=0;i<100;i++){
   const node=mount();
   assert.equal(c.orphanJobs.size,0);
   c.discardRecord(node,records.get(node));
   assert.equal(c.orphanJobs.size,1);
   assert.equal([...c.pendingBubbles.values()][0].watchers.size,0);
 }
 const first=mount(),second=mount();
 c.discardRecord(first,records.get(first));
 assert.equal(c.orphanJobs.size,0);
 assert.equal(requests,1);assert.equal(cancelled,0);
 finish('完成');
 await new Promise(setImmediate);
 assert.equal(records.get(second).output,'完成');
 assert.equal(c.pendingBubbles.size,0);
 assert.equal(c.orphanJobs.size,0);
});
test('eviction cancels only queued jobs without subscribers and remount cannot rejoin a cancelled job',async()=>{
 const {context:c,records}=fixture();
 c.cfg.persistCache=false;
 const cancelled=[],resolve=[];
 c.request=src=>({started:src==='active',cancel(){cancelled.push(src)},promise:new Promise(r=>resolve.push(r))});
 const mount=source=>{
   const el={source,isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this}};
   c.translateBubble(el);
   return el;
 };
 for(const source of ['active',...Array.from({length:41},(_,i)=>'message '+i)]){
   const node=mount(source);
   c.discardRecord(node,records.get(node));
 }
 assert.deepEqual(cancelled,['message 0']);
 assert.equal(c.orphanJobs.size,40);
 const current=mount('message 0');
 assert.equal(resolve.length,43);
 resolve[1]('旧结果');
 await new Promise(setImmediate);
 assert.equal(records.get(current).ready,false);
 resolve.at(-1)('新结果');
 await new Promise(setImmediate);
 assert.equal(records.get(current).output,'新结果');
});
test('an epoch recycled after a storage reset does not accept a late history or cache write',async()=>{
 const {context:c,draw,db}=fixture(),saved=[],pending=[];
 c.setCachedBubble=(src,to,out)=>saved.push(out);
 c.request=()=>({started:true,cancel(){},promise:new Promise(resolve=>pending.push(resolve))});
 await draw('single','First message');
 c.cacheGeneration+=2;
 await draw('single','First message');
 assert.equal(pending.length,2);
 pending[1]('新译文');
 await new Promise(setImmediate);
 pending[0]('旧译文');
 await new Promise(setImmediate);
 assert.deepEqual([...db.values()],['新译文']);
 assert.deepEqual(saved,['新译文']);
 assert.equal(await draw('single','First message'),'新译文');
});
test('hover promotes a pending history row once',async()=>{
 const {context:c}=fixture();
 let row,promotions=0;
 c.request=()=>({promote(){promotions++},promise:new Promise(()=>{}),cancel(){}});
 const el={source:'Hello there',isConnected:true,closest:()=>null,after(node){row=node;row.previousElementSibling=this}};
 c.translateBubble(el);
 await new Promise(setImmediate);
 row.dispatchEvent(new Event('pointerenter'));
 row.dispatchEvent(new Event('pointerenter'));
 assert.equal(promotions,1);
});
test('refresh releases old requests and hover listeners on an unhovered row',async()=>{
 const {context:c,records}=fixture();
 const {getEventListeners}=require('node:events');
 const el={source:'Long thread',isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this}};
 const pending=[];
 c.request=()=>({promise:new Promise(resolve=>pending.push(resolve)),cancel(){}});
 for(let i=0;i<100;i++){
   c.translateBubble(el,true);
   const current=records.get(el);
   assert.equal(getEventListeners(current.row,'pointerenter').length,1);
   if(i%2===0)continue;
   pending[i-1]('obsolete');
   await new Promise(setImmediate);
   assert.equal(getEventListeners(current.row,'pointerenter').length,1);
   pending[i]('current');
   await new Promise(setImmediate);
   assert.equal(current.output,'current');
   assert.equal(getEventListeners(current.row,'pointerenter').length,0);
   assert.equal(current.job,null);
   assert.equal(current.release,null);
   assert.equal(current.pk,null);
   assert.equal(c.pendingBubbles.size,0);
 }
});
test('changing target replaces an already translated Chinese row',async()=>{
 const {context:c,records,calls}=fixture();
 const el={source:'你好世界',isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this}};
 for(const lang of ['en','fr']){
   c.cfg.lang=lang;c.configRev++;c.translateBubble(el);await new Promise(setImmediate);
   assert.equal(records.get(el).to,lang);
 }
 assert.equal(calls(),2);
 assert.equal(records.get(el).output,'译文2');
 c.cfg.lang='en';c.configRev++;c.translateBubble(el);await new Promise(setImmediate);
 assert.equal(records.get(el).output,'译文1');
 assert.equal(calls(),2);
});
test('settings keep completed rows and apply new prompts only to pending, new and forced requests',async()=>{
 const {context:c,records}=fixture(), calls=[];
 let cancelled=0,scans=0;
 const node=source=>({source,isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this;row.remove=()=>row.isConnected=false}});
 const done=node('old'),pending=node('pending'),fresh=node('new');
 const noop=()=>{};
 const activity=source.slice(source.indexOf('function createTranslationSlot()'),source.indexOf('function createDraftConfirmation('));
 const {draftTask,draftHistory}=vm.runInNewContext(activity+'\n({draftTask:createTranslationSlot(),draftHistory:createDraftHistory()})');
 Object.assign(c,{epoch:0,productivity:null,recovery:null,draftTask,draftHistory,cancelConfirm:noop,cancelReverse:noop,
   clearPreview:noop,cancelReply:noop,scheduleScan(){scans++},save:async()=>true,
   request(src,to,lane,force){
     calls.push([src,c.cfg.bubble,c.cfg.prompts.bubble,force]);
     return {cancel(){cancelled++},promise:calls.length===2?new Promise(()=>{}):Promise.resolve('译文'+calls.length)};
   }});
 for(const name of ['invalidate','clearBubbles','saveCfg']){
   const start=source.indexOf('    '+(name==='saveCfg'?'async ':'')+'function '+name+'(');
   assert.ok(start>=0,name);
   vm.runInNewContext(source.slice(start,source.indexOf('\n    }',start)+6),c);
 }
 const draw=async(el,force=false)=>{c.translateBubble(el,force);await new Promise(setImmediate);return records.get(el)};
 c.cfg.prompts={bubble:'before'};
 const first=await draw(done);
 await draw(pending);
 c.cfg.bubble='openai';c.cfg.prompts.bubble='after';
 await c.saveCfg();
 assert.equal(cancelled,1);assert.equal(scans,1);assert.ok(!records.has(pending));
 assert.equal(await draw(done),first);assert.ok(first.row.isConnected);assert.equal(calls.length,2);
 await draw(pending);await draw(fresh);
 delete c.cfg.prompts.bubble;await c.saveCfg();
 assert.equal(await draw(done),first);assert.equal(first.output,'译文1');
 assert.equal((await draw(done,true)).output,'译文5');
 assert.deepEqual(calls.slice(2),[['pending','openai','after',false],['new','openai','after',false],['old','openai',undefined,true]]);
 c.cfg.bubble='off';await c.saveCfg();assert.equal(records.size,0);assert.equal(first.row.isConnected,false);
 c.cfg.bubble='openai';await draw(fresh);c.clearBubbles();assert.equal(records.size,0);
});

test('restores a rendered message after context, row and chat changes; explicit refresh replaces it',async()=>{
 const f=fixture();assert.equal(await f.draw('1','hello'),'译文1');f.setHistory(['new history']);f.setHot('旧的短期缓存');
 assert.equal(await f.draw('1','hello'),'译文1');f.setHot(null);f.setChat('b');assert.equal(await f.draw('1','hello'),'译文2');
 f.setChat('a');f.clearMemory();assert.equal(await f.draw('1','hello'),'译文1');assert.equal(f.calls(),2);
 assert.equal(await f.draw('1','hello',true),'译文3');assert.equal(await f.draw('1','hello'),'译文3');
 assert.equal(await f.draw('1','edit'),'译文4');assert.equal(f.calls(),4);
});
test('ignore unchanged English history and bound local retries',async()=>{
 const src='whataburger - bad rhia',f=fixture([src,src,src,'译文']);
 f.setHot(src);
 assert.equal(await f.draw('1',src),'');assert.equal(f.calls(),2);
 assert.equal(await f.draw('1',src),'译文');assert.equal(f.calls(),4);
 assert.equal(await f.draw('1',src),'译文');assert.equal(f.calls(),4);
 const num=fixture(['11']);assert.equal(await num.draw('1','11'),'11');assert.equal(num.calls(),1);
});
test('without DOM message ids restore only the same context, including after a reload',async()=>{
 const f=fixture();assert.equal(await f.draw(null,'hi'),'译文1');
 assert.equal(await f.draw(null,'hi'),'译文1');assert.equal(f.calls(),1);
 f.setHistory(['older messages']);
 assert.equal(await f.draw(null,'hi'),'译文2');assert.equal(f.calls(),2);
 f.clearMemory();f.setHistory(['hello']);
 assert.equal(await f.draw(null,'hi'),'译文1');assert.equal(f.calls(),2);
});

test('relative labels never replace a live row or partition its archive',async()=>{
 const f=fixture(),{context,records}=f;
 context.location.pathname='/inbox';
 let label='刚刚',removed=0;
 const envelope={getAttribute:()=>label,querySelector:()=>({getAttribute:()=>label})};
 const node={source:'hi',isConnected:true,closest:q=>q.startsWith('[data-pre-plain-text]')?envelope:null,
   after(row){row.previousElementSibling=this;row.remove=()=>removed++}};
 context.translateBubble(node);
 const record=records.get(node);
 f.setHistory(['new message during request']);
 context.translateBubble(node);
 assert.equal(records.get(node),record);
 await new Promise(setImmediate);
 for(label of ['1分钟','3分钟','just now','1m','2 min','3 min ago','昨天']){
   f.setHistory([label]);
   assert.ok(context.sameBubble(node,record));
   context.translateBubble(node);
   assert.equal(records.get(node),record);
 }
 assert.equal(removed,0);assert.equal(f.calls(),1);assert.equal(record.ready,true);
 f.clearMemory();f.setHistory(['hello']);
 assert.equal(await f.draw(null,'hi'),record.output);assert.equal(f.calls(),1);
 label='2026-12-19T12:01:00Z';
 const dated={...record,...context.bubbleAnchor(node)};
 assert.equal(dated.time,label);
 label='2026-12-19T12:02:00Z';
 assert.equal(context.sameBubble(node,dated),false);
});

for(const code of [401,429])for(const id of [null,'stable'])test('only failed or explicitly refreshed rows use changed settings after '+code+' id='+id,async()=>{
 const f=fixture(),{context:c,records}=f,calls=[];
 if(!id)f.setHistory([]);
 const node={source:'你好朋友',isConnected:true,closest:q=>id&&q.startsWith('[data-message-id]')?{getAttribute:()=>id}:null,after(row){row.previousElementSibling=this}};
 c.cfg.lang='en';
 c.request=(src,to,lane,force)=>{
   calls.push([c.cfg.bubble,to,force]);
   return {cancel(){},promise:calls.length===1?Promise.reject(Error('HTTP '+code)):Promise.resolve('ok'+calls.length)};
 };
 const run=async(force=false)=>{c.translateBubble(node,force);await new Promise(setImmediate);return records.get(node)};
 assert.equal((await run()).failed,true);
 c.configRev++;c.cfg.bubble='google';
 const ready=await run();assert.equal(ready.output,'ok2');
 Object.assign(c.cfg,{bubble:'deepl',draft:'google',model:'new',prompt:'new',translationContext:6});
 c.configRev++;c.cache.clear();
 assert.equal(await run(),ready);assert.equal(calls.length,2);
 f.clearMemory();assert.equal(await f.draw(id,node.source),'ok2');
 c.cfg.lang='fr';c.configRev++;
 assert.equal((await run()).output,'ok3');
 assert.equal((await run(true)).output,'ok4');
 f.clearMemory();assert.equal(await f.draw(id,node.source),'ok4');
 assert.deepEqual(calls,[['hymt','en',false],['google','en',false],['deepl','fr',false],['deepl','fr',true]]);
});

test('Signal desktop timed messages stay in page memory across chat and settings changes',async()=>{
 const f=fixture();
 f.context.__sdGate={temporary:()=>true};
 f.context.setCachedBubble=()=>assert.fail('temporary message written to hot storage');
 assert.equal(await f.draw('1','hi'),'译文1');
 f.context.configRev++;f.context.cfg.bubble='google';
 f.setChat('b');assert.equal(await f.draw('1','hi'),'译文2');
 f.setChat('a');assert.equal(await f.draw('1','hi'),'译文1');
 assert.equal(f.calls(),2);assert.equal(f.db.size,0);
 f.clearMemory();assert.equal(await f.draw('1','hi'),'译文3');
});
