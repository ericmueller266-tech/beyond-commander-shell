 const ownUi=n=>!!n.closest?.('#ct-ui,[data-tr-owned],.bt-file-chip');
 async function previewAppeared(before,cancelled,ms=3500){
   for(let t=0;t<ms;t+=150){
     if(cancelled?.())throw Error('附件预览已关闭');
     await new Promise(r=>setTimeout(r,150));
     for(const n of blobMedia())if(!before.has(n)&&!ownUi(n)&&n.getClientRects().length)return true;
   }
   return false;
 }
 const uploadScope='form,footer,[data-conversation-id],[data-chat-id],[data-thread-id],dialog,[role=dialog],main,[role=main]';
 const uploadOwner=editor=>editor.closest(uploadScope)||editor.parentElement;
 function nearbyFileInputs(editor,file){
   const kind=file.type.split('/')[0]+'/*',ok=n=>{const acc=(n.accept||'').split(',').map(a=>a.trim().toLowerCase()).filter(Boolean);return !acc.length||acc.includes(file.type)||acc.includes(kind)||acc.includes('*/*');};
   // 文件选择框可能属于同页的其他聊天或头像设置。仅使用原输入区内空闲的入口。
   const owner=uploadOwner(editor);
   for(let root=editor.parentElement,d=0;root&&d<12;root=root.parentElement,d++){
     const list=[...root.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>
       !ownUi(n)&&ok(n)&&!n.files.length&&uploadOwner(n)===owner);
     if(list.length)return list;
     if(root===owner)break;
   }
   return [];
 }
 async function attach(file,{editor,current,resolveEditor,cancelled}){
   if(resolveEditor)editor=resolveEditor();
   // 等待预览、聚焦和网页事件都可能切走聊天。每次把文件交给网页前重新确认。
   const check=()=>{
     if(!editor||cancelled?.()||!current())throw Error('请在原聊天输入框就绪后重新打开媒体栏。');
   };
   check();
   clearAttachment?.();
   {
     const transfer=()=>{const t=new DataTransfer();t.items.add(file);return t;};
     // 1. 文件选择框
     for(const input of nearbyFileInputs(editor,file).slice(0,3)){
       const before=blobMedia();
       check();
       if(!input.isConnected || input.files.length || uploadOwner(input)!==uploadOwner(editor))continue;
       try{input.files=transfer().files;input.dispatchEvent(new Event('input',{bubbles:true}));}catch{continue;}
       check();
       if(!input.isConnected || uploadOwner(input)!==uploadOwner(editor))throw Error('附件入口已变化，请核对原聊天。');
       try{input.dispatchEvent(new Event('change',{bubbles:true}));}
       catch{throw Error('网页可能已经接收附件，请先核对原聊天的附件草稿。');}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
       check();
       return '文件已交给网页，未确认预览，请先核对附件草稿。';
     }
     // 2. 粘贴进输入框
     {
       const before=blobMedia();
       check();
       editor.focus();
       check();
       let handled=false;
       try{const data=transfer();handled=!editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));}catch{}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
       if(handled){
         check();
         return '网页已处理粘贴，未确认预览，请先核对附件草稿。';
       }
     }
     // 3. 拖放到聊天区
     {
       const before=blobMedia(),target=editor.closest(uploadScope)||editor;
       check();
       const data=transfer();
       for(const type of ['dragenter','dragover','drop']){
         check();
         try{target.dispatchEvent(new DragEvent(type,{dataTransfer:data,bubbles:true,cancelable:true}));}catch{break;}
       }
       if(await previewAppeared(before,cancelled,4500))return '已加入聊天附件，请核对预览后发送';
     }
   }
   // 都不行：留一个附件草稿，手动拖进去或保存后再添加
   check();
   const chip=node('aside',null,document.getElementById('ct-ui')||document.body);chip.className='bt-file-chip';chip.dataset.trOwned='1';
   const link=node('a','附件草稿 · '+file.name,chip),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.draggable=true;
   link.onclick=e=>{if(!current())e.preventDefault();};
   link.title='拖到附件区，或点此保存';
   link.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
   const timer=setInterval(()=>{if(!current())clearAttachment?.();},600);
   clearAttachment=()=>{clearInterval(timer);URL.revokeObjectURL(url);chip.remove();clearAttachment=null;};
   button(chip,'移除',()=>clearAttachment?.());return '网页没有接收附件：可把“附件草稿”拖进聊天，或点它保存后从聊天添加';
 }
