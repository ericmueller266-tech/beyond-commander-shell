// Run against the prepared Signal web payload before zipping it.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path'),{pathToFileURL}=require('node:url');
(async()=>{
 const app=path.resolve(process.argv[2]);
 await checkCalls(app);
 const {linkDevice}=await import(pathToFileURL(path.join(app,'src/link-device.js')));
 const bridge={status:'recovery-required',cdp:{isConnected:false}};
 assert.equal((await linkDevice(bridge)).stage,'recovery-required');
 bridge.status='connecting';
 assert.equal((await linkDevice(bridge)).stage,'connecting');
 const nodes={},events={},calls=[];
 let next,stage='recovery-required',chat;
 const document={getElementById:id=>nodes[id]??={replaceChildren(){},removeAttribute(){}},
   addEventListener:(name,fn)=>events[name]=fn};
 const context={document,URL,URLSearchParams,AbortSignal,window:{addEventListener:document.addEventListener},
   location:{href:'http://127.0.0.1:7700/login',search:'',replace:url=>chat=url},
   setTimeout:fn=>next=fn,clearTimeout:()=>next=null,
   fetch:async(url,opts)=>{calls.push(opts.method+' '+url);return {ok:true,json:async()=>({stage})}}};
 const code=fs.readFileSync(path.join(app,'public/login.js'),'utf8').replace(/^import .*$/m,'');
 await vm.runInNewContext(code,{...context,installSignalNavigation(){}});
 assert.deepEqual(calls,['GET /api/link-device','POST /api/reconnect']);
 await next();await next();
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,1);
 assert.equal(nodes.retry.hidden,false);
 await nodes.retry.onclick();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,2);
 stage='qr';await next();assert.equal(nodes.retry.hidden,true);
 stage='waiting';await next();assert.equal(chat,undefined);
 events.pagehide();stage='ready';events.pageshow({persisted:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(new URL(chat).searchParams.get('chat'),'1');
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,2);
 // A stuck connecting stage can keep returning HTTP 200 with identical data.
 let time=100;
 calls.length=0;stage='connecting';chat=undefined;
 await vm.runInNewContext(code,{...context,Date:{now:()=>time},installSignalNavigation(){}});
 time+=44000;await next();
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,0);
 time+=2000;await next();
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,1);
 time+=60000;await next();
 assert.equal(nodes.retry.hidden,false);
 assert.equal(calls.filter(x=>x.startsWith('POST')).length,1);
 stage='ready';await next();
 assert.equal(new URL(chat).searchParams.get('chat'),'1');
 console.log('PASS stalled login retries once after 45 seconds');
 console.log('PASS Signal paused bridge, bounded retry, QR, page restore and chat handoff');
})().catch(e=>{console.error(e);process.exitCode=1});

async function checkCalls(app){
 const load=file=>import(pathToFileURL(path.join(app,file)));
 const {installPageSync492}=await load('src/page-sync.js');
 const {SignalBridge}=await load('src/bridge.js');
 const {createLiveSync492}=await load('public/live-sync.js');
 let change;
 const callsByConversation={},batch=[],listeners={},received=[],broadcast=[];
 const store={getState:()=>({calling:{callsByConversation},conversations:{}}),subscribe(fn){change=fn;return ()=>{};}};
 installPageSync492({reduxStore:store},event=>batch.push(event));
 callsByConversation.a={isIncoming:true,callState:'ringing',isVideoCall:true};change();change();
 delete callsByConversation.a;change();
 callsByConversation.b={callMode:'group',ringId:7,ringerAci:'synthetic'};change();
 assert.deepEqual(batch.filter(e=>e.type.startsWith('call')).map(e=>e.type),['call','call-end','call']);
 batch.find(e=>e.type==='call').unused='ignored';
 batch.push({type:'call',conversationId:''},{type:'call-end'},{type:'other'});
 for(let i=0;i<2;i++)batch.push({type:'messages',conversationId:'b'},{type:'conversations'});
 class Source{addEventListener(type,fn){listeners[type]=fn;}close(){}}
 const sync=createLiveSync492({EventSourceClass:Source,visible:()=>false,active:()=>null,
   onCall:e=>received.push(e),onCallEnd:e=>received.push(e)});
 const bridge=new SignalBridge();
 bridge.cdp={isConnected:true,evaluate:async()=>({installed:true,events:batch})};
 bridge._injected=true;
 bridge.on('event',event=>{broadcast.push(event);listeners.signal({data:JSON.stringify(event)});});
 sync.start();
 try{await bridge._drain();}finally{sync.stop();}
 const expected=[{type:'call',conversationId:'a',video:true,group:false},{type:'call-end',conversationId:'a'},
   {type:'call',conversationId:'b',video:true,group:true}];
 assert.deepEqual(received,expected);
 checkCallBanner(app,received);
 assert.deepEqual(broadcast,[...expected,{type:'conversations'},{type:'messages',conversationId:'b'}]);
 console.log('PASS Signal page to live sync: ordered call, end and group ring, coalesced refresh');
}

function checkCallBanner(app, [first,end,other]){
 const source=fs.readFileSync(path.join(app,'public/app.js'),'utf8');
 const start=source.indexOf('let callBanner ='),stop=source.indexOf('function fmtCallDuration(',start);
 assert.ok(start>=0&&stop>start,'missing prepared call banner handlers');
 let now=10000;
 const banners=[],notes=[],rings=new Set(),timers=new Map(),opened=[];
 class Notification{
   static permission='granted';
   constructor(){this.closed=false;notes.push(this);}
   close(){this.closed=true;}
 }
 const el=(tag,attrs,children=[])=>({
   ...attrs,children,dataset:{},classList:{add(){}},remove(){},
   addEventListener(name,fn){this[name]=fn;},querySelector(){return null;}
 });
 const page={Notification,window:{Notification,focus:()=>opened.push('focus')},el,
   document:{body:{appendChild:bar=>banners.push(bar)},addEventListener(){}},
   state:{conversations:[]},openConversation:id=>opened.push(id),Date:{now:()=>now},
   setInterval:fn=>{rings.add(fn);return fn;},clearInterval:fn=>rings.delete(fn),
   setTimeout:(fn,ms)=>{const key={};timers.set(key,{fn,ms});return key;},clearTimeout:key=>timers.delete(key)};
 // Only the prepared handlers run. No native notification, audio device or wall-clock timer.
 vm.runInNewContext(source.slice(start,stop),page);
 const ring=page.handleIncomingCall,hangup=page.handleCallEnded;
 ring(first);ring(first);
 assert.equal(notes.length,1,'duplicate ring');
 hangup({...end,conversationId:other.conversationId});
 assert.equal(notes[0].closed,false,'unrelated end');
 assert.equal(rings.size,1);
 hangup(end);
 assert.equal(notes[0].closed,true);
 assert.equal(rings.size,0);
 now+=500;
 ring(first);
 const redial={banners:banners.length,ringing:rings.size};
 ring(other);
 banners.at(-1).children.find(node=>node.class==='bt-call-close').click();
 const dismissed=notes.at(-1).closed;
 ring(first);
 const replaced=notes.at(-1);
 ring(other);
 hangup(end);
 assert.equal(notes.at(-1).closed,false,'late end must not dismiss the current caller');
 assert.deepEqual(opened,[],'ring must not take focus');
 [...timers.values()].find(t=>t.ms===75000).fn();
 assert.deepEqual({redial,dismissed,replaced:replaced.closed,expired:notes.at(-1).closed,ringing:rings.size},
   {redial:{banners:2,ringing:1},dismissed:true,replaced:true,expired:true,ringing:0});
 ring(other);
 notes.at(-1).onclick();
 assert.deepEqual(opened,['focus',other.conversationId]);
 console.log('PASS Signal call banner: quick redial, dismissal, replacement, timeout and explicit focus');
}
