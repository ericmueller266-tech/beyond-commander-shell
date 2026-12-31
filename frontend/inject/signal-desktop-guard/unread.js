 let jump;
 function cancelJump(){jump?.disconnect();jump=null;}
 for(const type of ['wheel','touchstart','keydown','pointerdown'])window.addEventListener(type,cancelJump,true);
 document.addEventListener('pointerdown',e=>{
   if(owned(e.target))return;
   const item=e.target.closest?.(base+'[data-id]');
   if(!e.isTrusted||e.button!==0||!item||item.matches(base+'--is-selected')||item.querySelector(base+'__unread-indicator'))return;
   const id=item.dataset.id;
   const before=document.querySelector('.module-message__container,.module-message__text,[data-testid="message"]');
   const watch=jump=new MutationObserver(()=>{
     if(closed||jump!==watch)return;
     const selected=document.querySelector(base+'--is-selected');
     if(selected?.dataset.id!==id||gate.thread()!=='signal:'+id)return;
     if(selected.querySelector(base+'__unread-indicator'))return cancelJump();
     const first=document.querySelector('.module-message__container,.module-message__text,[data-testid="message"]');
     if(!first||first===before)return;
     for(let n=first.parentElement;n&&n!==document.body;n=n.parentElement){
       if(n.scrollHeight<=n.clientHeight||!['auto','scroll'].includes(getComputedStyle(n).overflowY))continue;
       cancelJump();
       n.scrollTop=n.scrollHeight;
       break;
     }
   });
   watch.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-conversation-id']});
   setTimeout(()=>{if(jump===watch)cancelJump();},3000);
 },true);
 function rowSummary(n){
   const text=n.querySelector(base+'__content__message__text');
   if(!text?.getClientRects().length||text.closest('[aria-hidden="true"]')||getComputedStyle(text).visibility!=='visible')return '';
   const line=text.innerText.trim();
   return line.length>4000?line.slice(0,4000).replace(/[\uD800-\uDBFF]$/,'')+'…':line;
 }
 let row,card,timer,revision=0;
 function dismiss(){
   revision++;clearTimeout(timer);card?.remove();row=card=null;
 }
 function unread(n){return n?.isConnected&&!n.matches(base+'--is-selected')&&n.querySelector(base+'__unread-indicator');}
 document.addEventListener('pointerover',e=>{
   if(!e.isTrusted||e.pointerType!=='mouse'||closed)return;
   if(card&&card.contains(e.target)){clearTimeout(leave);return;}
   const n=e.target.closest?.(base+'[data-id]');
   if(n===row)return;
   if(!n&&card)return;   // 正往预览框移动，路过空白处：交给离开计时处理
   dismiss();
   if(!unread(n))return;
   const id=n.dataset.id,rev=revision;
   row=n;
   const valid=()=>!closed&&rev===revision&&!document.hidden&&(n.matches(':hover')||!!card?.matches(':hover'))&&unread(n)&&n.dataset.id===id;
   timer=setTimeout(async()=>{
     if(!valid())return;
     try{
       const summary=rowSummary(n);
       const box=document.createElement('div');
       box.dataset.trOwned='1';box.dataset.sdPeek='1';
       box.style.cssText='position:fixed;box-sizing:border-box;pointer-events:auto;user-select:text;overscroll-behavior:contain;z-index:2147483100;background:Canvas;color:CanvasText;color-scheme:light dark;border:1px solid #8190ab55;box-shadow:0 8px 26px #15234724;border-radius:14px;max-width:min(340px,85vw);max-height:min(420px,calc(100vh - 16px));overflow:auto;padding:6px 14px;white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.5 system-ui';
       let end=Date.now()+12000,expires=Infinity;
       function place(){
         if(!box.isConnected){card=box;document.body.append(box);}
         const r=n.getBoundingClientRect();
         box.style.left='4px'; // Measure fresh content without the previous horizontal constraint.
         box.style.maxHeight='min(420px,calc(100vh - 16px))';
         const right=innerWidth-box.offsetWidth-6;
         let left=r.right+6,top=Math.max(4,Math.min(innerHeight-box.offsetHeight-6,r.top));
         if(left>right){
           left=Math.max(4,right);
           const below=innerHeight-r.bottom-12,above=r.top-12;
           const space=Math.max(above,below);
           if(space<40){box.remove();card=null;return;}
           box.style.maxHeight=Math.min(420,space)+'px';
           top=below>=above?r.bottom+6:r.top-6-box.offsetHeight;
         }
         box.style.left=left+'px';
         box.style.top=top+'px';
       }
       function check(){
         if(rev!==revision)return;
         if(!valid()||rowSummary(n)!==summary||Date.now()>=expires){dismiss();return;}
         // 鼠标停在预览框上：不收起、不到时自动消失（和网页端一样，可以停在上面滚动）
         if(card?.matches(':hover')){end=Math.max(end,Date.now()+1000);timer=setTimeout(check,200);return;}
         if(Date.now()>=end)dismiss();
         else timer=setTimeout(check,200);
       }
       // A never-opened conversation can have a visible list snippet but no loaded messages.
       if(summary){box.textContent=summary;place();}
       check();
       const lines=await globalThis.__btRuntime.host('sdPeek',{id},6000);
       if(!valid()||rowSummary(n)!==summary||!Array.isArray(lines))return;
       const items=document.createDocumentFragment();
       for(const m of lines){
         if(m.expires&&m.expires<=Date.now()){dismiss();return;}
         if(m.expires)expires=Math.min(expires,m.expires);
         const item=document.createElement('div');item.style.padding='6px 0';if(!m.line?.trim())continue;
         item.textContent=m.line;items.append(item);
       }
       if(items.childElementCount){box.replaceChildren(items);place();box.scrollTop=box.scrollHeight;}
     }catch{}
   },400);
 },true);
 // 从会话行移到预览框上（或反过来）不收起；都离开了，稍等一下再收起
 let leave=0;
 document.addEventListener('pointerout',e=>{
   if(!row)return;
   const to=e.relatedTarget;
   if(row.contains(to)||card?.contains(to))return;
   clearTimeout(leave);leave=setTimeout(()=>{if(!row?.matches(':hover')&&!card?.matches(':hover'))dismiss();},180);
 },true);
 const outside=e=>{if(!card?.contains(e.target))dismiss();};
 for(const type of ['scroll','pointerdown'])window.addEventListener(type,outside,true);
 for(const type of ['blur','keydown','visibilitychange'])window.addEventListener(type,dismiss,true);
