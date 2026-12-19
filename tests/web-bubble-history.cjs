const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(process.argv[2]||path.join(__dirname,'../payload/resources/app/patch/contentscript/wbx-translate.js'),'utf8');
const production=source.slice(source.indexOf('    const historyCache='),source.indexOf('    let scanRound'));
function fixture(replies=[]){
 let calls=0,chat='a',history=['hello'],hot=null;
 const db=new Map(),records=new Map(),context={records,translationCache:require('../tools/translation-stability.cjs').translationCache,cache:require('../tools/translation-stability.cjs').translationCache(),pendingBubbles:new Map(),orphanJobs:[],configRev:0,cacheEpoch:0,cfg:{bubble:'hymt',persistCache:true},HAN:/中文/,TC:require(path.join(__dirname,'../payload/resources/app/patch/contentscript/bt-translate-core.js')),usesContext:p=>p==='hymt'||p==='deepl',original:n=>n.source,isAIProvider:()=>false,getRecentContext:()=>history,contextSignature:JSON.stringify,isIncoming:()=>true,webVariant:(lane,src,to,ctx)=>JSON.stringify([lane,to,ctx]),webChatKey:()=>chat,location:{pathname:'/t/thread'},getCachedBubble:()=>hot,setCachedBubble(){},correctionFor:()=>null,styleText(){},metric(){},notify(){},button(){},bubbleItself:()=>false,make:()=>({dataset:{},isConnected:true,append(){},remove(){}}),
 __btWrite:async m=>{if(m.op==='bubble-read')return {text:db.get(m.key)};if(m.op!=='bubble-seed'||!db.has(m.key))db.set(m.key,m.text);return {};},
 request:()=>({started:true,cancel(){},promise:Promise.resolve(replies[calls++]??'译文'+calls)})};
 vm.runInNewContext(production,context);
 return {context,records,db,clearMemory:()=>vm.runInNewContext("historyCache.clear()",context),setHistory:v=>history=v,setChat:v=>chat=v,setHot:v=>hot=v,calls:()=>calls,
 async draw(id,source,force=false){const node={source,isConnected:true,closest:s=>s.startsWith('[data-message-id]')&&id?{getAttribute:k=>k==='data-mid'?id:null}:null,after(row){row.previousElementSibling=this}};context.translateBubble(node,force);await new Promise(setImmediate);return records.get(node).output;}};
}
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
test('stable chat route without DOM message ids restores previously displayed text',async()=>{
 const f=fixture();assert.equal(await f.draw(null,'hi'),'译文1');f.setHistory(['older messages']);
 assert.equal(await f.draw(null,'hi'),'译文1');assert.equal(f.calls(),1);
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
 f.clearMemory();
 assert.equal(await f.draw(null,'hi'),record.output);assert.equal(f.calls(),1);
 label='2026-12-19T12:01:00Z';
 const dated={...record,...context.bubbleAnchor(node)};
 assert.equal(dated.time,label);
 label='2026-12-19T12:02:00Z';
 assert.equal(context.sameBubble(node,dated),false);
});

for(const code of [401,429])test('only failed or explicitly refreshed rows use changed settings after '+code,async()=>{
 const f=fixture(),{context:c,records}=f,calls=[];
 const node={source:'你好朋友',isConnected:true,closest:()=>null,after(row){row.previousElementSibling=this}};
 c.cfg.lang='en';
 c.request=(src,to,lane,force)=>{
   calls.push([c.cfg.bubble,to,force]);
   return {cancel(){},promise:calls.length===1?Promise.reject(Error('HTTP '+code)):Promise.resolve('ok'+calls.length)};
 };
 const run=async(force=false)=>{c.translateBubble(node,force);await new Promise(setImmediate);return records.get(node)};
 assert.equal((await run()).failed,true);
 c.configRev++;c.cfg.bubble='google';
 const ready=await run();assert.equal(ready.output,'ok2');
 Object.assign(c.cfg,{bubble:'deepl',draft:'google',model:'new',prompt:'new',translationContext:6,lang:'fr'});
 c.configRev++;c.cache.clear();
 assert.equal(await run(),ready);assert.equal(calls.length,2);
 f.clearMemory();assert.equal(await f.draw(null,node.source),'ok2');
 assert.equal((await run(true)).output,'ok3');
 f.clearMemory();assert.equal(await f.draw(null,node.source),'ok3');
 assert.deepEqual(calls,[['hymt','en',false],['google','en',false],['deepl','fr',true]]);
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
