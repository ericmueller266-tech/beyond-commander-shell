   async function connectService(){
     // Existing browser profiles can run an older cached worker after an unpacked extension update.
     // An acknowledged reply proves the worker implements discovery. Only replay this read.
     useMessages=true;
     try{return await call('connect');}
     catch(first){
       if(closed||first.serviceReply)throw first;
       disconnect();useMessages=false;
       const token=crypto.randomUUID();
       relayName='bt-drawer-relay:'+token;
       relay=document.createElement('iframe');
       relay.hidden=true;relay.setAttribute('aria-hidden','true');relay.tabIndex=-1;
       relay.src=chrome.runtime.getURL('drawer-relay.html')+'#'+token;
       try{
         await new Promise((resolve,reject)=>{
           const finish=error=>{clearTimeout(timer);cancelRelayLoad=null;error?reject(error):resolve();};
           const timer=setTimeout(()=>finish(Error('媒体组件加载超时')),3000);
           cancelRelayLoad=()=>finish(Error('媒体栏已关闭'));
           relay.onload=()=>finish();relay.onerror=()=>finish(Error('浏览器未能加载媒体组件'));
           root.append(relay);
         });
         if(closed)throw Error('媒体栏已关闭');
         return await call('connect');
       }catch(error){disconnect();throw error;}
     }
   }
   async function connect(){if(closed||loading)return;disconnect();connected=false;useMessages=false;loading=true;info.textContent='正在连接媒体库…';
     try{const result=await connectService();const {accounts}=result;if(closed)return;
       // Bridge indices are scoped to one connection. A stale query must not follow a different account.
       const previous=pick.selectedOptions[0]?.textContent;
       const unique=pick.value!==''&&Array.from(pick.options).filter(o=>o.textContent===previous).length===1;
       account=!pick.options.length?0:unique&&accounts.filter(name=>name===previous).length===1?accounts.indexOf(previous):-1;
       connected=true;pick.disabled=false;pick.replaceChildren();
       if(account<0){const prompt=node('option','请选择媒体库账号',pick);prompt.value='';prompt.disabled=true;}
       for(const [i,name] of accounts.entries()){const opt=node('option',name,pick);opt.value=String(i);}
       pick.value=account<0?'':String(account);pick.hidden=account>=0&&accounts.length<2;
       if(account<0){info.textContent='媒体库账号已变化，请重新选择。';return;}
       await list();}
     catch(e){if(!closed){info.textContent=e.message;button(info,'重新连接',connect);}}
     finally{loading=false;}}
