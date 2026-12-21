(()=>{
 if(location.pathname!=='/media-picker.html'||window!==top)return;
 window.addEventListener('message',async event=>{
   const m=event.data;
   if(event.origin!==location.origin||event.source!==window||m?.type!=='bt-media-selected'||m.ticket!==location.hash.slice(1))return;
   let result;
   try{result=await chrome.runtime.sendMessage({channel:'bt-media-session',action:'return',ticket:m.ticket,file:m.file});}
   catch{result={ok:false,error:'扩展连接已中断，请从当前聊天重新打开媒体库'};}
   window.postMessage({type:'bt-media-result',ticket:m.ticket,...result},location.origin);
 });
})();
