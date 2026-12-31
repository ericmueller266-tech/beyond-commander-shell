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
// #include inject/signal-desktop-guard/unread.js
 const approved=new WeakSet();
// #include inject/signal-desktop-guard/copy.js
// #include inject/signal-desktop-guard/thread.js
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
// #include inject/signal-desktop-guard/surfaces.js
// #include inject/signal-desktop-guard/guard.js
 for(const type of ['compositionstart','paste','drop','keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit'])
   window.addEventListener(type,guard,{capture:true,passive:false});
})();
