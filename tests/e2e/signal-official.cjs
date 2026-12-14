// Isolated GitHub Windows runner only. Never connect to a user's existing session.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{setTimeout:wait}=require('node:timers/promises');
assert.equal(process.env.GITHUB_ACTIONS,'true');
const source=fs.readFileSync('payload/resources/app/patch/inject/signal-desktop.js','utf8');
const children=[];
function diagnostics(){
 for(let i=0;i<2;i++){
   const root=path.join(process.env.RUNNER_TEMP,'test-signal-'+i,'logs');
   if(!fs.existsSync(root))continue;
   for(const f of fs.readdirSync(root).filter(f=>f.endsWith('.log')).slice(-2)){
     const rows=fs.readFileSync(path.join(root,f),'utf8').trim().split('\n').flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}});
     console.log('startup',i,rows.length,rows.filter(x=>/shut|quit|restart|clos|hang|fail|crash|update|window|tray|error/i.test(x.msg)).slice(-30).map(x=>String(x.msg).slice(0,115).replace(/https?:\S+|[a-zA-Z0-9_=+-]{18,}/g,'…')));
   }
 }
}
async function check(i){
 const dir=path.join(process.env.RUNNER_TEMP,'test-signal-'+i);
 fs.mkdirSync(dir,{recursive:true});
 const mark=path.join(dir,'profile-identity');
 const database=path.join(dir,'sql','db.sqlite');
 if(process.argv[2]==='upgrade')assert(fs.statSync(database).size>0);
 if(process.argv[2]==='upgrade')assert.equal(fs.readFileSync(mark,'utf8'),String(i));
 else fs.writeFileSync(mark,String(i));
 const port=17540+i;
 // Only this signed, offline, empty runner fixture opts into preview capture.
 const preview=i===0&&process.argv[2]==='upgrade'&&fs.existsSync('launch-smoke/LaunchSmoke.exe');
 const child=spawn(process.env.CLIENT,[...(preview?['--disable-screen-security']:[]),'--user-data-dir='+dir,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--start-in-tray','--disable-gpu','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows'],{windowsHide:true,stdio:'ignore'});
 children.push(child);child.on('exit',(code,sig)=>console.log('client exit',i,code,sig));
 let target;
 for(let n=0;n<60;n++){
   await wait(500);assert.equal(child.exitCode,null);
   const list=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).catch(()=>[]);
   target=list.find(t=>t.type==='page'&&t.url.startsWith('file:')&&new URL(t.url).pathname.endsWith('/background.html'));
   if(target)break;
 }
 assert(target,'missing main renderer');console.log('renderer found',i);
 console.log('local endpoint',new URL(target.webSocketDebuggerUrl).hostname);const sock=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((ok,no)=>{sock.onopen=ok;sock.onerror=no});
 let n=0;const jobs=new Map();
 const events=[];sock.onmessage=e=>{const {id,result,error,method,params}=JSON.parse(e.data);if(method){events.push({method,params});return;}if(!jobs.has(id))return;const done=jobs.get(id);jobs.delete(id);done(result,error)};
 const rpc=(method,params={})=>new Promise((resolve,reject)=>{
   const id=++n;const timer=setTimeout(()=>reject(Error('timeout '+method)),12000);timer.unref();
   jobs.set(id,(v,e)=>{clearTimeout(timer);if(e)reject(Error(method+': '+e.message));else resolve(v)});
   sock.send(JSON.stringify({id,method,params}));
 });
 await rpc('Page.enable');
 // Wait for Signal startup and profile migration before touching the renderer.
 await wait(8000);
 assert(fs.statSync(database).size>0);
 const targets=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
 console.log('renderer state',i,child.exitCode,targets.map(t=>[t.type,t.id===target.id,t.url.includes('background.html')]));
 const before=await rpc('Runtime.evaluate',{expression:'[document.readyState,!!document.body]',returnByValue:true});
 console.log('native renderer before patch',i,before.result.value);
 await rpc('Page.addScriptToEvaluateOnNewDocument',{source,worldName:'bt_patch',runImmediately:true});
 const {frameTree}=await rpc('Page.getFrameTree');
 const {executionContextId:contextId}=await rpc('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
 const run=async expression=>{
   const r=await rpc('Runtime.evaluate',{contextId,expression,returnByValue:true}).catch(e=>{throw Error(e.message+' '+(expression.length>120?'bootstrap':expression))});
   if(r.exceptionDetails)throw Error('renderer script error at '+r.exceptionDetails.lineNumber+' '+r.exceptionDetails.exception?.className);
   return r.result.value;
 };
 await run(source);
 let ready=false,hello=false;
 for(let j=0;j<100;j++){
   const r=await rpc('Runtime.evaluate',{contextId,expression:'Promise.race([__btPump(),new Promise(ok=>setTimeout(()=>ok([]),180))])',awaitPromise:true,returnByValue:true});
   for(const m of r.result.value||[]){
     if(m.op==='hello')hello=true;
     if(m.id)await run('__btReply('+Number(m.id)+',true,{})');
   }
   if(hello&&await run('__sdGate.beat()')){ready=true;break;}
 }
 console.log('profile',i,'handshake',hello,'UI',ready);
 assert(ready);await wait(4500);console.log('checking heartbeat',i);assert(await run('__sdGate.beat()'));
 assert.equal(await run('document.querySelectorAll("#ct-ui").length'),1);
 // 信号桌面端跟着指挥舱换深浅色（BT_SD_THEME_V1，Core.SignalDesktop.cs SdTheme）：官方主题接口在 Electron 隔离环境里
 {
   events.length=0;await rpc('Runtime.enable');await wait(300);await rpc('Runtime.disable');
   const ids=events.filter(e=>e.method==='Runtime.executionContextCreated').map(e=>e.params.context).sort((a,b)=>(a.auxData?.isDefault?1:0)-(b.auxData?.isDefault?1:0)).map(c=>c.id);
   const setTheme=async want=>{for(const id of ids){const r=await rpc('Runtime.evaluate',{contextId:id,awaitPromise:true,returnByValue:true,expression:"(async()=>{const E=globalThis.Events;if(!E||typeof E.setThemeSetting!=='function')return 'no-api';const cur=await E.getThemeSetting();await E.setThemeSetting('"+want+"');try{globalThis.reduxActions?.user?.userChanged?.({theme:'"+want+"'});}catch{}return 'set from '+cur;})()"}).catch(e=>({error:e.message}));const v=r?.result?.value;if(v&&v!=='no-api')return v;}return 'no-api';};
   const bodyTheme=async()=>(await rpc('Runtime.evaluate',{expression:"document.body.className",returnByValue:true})).result.value;
   console.log('theme contexts',i,ids.length,'before',await bodyTheme());
   const r1=await setTheme('dark');await wait(1500);const dark=await bodyTheme();
   const r2=await setTheme('light');await wait(1500);const light=await bodyTheme();
   console.log('theme switch',i,r1,dark,'|',r2,light);
   assert.notEqual(r1,'no-api','Signal theme API not reachable');
   assert(/dark-theme/.test(dark)&&/light-theme/.test(light),'Signal theme did not follow: '+dark+' / '+light);
   await setTheme('system');
 }
 if(i===0&&process.argv[2]==='upgrade'&&fs.existsSync('launch-smoke/LaunchSmoke.exe')){
   const view=()=>run('[document.visibilityState,innerWidth,innerHeight,document.querySelector("#app")?.childElementCount,document.body.innerText.length,document.querySelectorAll("body > *:not([data-tr-owned])").length]');
   const describe=()=>run(`Array.from(document.body.children).map(n=>[n.tagName,n.id,n.className,n.childElementCount,n.getBoundingClientRect().height,getComputedStyle(n).visibility]).concat([['rail',document.querySelector('#bt-rail')?.getBoundingClientRect().width]])`);
   console.log('before embed',await view(),JSON.stringify(await describe()));
   const trace=setInterval(async()=>console.log('frame view',await view(),await run("document.querySelector('#app-container')?.firstElementChild?.className")),1500);
   const timer=setInterval(()=>run('__sdGate.beat()').catch(()=>{}),1000);
   try{
     const host=spawn('launch-smoke/LaunchSmoke.exe',['--signal-preview',String(child.pid)],{stdio:'inherit',windowsHide:true});
     await new Promise((resolve,reject)=>{host.on('error',reject);host.on('exit',code=>code===0?resolve():reject(Error('native preview '+code)))});
   }finally{clearInterval(trace);clearInterval(timer);}
   console.log('after release',await view());
   assert(await run("!document.querySelector('#bt-rail')?.getClientRects().length&&!document.documentElement.classList.contains('bt-railed')"),'unexpected toolbar on unlinked Signal');
   assert(await run("document.querySelector('#app-container')?.innerText.trim().length>0"));
 }
 await run('__sdGate.stop()');console.log('released',i);
 sock.close();
 const info=await fetch('http://127.0.0.1:'+port+'/json/version').then(r=>r.json());
 const control=new WebSocket(info.webSocketDebuggerUrl);
 await new Promise((ok,no)=>{control.onopen=ok;control.onerror=no});
 control.send(JSON.stringify({id:1,method:'Browser.close'}));
 for(let j=0;j<60&&child.exitCode===null;j++)await wait(250);control.close();console.log('clean exit',i,child.exitCode);assert.equal(child.exitCode,0);
}
const timer=setTimeout(()=>{for(const c of children)c.kill();process.exit(1)},75000);
Promise.all([check(0),check(1)]).then(()=>console.log('PASS official Signal',process.argv[2])).catch(e=>{console.error(e.message);diagnostics();process.exitCode=1}).finally(()=>{clearTimeout(timer);for(const c of children)c.kill();});
