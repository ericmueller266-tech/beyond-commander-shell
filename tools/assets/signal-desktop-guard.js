// Separate lifetime from the translator. Installed in a private world before the UI.
(()=>{
 if(globalThis.__sdGate)return;
 const field='.CompositionArea .ql-editor[contenteditable="true"],[data-testid="CompositionInput"] .ql-editor[contenteditable="true"]';
 const block=e=>{e.preventDefault();e.stopImmediatePropagation();};
 const owned=n=>n?.closest?.('[data-tr-owned],#ct-ui,#bt-dock');
 const han=/\p{Script=Han}/u;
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
 for(const key of ['MutationObserver','IntersectionObserver','ResizeObserver']){
   const Base=globalThis[key];if(!Base)continue;
   globalThis[key]=class extends Base{
     observe(...args){if(!closed){watches.add(this);super.observe(...args);}}
     disconnect(){watches.delete(this);super.disconnect();}
   };
 }
 const repeat=window.setInterval.bind(window),later=window.setTimeout.bind(window);
 window.setInterval=(fn,...args)=>{if(closed)return 0;const id=repeat(fn,...args);intervals.add(id);return id;};
 window.setTimeout=(fn,...args)=>closed?0:later((...a)=>{if(!closed)fn(...a)},...args);
 const gate=globalThis.__sdGate={
   thread(){
     const active=document.querySelectorAll('.module-conversation-list__item--contact-or-conversation--is-selected[data-id]');
     const id=active.length===1&&active[0].dataset.id;
     return id?'signal:'+id:'';
   },
   label(){return document.querySelector('.module-ConversationHeader__header__info__title')?.textContent?.trim()||'';},
   field,ready,
   beat(){if(closed)return false;until=performance.now()+4000;return ready();},
   stop(){closed=true;until=0;controller.abort();
     for(const id of intervals)clearInterval(id);
     for(const observer of watches)observer.disconnect();
     document.querySelectorAll('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,#bt-ui5-style').forEach(n=>n.remove());
     document.documentElement?.removeAttribute('data-bt-crm');document.documentElement?.classList.remove('bt-railed','bt-dock-open');
     document.querySelectorAll('#ct-ui,#bt-dock,.ct-row[data-tr-owned]').forEach(n=>n.remove());},
 };
 document.addEventListener('bt-strict-send-guard-ready',e=>{if(ready())e.preventDefault()},true);
 function guard(e){
   if(closed||owned(e.target))return;
   const key=e.type.startsWith('key');
   if(key&&e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.key!==' ')return;
   const button=e.target.closest?.('button,[role="button"],input[type=submit]');
   if(!key&&!button&&e.type!=='submit')return;
   const editors=[...document.querySelectorAll('[contenteditable]:not([contenteditable=false]),textarea,[role=textbox],.CompositionArea input[type=text]')].filter(n=>!owned(n)&&n.getClientRects().length&&!n.closest('[role=search]'));
   const input=editors.find(n=>n.matches(field));
   const inComposer=e.target.closest?.('.CompositionArea,[data-testid="CompositionInput"],[contenteditable="true"]');
   const sendButton=button&&(/send|发送|傳送|送信|enviar/i.test([button.title,button.ariaLabel,button.className,button.textContent].join(' '))||button.closest('.CompositionArea__button-edit'));
   if(key&&e.key===' '&&!button)return;
   if(key&&!inComposer&&!sendButton&&!e.ctrlKey&&!e.metaKey&&e.target.closest?.('input,[role=search]'))return;
   if(!key&&!inComposer&&!sendButton&&e.type!=='submit'&&!e.target.closest?.('[role=dialog]'))return;
   const chinese=editors.some(n=>han.test(n.value??n.textContent));
   const unknown=editors.some(n=>!input||(!input.contains(n)&&!n.contains(input)));
   const pending=globalThis.__sdPending?.()===true;
   if(!ready()||chinese||pending||(unknown&&(key||sendButton||inComposer||e.type==='submit'))||(!input&&(sendButton||e.type==='submit'))){
     if(key&&e.key===' '&&inComposer&&!button)return;
     if(key&&e.isComposing){e.stopImmediatePropagation();return;}
     if(key&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&input?.contains(e.target)&&e.key==='Enter'){e.stopImmediatePropagation();return;}
     block(e);
     if(ready()&&chinese&&input?.contains(e.target)&&e.type==='keydown'&&e.key==='Enter'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)globalThis.__sdDraft?.(input);
   }
 }
 for(const type of ['keydown','keypress','keyup','pointerdown','mousedown','click','submit'])window.addEventListener(type,guard,true);
})();