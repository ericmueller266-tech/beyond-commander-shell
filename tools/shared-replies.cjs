const fs=require('node:fs'),path=require('node:path');

// Embedded in both clients. Serialize writes and pull notifications so an older
// response can never replace a more recent edit. Only these two arrays leave the page.
function connectReplies({send,read,apply,offlineKey}){
 const pick=({phrases,terms})=>({phrases,terms});
 let revision=0,tail=Promise.resolve(),pending=false,dirty=false;
 const enqueue=work=>{const result=tail.then(work);tail=result.catch(()=>{});return result;};
 function queued(){
   if(!offlineKey)return null;
   try{return JSON.parse(localStorage.getItem(offlineKey)||'null');}catch{return null;}
 }
 async function exchange(edit){
   const current=read(),saved=queued();
   const delta=saved?{before:saved.before,next:edit?.next||saved.next}:edit;
   let result;
   try{
     result=await send({revision,...(!revision?{legacy:delta?.before||pick(current)}:{}),...delta});
   }catch(e){
     if(!edit) return;
     if(!offlineKey)throw e;
     localStorage.setItem(offlineKey,JSON.stringify(delta));
     await apply(delta.next,true);
     return;
   }
   if(result?.error)throw Error(result.error);
   if(!result?.unchanged){
     if(!result?.revision||!Array.isArray(result.phrases)||!Array.isArray(result.terms))throw Error('共享库未就绪');
     await apply(pick(result),!!edit);
     revision=result.revision;
   }
   if(saved)localStorage.removeItem(offlineKey);
 }
 const refresh=()=>{
   if(pending){dirty=true;return;}
   pending=true;
   enqueue(()=>exchange(null)).catch(()=>{}).finally(()=>{pending=false;if(dirty){dirty=false;refresh();}});
 };
 window.addEventListener('focus',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
 if(offlineKey)setInterval(()=>{if(!document.hidden&&!pending)refresh();},3000);
 else globalThis.__btRefreshReplies=refresh;
 refresh();
 return next=>{
   const before=pick(read());
   return enqueue(async()=>{
     await exchange({before,next:pick(next)});
     if(read().autoReview!==next.autoReview)await apply({...pick(read()),autoReview:next.autoReview},true);
     return true;
   });
 };
}

function install(dir,signal){
 const file=path.join(dir,signal?'public/workspace-tools.js':'patch/contentscript/wbx-translate.js');
 function edit(f,fn){
   const text=fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
   const value=fn(text);
   if(value===text)throw Error('Missing shared replies hook '+f);
   fs.writeFileSync(f,value);
 }
 const language="['yue','粤语（香港）']";
 edit(signal?path.join(dir,'public/translation-productivity.js'):file,s=>{
   const langs=s.match(/const TERM_LANGUAGES=.*?;/)[0];
   const extra=signal?language:"['it','意大利语'],['nl','荷兰语'],['pl','波兰语'],['tr','土耳其语'],['ar','阿拉伯语'],['id','印尼语'],['vi','越南语'],['th','泰语'],['ms','马来语'],['hi','印地语'],['tl','菲律宾语']";
   return s.replace(langs,langs.includes(signal?"['yue'":"['tl'")?langs:langs.replace("['*',",extra+",['*',"))
    .replace('已保存，仅保存在当前网站或聊天地址','已保存')
    .replace('return{open,close,isOpen:','return{open,close,refreshLibrary(){if(!root.hidden&&!editor&&!saving&&(active==="phrases"||active==="terms"))render();},isOpen:');
 });
 const transport=signal?"send:request=>api('/api/commander-replies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)}),offlineKey:configKey+':unsynced'":"send:request=>globalThis.__btRuntime.sharedReplies(request)";
 const setup=connectReplies.toString()+'\n'+
 'const saveSharedReplies=connectReplies({'+transport+',read:()=>cfg.productivity,apply:async (lists,local)=>{'+
 'const old=cfg,changed=JSON.stringify(cfg.productivity.terms)!==JSON.stringify(lists.terms);'+
 'cfg={...cfg,productivity:normalizeProductivity({...cfg.productivity,...lists})};'+
 (signal?"if(!saveCfg(changed)){cfg=old;throw Error('本机保存失败');}":"if(changed){configRev++;invalidate();cache.clear();scheduleScan();}if(local)await saveCfg(false);")+
 'if(changed){review=null;productivity.invalidate();}productivity.refreshLibrary();'+
 (signal?'':"if(dockOpenTab()==='replies')dockPanes.replies?.refreshSharedList?.();")+'}});\n';
 edit(file,s=>{
   const from=signal?'const productivity=createProductivityTools({':'productivity=createProductivityTools({';
   const start=s.indexOf(from),i=s.indexOf('setValue:',start),j=s.indexOf('insertPhrase:',i);
   if(start<0||i<0||j<i||j-i>700||!s.slice(i,j).includes('productivity:next'))throw Error('Productivity setter changed');
   if(!signal)s=s.replace('const all = replyRows();','let all = replyRows();pane.refreshSharedList=()=>{all=replyRows();paint();};');
   return s.slice(0,start)+setup+s.slice(start,i)+'setValue:saveSharedReplies,\n'+s.slice(j);
 });
 if(!signal){
   edit(path.join(dir,'patch/inject/bt-runtime.js'),s=>s.replace('globalThis.__btRuntime = {',"globalThis.__btRuntime = {\n  sharedReplies:data=>host('sharedReplies',data,6000),"));
 }else{
   edit(path.join(dir,'src/server.js'),s=>s.replace("    if (pathname === '/api/translation-library'",String.raw`
    if (pathname === '/api/commander-replies' && req.method === 'POST') {
      if(req[LAN_AUTH]||!localLibraryRequest(req)||!req.headers['content-type']?.startsWith('application/json'))return sendJson(res,403,{error:'仅本机可使用共享回复'});
      const request=await readBody(req,4*1024*1024);
      try {
        const {connect}=await import('node:net');
        const value=await new Promise((resolve,reject)=>{
          const socket=connect('\\\\.\\pipe\\BeyondCommander.Replies.v1');
          const timer=setTimeout(()=>socket.destroy(Error('timeout')),4500);
          socket.on('close',()=>clearTimeout(timer));
          socket.once('error',reject);
          socket.once('connect',()=>{
            const bytes=Buffer.from(JSON.stringify({account:contactStore.identity(),request}));
            const size=Buffer.alloc(4);size.writeUInt32LE(bytes.length);
            socket.write(Buffer.concat([size,bytes]));
          });
          let result='';
          socket.setEncoding('utf8');
          socket.on('data',chunk=>{
            result+=chunk;
            if(result.length>5*1024*1024)return socket.destroy(Error('oversize'));
            if(result.endsWith('\n')){
              try{resolve(JSON.parse(result));}catch(e){reject(e);}
              socket.destroy();
            }
          });
          socket.on('end',()=>reject(Error('disconnected')));
        });
        return sendJson(res,200,value);
      }catch{return sendJson(res,503,{error:'指挥舱未连接'});}
    }
    if (pathname === '/api/translation-library'`));
 }
}
module.exports=install;
module.exports.connectReplies=connectReplies;
