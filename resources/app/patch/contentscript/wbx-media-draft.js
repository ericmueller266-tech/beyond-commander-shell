(()=>{
 'use strict';
 let pending,cleanup;
 globalThis.openBeyondMediaDraft=async({editor,current,notify})=>{
   if(!editor||!current())return;
   const ticket=crypto.randomUUID();pending={ticket,editor,current};
   try{const r=await chrome.runtime.sendMessage({channel:'bt-media-session',action:'open',ticket});
     if(!r?.ok)throw Error(r?.error||'请重新打开工作区，加载媒体扩展');}
   catch(e){if(pending?.ticket===ticket)pending=null;notify(e.message);}
 };
 chrome.runtime.onMessage.addListener((m,sender,reply)=>{
   if(sender.id!==chrome.runtime.id||m?.channel!=='bt-attach-draft')return;
   try{
     if(!pending||pending.ticket!==m.ticket||!pending.current())throw Error('聊天已切换，请从当前聊天重新选择');
     const {editor,current}=pending,{contentType,base64}=m.file;
     const ext={'image/gif':'gif','video/mp4':'mp4','video/webm':'webm'}[contentType];
     if(!ext||base64.length>34952536)throw Error('文件格式或大小无效');
     const file=new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],'clip.'+ext,{type:contentType});
     const form=editor.closest('form,footer,[data-testid*="composer"]');
     const nativeHosts=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com'];
     const inputs=form&&nativeHosts.includes(location.hostname)?[...form.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>n.accept.split(',').some(a=>[contentType,contentType.split('/')[0]+'/*'].includes(a.trim().toLowerCase()))):[];
     if(!current())throw Error('原聊天已变化');
     pending=null;cleanup?.();
     if(inputs.length===1){const data=new DataTransfer();data.items.add(file);inputs[0].files=data.files;inputs[0].dispatchEvent(new Event('change',{bubbles:true}));}
     else{
       const chip=document.createElement('aside'),a=document.createElement('a'),close=document.createElement('button');
       chip.dataset.trOwned='1';chip.style.cssText='position:fixed;bottom:85px;right:78px;z-index:2147483647;background:#222937;color:white;border-radius:12px;padding:10px 14px;font:14px system-ui';
       const url=URL.createObjectURL(file);a.href=url;a.download=file.name;a.textContent='附件草稿 · '+file.name+'（拖入或保存）';a.style.color='white';a.draggable=true;
       a.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
       close.type='button';close.textContent='×';close.ariaLabel='移除附件草稿';chip.append(a,close);document.body.append(chip);
       const timer=setInterval(()=>{if(!current())cleanup?.();},500);
       cleanup=()=>{clearInterval(timer);chip.remove();URL.revokeObjectURL(url);cleanup=null;};close.onclick=()=>cleanup?.();
     }
     reply({ok:true});
   }catch(e){reply({ok:false,error:e.message});}
 });
})();
