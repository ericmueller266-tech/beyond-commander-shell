// The page may ask for library items only. Bridge addresses come from the local panel.
const drawerSites=new Set(['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com','voice.google.com','www.textnow.com','www.snapchat.com','web.snapchat.com']);
const drawerHeaders={'X-Beyond-Media':'1'};
async function drawerFetch(url,timeout=25000,headers=drawerHeaders){
 const r=await fetch(url,{headers,redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(timeout)});
 if(!r.ok){
   let code;try{code=(await r.json()).error;}catch{}
   const errors=new Map([['busy','正在转换另一份附件，请稍后再试。'],['size','转换后的附件超过 25 MB。'],['not-animated','所选素材没有可用的动画帧。'],['media-source','素材服务未能提供原文件，请重新选择素材。'],['media-conversion','原文件未能转换成所选格式。']]);
   throw Error(errors.get(code)||('媒体服务返回 '+r.status));
 }
 return r;
}
async function drawerBridgeList(){
 const p='http://127.0.0.1:7790';
 let rows;
 try{rows=(await (await drawerFetch(p+'/api/bt-media-bridges',9000)).json()).bridges;}
 catch{try{rows=(await (await drawerFetch(p+'/api/state',9000,{'X-Signal-Panel':'1'})).json()).accounts.filter(a=>a.running);}
 catch{throw Error('未能从本机 Signal 面板读取媒体库列表，请检查面板状态并重试。');}}
 return (rows||[]).flatMap(row=>{try{const u=new URL(row.url);
 if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password||Number(u.port)<1024||u.port==='7790')return [];
 return [{name:String(row.name||'Signal').slice(0,60),origin:u.origin}];}catch{return [];}});
}
async function drawerBytes(r,max){
 const type=(r.headers.get('content-type')||'').split(';')[0].toLowerCase();
 if(!['image/jpeg','image/png','image/gif','image/webp','image/avif','video/mp4','video/webm'].includes(type))throw Error('该预览格式暂不可用');
 const reader=r.body.getReader(),parts=[];let size=0;
 try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('素材超过预览大小限制');}parts.push(value);}}finally{reader.releaseLock();}
 const all=new Uint8Array(size);let offset=0;for(const part of parts){all.set(part,offset);offset+=part.length;}
 let raw='';for(let i=0;i<size;i+=24576)raw+=String.fromCharCode(...all.subarray(i,i+24576));
 return {contentType:type,base64:btoa(raw)};
}
function handleDrawerRequest(m,sender,reply){
 if(m?.channel!=='bt-drawer-v2'||sender.id!==chrome.runtime.id||sender.frameId!==0||!sender.tab)return;
 let url;try{url=new URL(sender.url);}catch{return;}
 if(url.protocol!=='https:'||!drawerSites.has(url.hostname))return;
 const key='drawer:'+sender.tab.id;
 (async()=>{
   if(m.action==='connect'){const list=await drawerBridgeList();if(!list.length)throw Error('请先在 Signal 控制面板启动一个网页桥，再点重试。');
     await chrome.storage.session.set({[key]:{list,doc:sender.documentId||sender.url,expires:Date.now()+1800000}});
     return {accounts:list.map(b=>b.name)};}
   const session=(await chrome.storage.session.get(key))[key],bridge=session?.list?.[m.account];
   if(!bridge||session.doc!==(sender.documentId||sender.url)||session.expires<Date.now())throw Error('连接已过期，请重新打开媒体栏。');
   const origin=bridge.origin;
   if(m.action==='list'){
     const src=['rg','ph','gp','recent'].includes(m.src)?m.src:'rg',q=String(m.q||'').trim().slice(0,80);
     const offset=Math.min(1200,Math.max(0,Number(m.offset)||0)),route=src==='recent'?'/api/adult-gif/recent':'/api/adult-gif/search?'+new URLSearchParams({src,q,order:'trending',offset:String(offset),limit:'12'});
     const data=await(await drawerFetch(origin+route)).json();
     if(src!=='recent'&&data.sourceQuery!==q)throw Error('搜索结果与关键词不匹配，请重试');
     const items=(data.results||[]).filter(x=>x?.id&&typeof x.id==='string').slice(0,src==='recent'?60:12);
     return {items:items.map(x=>({id:x.id,title:String(x.title||'').slice(0,160),thumb:x.previewKind==='video'?'':x.preview?.url,full:x.full?.url||x.preview?.url})),more:!!data.more,warning:data.queryWarning||''};}
   if(m.action==='preview'){
     const src=new URL(String(m.url));
     if(src.protocol!=='https:'||src.username||src.password)throw Error('预览地址无效');
     // The bridge validates provider CDN hosts and follows only approved redirects.
     const r=await drawerFetch(origin+'/api/adult-gif/preview?url='+encodeURIComponent(src.href));
     return drawerBytes(r,m.small?2*1024*1024:25*1024*1024);}
   if(m.action==='file'&&/^[a-zA-Z0-9_-]{1,80}$/.test(m.id)&&['gif','video'].includes(m.format)){
     return (await drawerFetch(origin+'/api/picker/file?'+new URLSearchParams({id:m.id,format:m.format}),115000)).json();}
   throw Error('不支持的媒体操作');
 })().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message}));return true;
}
