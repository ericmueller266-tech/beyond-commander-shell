// Separate lifetime from the translator. Installed in a private world before the UI.
(()=>{
 if(globalThis.__sdGate)return;
 const field='.CompositionArea .ql-editor[contenteditable="true"],[data-testid="CompositionInput"] .ql-editor[contenteditable="true"]';
 const block=e=>{e.preventDefault();e.stopImmediatePropagation();};
 const owned=n=>n?.closest?.('[data-tr-owned],#ct-ui,#bt-dock');
 const han=/\p{Script=Han}/u;
 let until=0,closed=false;
 function ready(){return !closed&&performance.now()<until&&!!document.querySelector('#ct-ui')&&!!globalThis.__sdBoot;}
 const gate=globalThis.__sdGate={
   field,ready,
   beat(){if(closed)return false;until=performance.now()+4000;return ready();},
   stop(){closed=true;until=0;document.documentElement?.classList.remove('bt-railed','bt-dock-open');
     document.querySelectorAll('#ct-ui,#bt-dock,.ct-row[data-tr-owned]').forEach(n=>n.remove());},
 };
 document.addEventListener('bt-strict-send-guard-ready',e=>{if(ready())e.preventDefault()},true);
 function guard(e){
   if(closed||owned(e.target))return;
   const key=e.type.startsWith('key');
   if(key&&e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.key!==' ')return;
   const button=e.target.closest?.('button,[role="button"],input[type=submit]');
   if(!key&&!button&&e.type!=='submit')return;
   const editors=[...document.querySelectorAll('[contenteditable="true"],textarea')].filter(n=>!owned(n)&&n.getClientRects().length&&!n.closest('[role=search]'));
   const input=editors.find(n=>n.matches(field));
   const inComposer=e.target.closest?.('.CompositionArea,[data-testid="CompositionInput"],[contenteditable="true"]');
   const sendButton=button&&(/send|发送|傳送|送信|enviar/i.test([button.title,button.ariaLabel,button.className,button.textContent].join(' '))||button.closest('.CompositionArea__button-edit'));
   if(key&&e.key===' '&&!button)return;
   if(key&&!inComposer&&!sendButton&&!e.ctrlKey&&!e.metaKey&&e.target.closest?.('input,[role=search]'))return;
   if(!key&&!inComposer&&!sendButton&&e.type!=='submit'&&!e.target.closest?.('[role=dialog]'))return;
   const chinese=editors.some(n=>han.test(n.value??n.textContent));
   if(!ready()||chinese||(!input&&(inComposer||sendButton||e.type==='submit'))){
     if(key&&e.key===' '&&inComposer&&!button)return;
     if(key&&e.isComposing){e.stopImmediatePropagation();return;}
     if(key&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&input?.contains(e.target)&&e.key==='Enter'){e.stopImmediatePropagation();return;}
     block(e);
     if(ready()&&chinese&&input?.contains(e.target)&&e.type==='keydown'&&e.key==='Enter'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)globalThis.__sdDraft?.(input);
   }
 }
 for(const type of ['keydown','keypress','keyup','pointerdown','mousedown','click','submit'])window.addEventListener(type,guard,true);
})();