// Run against the prepared Signal web payload before zipping it.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const path=require('node:path'),{pathToFileURL}=require('node:url');
(async()=>{
 const app=path.resolve(process.argv[2]);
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
