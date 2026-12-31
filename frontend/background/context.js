// Fixed local transport. Page messages cannot choose a URL or filesystem path.
async function beyondContext(sender){
 const tab=await chrome.tabs.get(sender.tab.id);const partition=typeof tab.partitionId==='string'?tab.partitionId:''; // Chrome: one profile = one workspace
 const scope='partition:'+partition;
 const key='bt:translation:workspace-labels:v1',labels=(await chrome.storage.local.get(key))[key]||{};
 return{scope,identified:true,label:labels[scope]||null,defaultPartition:partition===''};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(!['__bt_translation_context_v46','__bt_translation_library_v46'].includes(message?.channel))return;
 if(!isBeyondCaller(sender)){reply({ok:false,error:'翻译设置来源无效'});return;}
 (async()=>{
  if(message.channel==='__bt_translation_context_v46'){
   const context=await beyondContext(sender);
   if(message.label!==undefined){const row=message.label;if(!row||typeof row.title!=='string'||row.title.length>40||/[\u0000-\u001f\u007f]/u.test(row.title)||!['blue','green','purple','orange','pink','teal'].includes(row.color))throw Error('工作区标记无效');const key='bt:translation:workspace-labels:v1',labels=(await chrome.storage.local.get(key))[key]||{};if(Object.keys(labels).length>=1000&&!labels[context.scope])throw Error('工作区标记过多');labels[context.scope]={title:row.title.trim(),color:row.color};await chrome.storage.local.set({[key]:labels});context.label=labels[context.scope];}
   return context;
  }
  const payload=message.request;if(!payload||!['read','mutate'].includes(payload.op)||JSON.stringify(payload).length>2*1024*1024)throw Error('统一库请求无效');
  const response=await fetch('http://127.0.0.1:7790/api/bt-translation-library',{method:'POST',headers:{'Content-Type':'application/json','X-Beyond-Channels':'1'},body:JSON.stringify(payload),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
  if(Number(response.headers.get('content-length'))>2*1024*1024)throw Error('统一库返回过大');const raw=await response.text();if(raw.length>2*1024*1024)throw Error('统一库返回过大');let data;try{data=JSON.parse(raw);}catch{throw Error('统一库返回无效，请确认面板已更新');}if(!response.ok)throw Error(typeof data.error==='string'?data.error.slice(0,200):'统一通道库暂不可用');return data;
 })().then(value=>reply({ok:true,value}),e=>reply({ok:false,error:e.message==='Failed to fetch'?'本机统一库未连接，请确认 Signal 面板已更新并启动':e.message||'统一库操作失败'}));return true;
});
