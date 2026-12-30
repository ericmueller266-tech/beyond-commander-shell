// Separate lifetime from the translator. Installed in a private world before the UI.
(()=>{
 if(globalThis.__sdGate)return;
 const field=':is(.CompositionArea,[data-testid="CompositionInput"]) .ql-editor:is([contenteditable="true"],[contenteditable="plaintext-only"])';
 const block=e=>{e.preventDefault();e.stopImmediatePropagation();};
 const owned=n=>n?.closest?.('[data-tr-owned],#ct-ui,#bt-dock');
 // Keep this independent of the translator, including during startup and reconnect.
 let until=0,closed=false;
 function ready(){return !closed&&performance.now()<until&&!!document.querySelector('#ct-ui #bt-rail')&&!!globalThis.__sdBoot;}
 // This world is dedicated to one attachment; do not change Signal's own globals.
 const controller=new AbortController(),watches=new Set(),intervals=new Set();
 const listen=EventTarget.prototype.addEventListener;
 EventTarget.prototype.addEventListener=function(type,fn,options){
   if(closed)return;
   const opts=typeof options==='boolean'?{capture:options}:{...options};
   opts.signal=opts.signal?AbortSignal.any([opts.signal,controller.signal]):controller.signal;
   return listen.call(this,type,fn,opts);
 };
 // A teardown list must not become the last owner of a detached conversation.
 // Active DOM targets keep their observers live until the guard disconnects them.
 const tracked=new WeakMap();
 const reclaimed=typeof WeakRef==='function' && typeof FinalizationRegistry==='function'
   ? new FinalizationRegistry(ref=>watches.delete(ref)) : null;
 for(const key of ['MutationObserver','IntersectionObserver','ResizeObserver']){
   const Base=globalThis[key];if(!Base)continue;
   globalThis[key]=class extends Base{
     observe(...args){
       if(closed)return;
       super.observe(...args);
       if(tracked.has(this))return;
       const ref=reclaimed?new WeakRef(this):{deref:()=>this};
       tracked.set(this,ref);
       watches.add(ref);
       reclaimed?.register(this,ref,ref);
     }
     disconnect(){
       const ref=tracked.get(this);
       if(ref){
         reclaimed?.unregister(ref);
         tracked.delete(this);
         watches.delete(ref);
       }
       super.disconnect();
     }
   };
 }
 const repeat=window.setInterval.bind(window),later=window.setTimeout.bind(window);
 window.setInterval=(fn,...args)=>{if(closed||typeof fn!=='function')return 0;const id=repeat(fn,...args);intervals.add(id);return id;};
 const cancelInterval=window.clearInterval.bind(window);
 window.clearInterval=id=>{intervals.delete(id);cancelInterval(id);};
 window.setTimeout=(fn,...args)=>closed||typeof fn!=='function'?0:later((...a)=>{if(!closed)fn(...a)},...args);
 // Hover never selects a conversation. A late response must still belong to the same visible unread row.
 const base='.module-conversation-list__item--contact-or-conversation';
 // 只响应本次点击。未读会话交给 Signal 定位，用户开始滚动后不再调整。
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
 const approved=new WeakSet();
 // Attribute only complete messages, including when selecting across bubbles.
 window.addEventListener('copy',e=>{
   if(!e.isTrusted||!e.clipboardData||e.defaultPrevented||closed||!gate.thread())return;
   const sel=getSelection();
   if(!sel||sel.isCollapsed||sel.rangeCount!==1)return;
   const range=sel.getRangeAt(0),lines=[];
   const common=range.commonAncestorContainer;
   const root=common.nodeType===1?common:common.parentElement;
   if(!root||root.closest('[contenteditable=true],input,textarea'))return;
   const single=root.closest('.module-message__text');
   for(const body of single?[single]:root.querySelectorAll('.module-message__text')){
     if(!range.intersectsNode(body)||!body.getClientRects().length||
        body.matches('.module-message__text--error,.module-message__text--delete-for-everyone')||
        body.closest('[aria-hidden=true],[data-tr-owned],.module-quote'))continue;
     const whole=['',''],selected=['',''];
     // A recycled message may temporarily have two translation rows.
     const activeText=[...body.querySelectorAll('.ct-row > span')].find(span=>
       span.getClientRects().length && !span.closest('[hidden],[aria-hidden=true]') &&
       !/^(?:翻译中…|翻译失败：|消息过长，请分段翻译|（译文与原文相同）|$)/.test(span.textContent.trim()));
     const walker=document.createTreeWalker(body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
     for(let n=walker.nextNode();n;n=walker.nextNode()){
       const el=n.nodeType===3?n.parentElement:n;
       if(n.nodeType!==3&&!el.matches('br,img[alt]'))continue;
       const tr=el.closest('.ct-row > span');
       if(tr&&(tr!==activeText||el.closest('small')))continue;
       if(el.closest('.ct-actions,button,time,[aria-hidden=true],[class*="metadata"],[class*="timestamp"]')||
          (!tr&&el.closest('[data-tr-owned],.ct-row')))continue;
       const i=tr?1:0;
       const value=n.nodeType===3?n.data:el.tagName==='BR'?'\n':el.alt;
       whole[i]+=value;
       if(range.intersectsNode(n))selected[i]+=value.slice(n.nodeType===3&&n===range.startContainer?range.startOffset:0,n.nodeType===3&&n===range.endContainer?range.endOffset:undefined);
     }
     // Compare before trimming. Even a single omitted space makes this a partial selection.
     const complete=selected.every((v,i)=>!v||v===whole[i]);
     const [original,translated]=complete?selected.map(v=>v.trim()):selected;
     if(!original&&!translated)continue;
     const outgoing=body.closest('.module-message__text--outgoing,.module-message--outgoing');
     const sender=body.closest('.module-message')?.querySelector('.module-message__author,.module-message__author-name')?.textContent.trim();
     const who=outgoing?'我':sender||gate.label()||'对方';
     const bubble=body.closest('.module-message')||body;
     const time=[...bubble.querySelectorAll('time,[class*="timestamp" i]')].find(n=>!n.closest('.module-quote,[data-tr-owned]'));
     const stamp=complete&&time?(globalThis.__btCustomerStamp?.(time)||time.textContent.trim()):'';
     lines.push((complete?who+(stamp?' · '+stamp:'')+'：':'')+(original||translated)+(original&&translated?'\n译文：'+translated:''));
   }
   if(!lines.length)return;
   e.clipboardData.setData('text/plain',lines.join('\n\n'));
   e.preventDefault();e.stopImmediatePropagation();
 },true);
 // Virtual rows disappear on scroll. Bind a header fallback to its node and label, never the display name alone.
 let headerIds=new WeakMap(), threadRevision=0, lastThread='', lastRow, lastTitle, lastIdentity, lastHeaderIdentity='';
 function titleIdentity(node){
   if(!node)return '';
   // Images contribute no textContent. A reused title node may change only its accessible name.
   const labels=[node,...node.querySelectorAll('img,[aria-label],[title]')];
   return [node.textContent.trim(),...labels.map(n=>[n.getAttribute('aria-label'),n.getAttribute('title'),n.getAttribute('alt'),n.getAttribute('src')])];
 }
 function recordThread(key){
   if(key!==lastThread){threadRevision++;lastThread=key;}
   if(!key)headerIds=new WeakMap();
   return key;
 }
 const gate=globalThis.__sdGate={
   approved:e=>approved.has(e)||auxiliary(e),
   pickerItem,
   pickerEditor,
   captions:()=>[...document.querySelectorAll(editFields)].filter(n=>!owned(n)&&
     n.getClientRects().length && sendSurface(n) && !sendSurface(n).matches(composer) && !auxiliary({target:n})),
   temporary(el){
     const row=el.closest('.module-message, .module-message__container');
     return !row || !!el.closest('[data-expire-timer],[data-view-once],[data-expires-at]') ||
       !!row.querySelector('[class*="expire-timer" i],[class*="ExpirationTimer" i],[class*="expiration-timer" i],[class*="view-once" i]') ||
       !!document.querySelector('[class*="ConversationHeader" i] [class*="disappearing" i],[class*="ConversationHeader" i] [class*="timer" i],.module-conversation-header [class*="timer" i]');
   },
   get threadRevision(){return threadRevision;},
   thread(){
     const active=document.querySelectorAll(base+'--is-selected');
     const titles=[...document.querySelectorAll('.module-ConversationHeader__header__info__title')].filter(n=>n.getClientRects().length);
     if(active.length>1 || titles.length>1)return recordThread('');
     const row=active[0],title=titles[0];
     const header=title?.closest('.module-ConversationHeader') || document.querySelector('.module-ConversationHeader');
     const panel=title?.closest('.ConversationPanel,.module-conversation-panel') ||
       document.querySelector('.ConversationPanel[data-conversation-id],.module-conversation-panel[data-conversation-id]');
     const ids=new Set([row?.dataset.id,panel?.dataset.conversationId,header?.dataset.id,
       title?.closest('[data-conversation-id]')?.dataset.conversationId,header?.dataset.conversationId].filter(Boolean));
     const label=title?.textContent.trim();
     const rowTitle=row?.querySelector(base+'__content__header__name');
     const name=rowTitle?.textContent.trim();
     const identity=JSON.stringify([titleIdentity(title),titleIdentity(rowTitle)]);
     // 列表与标题可能分步刷新。发生冲突时暂停依赖联系人身份的操作，保留输入框正文核验。
     if(ids.size>1 || name && label && name!==label){
       if(lastRow!==row || lastTitle!==title || lastIdentity!==identity){
         threadRevision++;
         lastRow=row;lastTitle=title;lastIdentity=identity;lastHeaderIdentity='';
       }
       return recordThread('');
     }
     if(ids.size){
       const nextKey='signal:'+ids.values().next().value;
       const headerIdentity=JSON.stringify(titleIdentity(title));
       if(nextKey!==lastThread || lastHeaderIdentity!==headerIdentity){
         threadRevision++;
       }
       lastRow=row;lastTitle=title;lastIdentity=identity;lastHeaderIdentity=headerIdentity;
       headerIds.delete(title);
       return recordThread(nextKey);
     }
     if(lastRow!==row || lastTitle!==title || lastIdentity!==identity){
       threadRevision++;
       lastRow=row;lastTitle=title;lastIdentity=identity;lastHeaderIdentity='';
     }
     if(row || !label)return recordThread('');
     // A virtualized row can disappear. A header-only key must never inherit an account ID.
     const prev=headerIds.get(title);
     const key=prev?.identity===identity && prev.key===lastThread ? prev.key : 'signal:header-'+crypto.randomUUID();
     headerIds.set(title,{identity,key});
     return recordThread(key);
   },
   label(){return document.querySelector('.module-ConversationHeader__header__info__title')?.textContent?.trim()||'';},
   field,ready,
   beat(guardOnly=false){if(closed||controller.signal.aborted)return false;until=performance.now()+12000;return guardOnly||ready();},
   stop(){closed=true;until=0;controller.abort();
     for(const id of intervals)clearInterval(id);
     for(const ref of watches)ref.deref()?.disconnect();
     watches.clear();
     document.querySelectorAll('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,#bt-ui5-style').forEach(n=>n.remove());
     document.documentElement?.removeAttribute('data-bt-crm');document.documentElement?.classList.remove('bt-railed','bt-dock-open');
     document.querySelectorAll('#ct-ui,#bt-dock,.ct-row[data-tr-owned]').forEach(n=>n.remove());},
 };
 document.addEventListener('bt-strict-send-guard-ready',e=>{if(ready())e.preventDefault()},true);
 // Signal handles Escape on document even without an open panel. Check overlays before that handler.
 window.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||!e.isTrusted||e.defaultPrevented||e.repeat||e.isComposing||e.keyCode===229||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
   if(closed||owned(e.target)||globalThis.__sdSending?.()||!gate.thread())return;
   if(e.target.closest?.('input,textarea,[role=search],[role=combobox],[aria-expanded=true]'))return;
   const editor=document.querySelector(field);
   if(!editor?.getClientRects().length||editor.textContent.replace(/[\u200B-\u200D\uFEFF]/g,'').trim()||editor.querySelector('img,video,[data-mention]'))return;
   if(document.documentElement.matches('.bt-dock-open,[data-bt-crm="open"]'))return;
   const panels=[
     '[role=dialog],[role=alertdialog],[aria-modal=true],[role=menu],[role=listbox],dialog[open],#lightbox',
     '.module-confirmation-dialog__overlay,.module-emoji-picker,.module-sticker-picker,.FunPopover,[data-fun-overlay]',
     '.module-sticker-manager__preview-modal__overlay,.module-reaction-viewer,.module-ReactionPicker,.module-contact-modal',
     '.ConversationPanel,.module-conversation-panel,.CompositionArea .module-quote,#bt-more-tools,#bt-rail-menu'
   ].join(',');
   for(const panel of document.querySelectorAll(panels)){
     // The normal timeline can itself be wrapped in nested ConversationPanels.
     if(panel.matches('.ConversationPanel,.module-conversation-panel')&&panel.contains(editor))continue;
     if(panel.closest('[hidden],[aria-hidden=true]'))continue;
     const rect=panel.getBoundingClientRect();
     if(rect.width>0&&rect.height>0&&rect.bottom>0&&rect.right>0&&rect.top<innerHeight&&rect.left<innerWidth&&
        panel.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
   }
   // Signal 8.20 listens on document, 8.37 on window. Bubble one shortcut to both.
   const close=new KeyboardEvent('keydown',{key:'C',code:'KeyC',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true});
   if(!document.dispatchEvent(close))block(e);
 },true);
 // Only exclude identified native tools. A dialog alone can be a caption/send surface.
 // A media send belongs to the modal's caption, not the draft behind it.
 const contacts=base+',.module-left-pane,.module-contact-list__item';
 const composer='.CompositionArea,[data-testid="CompositionInput"]';
 const editFields='[contenteditable]:not([contenteditable=false]),textarea,[role=textbox],input[type=text],input:not([type])';
 function buttonName(b){
   const described=(b.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
   return [b.title,b.ariaLabel,described,b.className,b.dataset.testid,b.textContent,b.value].join(' ');
 }
 function sendSurface(n){
   const m=n?.closest?.('[role=dialog],[aria-modal=true],dialog[open],.module-Modal,[class*="AddCaptionModal"],[class*="SendMediaModal"],[class*="ForwardMessage"]');
   const area=n?.closest?.('.CompositionArea')||n?.closest?.(composer);
   if(!m)return area;
   const heading=m.querySelector('h1,h2,[role=heading],.module-Modal__title,[class*="Modal__title"]');
   if(/AddCaption|SendMedia|MediaEditor|AttachmentPreview|ForwardMessage|添加消息|添加说明|add (?:a )?(?:message|caption)/i.test([m.className,m.ariaLabel,heading?.textContent].join(' ')))return m;
   // Untitled previews can use a plain dialog with no Signal-specific heading.
   const media=m.querySelector('canvas,video,audio,[role=img],[class*="Attachment" i],[data-testid*="preview" i],img:not([class*="emoji" i])');
   const buttons=[...m.querySelectorAll('button,[role=button],input[type=submit]')];
   const namedSend=buttons.some(b=>/send|发送|傳送|送信|enviar|forward|转发|轉發/i.test(buttonName(b)));
   // File-only previews can lack a thumbnail. An empty chooser or an unrelated
   // upload form with a generic submit button is not a chat attachment.
   if(!media && namedSend && [...m.querySelectorAll('input[type=file]')].some(n=>n.files?.length))return m;
   const send=namedSend || buttons.some(b=>b.matches('input[type=submit],button[type=submit]'));
   return (media && (send || m.querySelector(editFields)) || send && m.querySelector(editFields)) ? m : area;
 }
 // The dialog role moved from the inner React Aria dialog to the outer
 // Radix popover. A reaction or profile picker must not edit a chat draft.
 function pickerEditor(n){
   const body=n?.closest?.('.FunPopover__Dialog');
   const popup=body?.closest('.FunPopover,[data-fun-overlay]');
   const dialog=n?.closest?.('[role=dialog]');
   if(!popup || (dialog!==body && dialog!==popup) ||
      popup.closest('[hidden],[inert],[aria-hidden=true]') ||
      body.querySelector('[contenteditable=true],textarea,[data-testid="CompositionInput"]'))return;
   const trigger=document.getElementById(dialog.getAttribute('aria-labelledby') || '');
   const owner=trigger?.closest('.CompositionArea,.CompositionTextArea');
   if(owner)return owner.querySelector(field);
   if(trigger?.closest('button,[role=button]') || !body.querySelector('.FunTabs__TabList'))return;
   const chats=document.querySelectorAll('.CompositionArea .ql-editor[contenteditable]');
   if(chats.length===1 && chats[0].matches(field))return chats[0];
 }
 // A waterfall GIF opens the caption dialog. Stickers and the final
 // submit still need the send gate, even when a search field has focus.
 function pickerItem(n){
   const b=n?.closest?.('button.FunItem__Button[type=button]');
   if(!b || b.form || b.disabled || b.closest('[aria-disabled=true],[hidden],[inert]') ||
      !b.closest('.FunPopover__Dialog .FunPanel'))return;
   const editor=pickerEditor(b);
   if(!editor)return;
   if(b.closest('.FunWaterfall__Item') && b.querySelector('video.FunGif'))return {gif:true};
   const emoji=b.querySelector('.FunStaticEmoji[data-emoji]')?.dataset.emoji;
   if(emoji && !b.querySelector('video,img:not(.FunStaticEmoji)'))return {emoji,editor};
 }
 function auxiliary(e,surface=sendSurface(e.target)){
   const n=e.target;
   if(!n?.closest||n.closest(field)||n.closest('[class*="AttachmentCaption"],[class*="ForwardMessage"]'))return false;
   if(!surface&&n.closest(contacts))return true;
   const b=n.closest('button,[role=button],input[type=submit]');
   if(b && pickerItem(n))return true;
   const label=b&&buttonName(b);
   if(surface&&b&&(/send|发送|傳送|送信|enviar/i.test(label)||b.closest('.CompositionArea__button-edit')))return false;
   if(n.closest('[role=search],input[type=search],[class*="GifSearch"],[class*="GIFSearch"],[class*="EmojiPicker__search"]'))return true;
   if(n.closest('input,textarea,[role=searchbox]')&&/搜索|search|查找/i.test([n.placeholder,n.ariaLabel].join(' ')))return true;
   if(b){
     if(/emoji|表情|gif.?picker|sticker.?button/i.test(label)||b.matches('.FunButton')||
        b.querySelector('.FunButton__Icon--EmojiPicker,.FunButton__Icon--StickerPicker'))return true;
   }
   const panel=n.closest('[role=dialog],.module-Modal,[class*="EditNickname"],[class*="ContactName"],[class*="EditContact"]');
   if(!panel||panel.querySelector(field+',.CompositionArea,[class*="CaptionInput"]'))return false;
   const heading=panel.querySelector('h1,h2,[role=heading],.module-Modal__title');
   return /EditNickname|ContactName|EditContact|NicknameAndNote|昵称|暱稱|编辑联系人|修改联系人|编辑姓名|编辑名称|edit (?:name|contact|nickname)|nickname/i.test([panel.className,panel.ariaLabel,heading?.textContent].join(' '));
 }
 function warn(message){
   if(globalThis.__sdNotice)return globalThis.__sdNotice(message);
   if(!document.body)return;
   const n=document.getElementById('bt-sd-warning')||document.createElement('div');
   n.id='bt-sd-warning';n.dataset.trOwned='1';n.setAttribute('role','alert');
   n.style.cssText='position:fixed;bottom:80px;left:20%;z-index:2147483647;padding:10px;background:#30272a;color:white;pointer-events:none';
   n.textContent=message;document.body.append(n);setTimeout(()=>n.remove(),4500);
 }
 function guard(e){
   if(closed || owned(e.target))return;
   const key=e.type.startsWith('key'),paragraph=e.type==='beforeinput',submit=e.type==='submit';
   if(!ready()){
     const entering=e.type==='compositionstart'||e.type==='paste'||e.type==='drop'||
       paragraph&&e.inputType.startsWith('insert')||
       e.type==='keydown'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.key?.length===1||e.keyCode===229);
     const box=entering&&e.target.closest?.(editFields);
     if(box&&sendSurface(box)&&!auxiliary(e)){
       block(e);
       if(e.type==='compositionstart')box.blur();
       if(!e.repeat)warn('发送保护尚未就绪，聊天输入已暂停。连接恢复后可继续输入。');
       return;
     }
   }
   if(['compositionstart','paste','drop'].includes(e.type))return;
   if(paragraph&&!/^insert(Paragraph|LineBreak)$/.test(e.inputType))return;
   if(key&&e.key!=='Enter'&&e.code!=='Enter'&&e.code!=='NumpadEnter'&&e.key!==' ')return;
   const surface=sendSurface(e.target)||submit&&(sendSurface(e.submitter)||e.target.querySelector(composer));
   const picker=e.target.closest?.('.FunPopover,[data-fun-overlay],.FunPanel,[class*="GifPicker" i],.module-sticker-picker');
   if(picker && pickerItem(e.target))return;
   const card=picker&&e.target.closest?.('button,[role=button],[role=option],[data-gif-id],[data-sticker-id]');
   if(card && (card.querySelector('img:not([class*=emoji i]),video') || card.matches('[data-gif-id],[data-sticker-id]'))){
     if(ready()&&globalThis.__btSendGate?.(e))return;
     block(e);return;
   }
   if(!surface||auxiliary(e,surface)||
      e.target.closest?.('.module-emoji-picker,.module-ReactionPickerPicker,.module-message__buttons'))return;
   const button=e.target.closest?.('button,[role="button"],input[type=submit],[data-testid*="send" i],[data-icon*="send" i],[aria-label^="send" i],[aria-label^="发送"],[class*="send-button" i]');
   if(!key&&!paragraph&&!submit&&!button || key&&e.key===' '&&!button)return;
   const label=button&&buttonName(button);
   if(button && /close|cancel|关闭|取消/i.test(label) && !/send|发送|傳送/i.test(label))return;
   if(button&&!/send|发送|傳送|送信|enviar/i.test(label)&&!button.closest('.CompositionArea__button-edit')&&
       /attach|add file|附件|mic|voice|录音|语音|menu|more|format/i.test(label))return;
   if(!button&&e.target.closest?.(editFields)){
     if(paragraph&&e.inputType==='insertLineBreak')return;
     if(key&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey)return;
     if(key&&(e.isComposing||e.keyCode===229)){
       document.body?.addEventListener(e.type,event=>{if(event===e)event.stopPropagation();},{once:true});
       return;
     }
   }
   const local=[...surface.querySelectorAll(editFields)].filter(n=>!owned(n)&&n.getClientRects().length&&!auxiliary({target:n},surface));
   const connected=ready()&&globalThis.__btSendGate;
   if(connected&&local.length<=1){
     try {
       const result=globalThis.__btSendGate(e);
       // The later translator listener must see the very same KeyboardEvent.
       if(result==='approved-enter' && e.target===local[0] && e.target.matches(field))approved.add(e);
       if(result)return;
     }
     catch { block(e);warn('无法核实编辑器状态，已阻止发送。');return; }
   }
   block(e);
   if(e.type==='click'||e.type==='keydown'&&!e.repeat||submit)
     warn(!connected?'发送保护尚未就绪或与指挥舱断开，未发送。':'无法确认输入框或发送按钮，未发送。');
 }
 for(const type of ['compositionstart','paste','drop','keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit'])
   window.addEventListener(type,guard,{capture:true,passive:false});
})();
