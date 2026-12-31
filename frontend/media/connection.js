   let port=null,seq=0,useMessages=false,relay=null,relayName='',cancelRelayLoad=null;
   const waiting=new Map();
   function disconnect(){
     const old=port;port=null;
     for(const task of waiting.values())task.reject(Error('媒体连接已断开，请点重新连接。'));
     waiting.clear();
     if(old){try{old.disconnect();}catch{}}
     cancelRelayLoad?.();cancelRelayLoad=null;
     relay?.remove();relay=null;relayName='';
   }
   function openPort(){
     if(port)return port;
     const channel=chrome.runtime.connect({name:relayName||'beyond-media-drawer'});
     port=channel;
     channel.onMessage.addListener(msg=>{
       const task=waiting.get(msg.seq);
       if(task){waiting.delete(msg.seq);task.resolve(msg.result);}
     });
     channel.onDisconnect.addListener(()=>{
       void chrome.runtime.lastError;
       if(port!==channel)return;
       const wasConnected=connected;connected=false;disconnect();
       if(wasConnected&&!closed){
         revision++;loading=false;pick.disabled=true;resetPreview();releaseGrid();more.hidden=true;
         info.textContent='媒体连接已断开。';button(info,'重新连接',connect);
       }
     });
     return channel;
   }
   async function call(action,values={}){
     const request={channel:'bt-drawer-v2',action,account,...values};
     const channel=useMessages?null:openPort(),id=++seq;
     const result=await new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>{waiting.delete(id);reject(Error('本机媒体服务响应超时，请重试。'));},action==='connect'?20000:action==='file'?120000:35000);
       waiting.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
       try {if(channel)channel.postMessage({seq:id,request});else chrome.runtime.sendMessage(request).then(r=>{const task=waiting.get(id);waiting.delete(id);task?.resolve(r);},e=>{const task=waiting.get(id);waiting.delete(id);task?.reject(e);});}
       catch(e){waiting.delete(id);clearTimeout(timer);reject(e);}
     });
     if(result?.ok===false)throw Object.assign(Error(result.error||'媒体服务未完成请求'),{serviceReply:true});
     if(result?.ok!==true)throw Error('媒体服务没有响应，请刷新网页后再试');
     return result.value;
   }
