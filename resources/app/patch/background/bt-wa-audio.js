(function(root){
 'use strict';
 // Serialized into the page. Keep every helper local to this function.
 async function readAudioInPage492(messageId,metadataOnly=false){
  const MAX=25*1024*1024,quoteSelector='[data-testid*="quoted"],[data-quoted-message]',privateSelector='[data-icon="view-once-audio"],[data-icon="audio-once"],[data-icon="view-once-viewed"],[data-testid="recalled-message"]';
  const find=()=>[...document.querySelectorAll('[data-id]')].find(n=>n.getAttribute('data-id')===messageId);
  const row=find();if(!row)return {ok:false,error:'原语音消息已离开页面，请回到该消息后重试'};
  const owned=node=>(node.closest?.('[data-id]')||row)===row&&!node.closest?.(quoteSelector);
  let blob=null,url='',blocked=!!row.querySelector?.(privateSelector),hasVoice=false;
  // R52: video messages too (yours and theirs): <video>, or WhatsApp's video thumbnail with its play / download icon
  const voice='audio,source,video,[data-icon="audio-play"],[data-icon="audio-pause"],[data-icon="ptt-play"],[data-icon="ptt-pause"],[data-icon="audio-download"],button[aria-label*="Play voice"],button[aria-label*="播放语音"],[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"]';
  const isVideo=!row.querySelector('audio,[data-icon^="ptt"],[data-icon^="audio"]')&&!!row.querySelector('video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"]');
  const media=[...row.querySelectorAll('audio,source,video')].filter(owned);
  hasVoice=media.length>0||[...row.querySelectorAll(voice)].some(owned);
  for(const item of media){const value=item.currentSrc||item.src||item.getAttribute('src');if(typeof value==='string'&&value.startsWith('blob:')){url=value;break;}}
  const nodes=[row,...row.querySelectorAll('*')].filter(node=>node===row||owned(node)).slice(0,180),seen=new Set();let remaining=1200;
  function inspect(value,depth){
   if(!value||typeof value!=='object'||seen.has(value)||depth>6||remaining--<=0)return;
   if(value instanceof Blob){if(!metadataOnly&&!blob&&value.size&&value.size<=MAX&&(isVideo?/^video\//i:/^(audio\/|application\/ogg)/i).test(value.type))blob=value;return;}
   const owner=value.id?._serialized||value._serialized||value.msg?.id?._serialized;
   if(typeof owner==='string'&&/^(true|false)_/.test(owner)&&owner!==messageId)return;
   seen.add(value);let fields;try{fields=Object.getOwnPropertyDescriptors(value);}catch{return;}
   for(const key of ['isViewOnce','isViewOnceV2','isViewOnceV2Extension','viewOnce','isRevoked','isDeleted','isExpired'])if(fields[key]?.value===true)blocked=true;
   if(fields.type?.value==='revoked')blocked=true;
   for(const [key,field]of Object.entries(fields)){
    if(!('value'in field)||/^(return|parent|sibling|alternate|stateNode|ownerDocument|_owner|quotedMsg|quotedMessage|quotedMsgObj)$/.test(key))continue;
    const next=field.value;
    if(!metadataOnly&&!url&&typeof next==='string'&&next.startsWith('blob:')&&/src|url|audio|media/i.test(key))url=next;
    if(typeof next==='object'&&next)inspect(next,depth+1);
   }
  }
  for(const node of nodes)for(const key of Object.getOwnPropertyNames(node)){if(/^__reactProps\$/.test(key))inspect(node[key],0);else if(/^__reactFiber\$/.test(key))inspect(node[key]?.memoizedProps,0);}
  if(blocked)return {ok:false,error:'阅后即焚、已删除或已失效的语音不支持转写'};
  if(metadataOnly)return hasVoice?{ok:true,messageId}:{ok:false,error:'原语音消息已删除或不可用，已隐藏转写结果'};
  try{
   if(!blob&&url){const response=await fetch(url,{signal:AbortSignal.timeout(15000),credentials:'omit'});if(!response.ok)throw Error();blob=await response.blob();}
   if(!blob)return {ok:false,error:isVideo?'请先点开这段视频播放一下（加载出来就行），再点“转写视频”。无需重新发送消息。':'请先播放或下载这条语音以完成加载，再点“转写英文”。无需重新发送消息。'};
   if(!blob.size||blob.size>MAX)return {ok:false,error:isVideo?'仅支持 25 MB 以内的视频':'仅支持 25 MB 以内的语音消息'};
   const type=blob.type||(isVideo?'video/mp4':'audio/ogg');if(!/^(audio\/|video\/|application\/ogg)/i.test(type))return {ok:false,error:'未读取到已解密的语音或视频，请先播放或下载后重试'};
   const bytes=new Uint8Array(await blob.arrayBuffer());
   if(find()!==row||row.isConnected===false)return {ok:false,error:'原语音消息已变化，请回到该消息后重试'};
   const current=await readAudioInPage492(messageId,true);if(!current.ok)return current;
   let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
   return {ok:true,audio:btoa(binary),contentType:type,messageId};
  }catch{return {ok:false,error:'语音读取失败，请先确认这条语音可以正常播放'};}
 }
 const validSender=(sender,id)=>{try{return sender.id===id&&sender.frameId===0&&Number.isInteger(sender.tab?.id)&&new URL(sender.url).origin==='https://web.whatsapp.com';}catch{return false;}};
 async function scopeFor492(chrome,sender){
  const tab=await chrome.tabs.get(sender.tab.id),profile=await chrome.waveboxProfilesPrivate.getCurrentProfile();
  if(new URL(tab.url).origin!=='https://web.whatsapp.com')throw Error('网页已切换，请回到 WhatsApp 后重试');
  if(typeof profile?.id!=='string'||!profile.id||profile.id.length>256)throw Error('无法确认浏览器身份，未读取其他工作区的转写结果');
  const partition=typeof tab.partitionId==='string'?['partition',tab.partitionId]:typeof sender.documentId==='string'&&sender.documentId?['document',sender.documentId]:null;
  if(!partition)throw Error('无法确认实际工作区，请刷新 WhatsApp 页面后重试');
  const bytes=new TextEncoder().encode(JSON.stringify([profile.id,partition,'https://web.whatsapp.com']));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
 }
 async function localRequest(body,chrome){
  const response=await fetch('http://127.0.0.1:7790/api/bt-web-audio',{method:'POST',headers:{'Content-Type':'application/json','X-Beyond-Audio':'1',Origin:chrome.runtime.getURL('').replace(/\/$/,'')},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
  if(Number(response.headers.get('content-length'))>300000)throw Error('转写服务返回过大');
  const reader=response.body?.getReader();if(!reader)throw Error('本地转写服务未返回有效状态');let size=0,chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>300000){await reader.cancel();throw Error('转写服务返回过大');}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw Error('本地转写服务未返回有效状态');}
  if(!response.ok)throw Error(result.error||'本地转写服务暂不可用');return result;
 }
 function install(chrome){
  chrome.runtime.onMessage.addListener((message,sender,respond)=>{
   if(message?.channel!=='__bt_wa_audio_v492')return;
   if(!validSender(sender,chrome.runtime.id)){respond({ok:false,error:'此入口仅供翻译器内的 WhatsApp 使用'});return;}
   Promise.resolve().then(async()=>{
    const op=message.op;if(!['status','install','cancel-install','start','read','cancel'].includes(op))throw Error('语音操作无效');
    const scope=await scopeFor492(chrome,sender),body={op,scope};
    if(['start','read','cancel'].includes(op)){
     if(typeof message.messageId!=='string'||message.messageId.length>600||!/^(true|false)_/.test(message.messageId)||/[\u0000-\u001f]/.test(message.messageId))throw Error('语音消息标识无效');body.messageId=message.messageId;
    }
    if(['start','read'].includes(op)){
     const target=sender.documentId?{tabId:sender.tab.id,documentIds:[sender.documentId]}:{tabId:sender.tab.id,frameIds:[0]};
     const rows=await chrome.scripting.executeScript({target,world:'MAIN',func:readAudioInPage492,args:[body.messageId,op==='read']}),audio=rows?.[0]?.result;
     if(!audio?.ok||audio.messageId!==body.messageId){await localRequest({op:'cancel',scope,messageId:body.messageId},chrome).catch(()=>{});throw Error(audio?.error||'原语音消息已变化，未显示转写结果');}
     if(await scopeFor492(chrome,sender)!==scope)throw Error('工作区已变化，未保存转写结果');
     if(op==='start'){body.audio=audio.audio;body.contentType=/^video\//i.test(audio.contentType)?(/webm/i.test(audio.contentType)?'audio/webm':'audio/mp4'):audio.contentType;}
    }
    return {ok:true,value:await localRequest(body,chrome)};
   }).then(respond,error=>respond({ok:false,error:error?.message||'转写失败，请重试'}));return true;
  });
 }
 const api={readAudioInPage492,validSender,scopeFor492,install,localRequest};if(typeof module==='object'&&module.exports)module.exports=api;else {root.BTWebAudio492=api;install(root.chrome);}
})(globalThis);
