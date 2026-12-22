(()=>{
 'use strict';
 if(window.top!==window||location.protocol!=='http:'||location.hostname!=='127.0.0.1'||Number(location.port)<=1024)return;
 window.addEventListener('message',event=>{
  const m=event.data;
  if(event.source!==window||event.origin!==location.origin||m?.type!=='BT_SIGNAL_REQUEST_V49'||typeof m.nonce!=='string'||m.nonce.length>100||!['scope','home'].includes(m.action))return;
  chrome.runtime.sendMessage({channel:'__bt_signal_scope_v49',action:m.action}).then(value=>window.postMessage({type:'BT_SIGNAL_RESPONSE_V49',nonce:m.nonce,value},location.origin),()=>window.postMessage({type:'BT_SIGNAL_RESPONSE_V49',nonce:m.nonce,value:{ok:false,error:'翻译器连接中断，请刷新页面。'}},location.origin));
 });
})();
