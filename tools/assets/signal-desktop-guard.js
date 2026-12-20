// Separate lifetime from the translator. Installed in a private world before the UI.
(()=>{
 if(globalThis.__sdGate)return;
 const field=':is(.CompositionArea,[data-testid="CompositionInput"]) .ql-editor:is([contenteditable="true"],[contenteditable="plaintext-only"])';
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
 window.setInterval=(fn,...args)=>{if(closed||typeof fn!=='function')return 0;const id=repeat(fn,...args);intervals.add(id);return id;};
 const cancelInterval=window.clearInterval.bind(window);
 window.clearInterval=id=>{intervals.delete(id);cancelInterval(id);};
 window.setTimeout=(fn,...args)=>closed||typeof fn!=='function'?0:later((...a)=>{if(!closed)fn(...a)},...args);
 // Hover never selects a conversation. A late response must still belong to the same visible unread row.
 const base='.module-conversation-list__item--contact-or-conversation';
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
     const [original,translated]=selected.map(v=>v.trim());
     const complete=selected.every((v,i)=>!v.trim()||v.trim()===whole[i].trim());
     if(!original&&!translated)continue;
     const outgoing=body.closest('.module-message__text--outgoing,.module-message--outgoing');
     const sender=body.closest('.module-message')?.querySelector('.module-message__author,.module-message__author-name')?.textContent.trim();
     const who=outgoing?'我':sender||gate.label()||'对方';
     lines.push((complete?who+'：':'')+(original||translated)+(original&&translated?'\n译文：'+translated:''));
   }
   if(!lines.length)return;
   e.clipboardData.setData('text/plain',lines.join('\n\n'));
   e.preventDefault();e.stopImmediatePropagation();
 },true);
 const gate=globalThis.__sdGate={
   approved:e=>approved.has(e)||auxiliary(e),
   temporary(el){
     const row=el.closest('.module-message, .module-message__container');
     return !row || !!el.closest('[data-expire-timer],[data-view-once],[data-expires-at]') ||
       !!row.querySelector('[class*="expire-timer" i],[class*="ExpirationTimer" i],[class*="expiration-timer" i],[class*="view-once" i]') ||
       !!document.querySelector('[class*="ConversationHeader" i] [class*="disappearing" i],[class*="ConversationHeader" i] [class*="timer" i],.module-conversation-header [class*="timer" i]');
   },
   thread(){
     const active=document.querySelectorAll('.module-conversation-list__item--contact-or-conversation--is-selected[data-id]');
     const id=active.length===1&&active[0].dataset.id;
     return id?'signal:'+id:'';
   },
   label(){return document.querySelector('.module-ConversationHeader__header__info__title')?.textContent?.trim()||'';},
   field,ready,
   beat(guardOnly=false){if(closed||controller.signal.aborted)return false;until=performance.now()+4000;return guardOnly||ready();},
   stop(){closed=true;until=0;controller.abort();
     for(const id of intervals)clearInterval(id);
     for(const observer of watches)observer.disconnect();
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
 function sendSurface(n){
   const area=n?.closest?.(composer);
   if(area)return area;
   const m=n?.closest?.('[role=dialog],[aria-modal=true],dialog[open],.module-Modal,[class*="AddCaptionModal"],[class*="SendMediaModal"],[class*="ForwardMessage"]');
   if(!m)return null;
   const heading=m.querySelector('h1,h2,[role=heading],.module-Modal__title,[class*="Modal__title"]');
   return /AddCaption|SendMedia|MediaEditor|ForwardMessage|添加消息|添加说明|add (?:a )?(?:message|caption)/i.test([m.className,m.ariaLabel,heading?.textContent].join(' '))?m:null;
 }
 function mediaSend(e,m){
   if(!m||m.matches(composer)||m.closest('[class*="ForwardMessage"]')||!m.getClientRects().length)return null;
   const b=e.target?.closest?.('button,[role=button],input[type=submit]');
   if(!b||!/^(?:send|发送|傳送|送信|enviar)$/i.test((b.ariaLabel||b.textContent||b.value||'').trim()))return null;
   if(![...m.querySelectorAll('video,img,canvas')].some(n=>n.clientWidth>=60&&n.clientHeight>=48))return null;
   const editors=[...m.querySelectorAll('[contenteditable]:not([contenteditable=false]),textarea,[role=textbox],input[type=text],input:not([type])')].filter(n=>!owned(n)&&n.getClientRects().length);
   return ready()&&e.isTrusted&&!!gate.thread()&&!e.isComposing&&e.keyCode!==229&&!e.repeat&&
     !globalThis.__sdPending?.()&&editors.length>0&&!editors.some(n=>han.test(n.value??n.textContent??''));
 }
 function auxiliary(e,surface=sendSurface(e.target)){
   const n=e.target;
   if(!n?.closest||n.closest(field)||n.closest('[class*="AttachmentCaption"],[class*="ForwardMessage"]'))return false;
   if(!surface&&n.closest(contacts))return true;
   const b=n.closest('button,[role=button],input[type=submit]');
   const label=b&&[b.title,b.ariaLabel,b.className,b.dataset.testid,b.textContent].join(' ');
   if(surface&&b&&(/send|发送|傳送|送信|enviar/i.test(label)||b.closest('.CompositionArea__button-edit')))return false;
   if(n.closest('[role=search],input[type=search],[class*="GifSearch"],[class*="GIFSearch"],[class*="EmojiPicker__search"]'))return true;
   if(n.closest('input,textarea,[role=searchbox]')&&/搜索|search|查找/i.test([n.placeholder,n.ariaLabel].join(' ')))return true;
   if(b){
     const described=(b.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
     const name=label+' '+described;
     if(surface&&/send|发送|傳送|送信|enviar/i.test(name))return false;
     if(/emoji|表情|gif.?picker|sticker.?button/i.test(name)||b.matches('.FunButton')||
        b.querySelector('.FunButton__Icon--EmojiPicker,.FunButton__Icon--StickerPicker'))return true;
   }
   const panel=n.closest('[role=dialog],.module-Modal,[class*="EditNickname"],[class*="ContactName"],[class*="EditContact"]');
   if(!panel||panel.querySelector(field+',.CompositionArea,[class*="CaptionInput"]'))return false;
   const heading=panel.querySelector('h1,h2,[role=heading],.module-Modal__title');
   return /EditNickname|ContactName|EditContact|NicknameAndNote|昵称|暱稱|编辑联系人|修改联系人|编辑姓名|编辑名称|edit (?:name|contact|nickname)|nickname/i.test([panel.className,panel.ariaLabel,heading?.textContent].join(' '));
 }
 let gesture=null;
 const resetGesture=()=>{gesture=null;};
 window.addEventListener('blur',resetGesture);
 for(const type of ['input','compositionstart','pointercancel'])window.addEventListener(type,resetGesture,true);
 function guard(e){
   if(e.type==='keydown'||e.type==='pointerdown')resetGesture();
   if(closed||owned(e.target))return;
   const key=e.type.startsWith('key');
   if(key&&e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.key!==' ')return;
   const surface=sendSurface(e.target);
   if(!surface&&e.target.closest?.(contacts)){approved.add(e);return;}
   const button=e.target.closest?.('button,[role="button"],input[type=submit]');
   if(!key&&!button&&e.type!=='submit')return;
   const media=mediaSend(e,surface);
   if(media!==null){if(media)approved.add(e);else block(e);return;}
   if(auxiliary(e,surface))return;
   // 表情 / 贴纸 / GIF 面板、消息上的点赞（回应）按钮：点表情只是往输入框里插入或给消息加回应，不会发出输入框里的文字，输入框有中文也要放行
   if(e.target.closest?.('.FunPopover,[data-fun-overlay],.FunPanel,.module-emoji-picker,.module-sticker-picker,.module-ReactionPickerPicker,.module-message__buttons'))return;
   if(key&&e.key===' '&&!button)return;
   const editors=[...document.querySelectorAll('[contenteditable]:not([contenteditable=false]),textarea,[role=textbox],.CompositionArea input[type=text]')].filter(n=>!owned(n)&&n.getClientRects().length&&!n.closest('[role=search]'));
   const input=editors.find(n=>n.matches(field));
   const inComposer=e.target.closest?.(composer+',[contenteditable="true"],[contenteditable="plaintext-only"]');
   const sendButton=button&&surface&&(/send|发送|傳送|送信|enviar/i.test([button.title,button.ariaLabel,button.className,button.textContent].join(' '))||button.closest('.CompositionArea__button-edit'));
   // 只管会把输入框文字发出去的操作：在输入框里按 Enter、点发送类按钮、提交表单。
   // 弹窗里的其他按钮（关闭、删除确认、转发选人、设置…）和别处按 Enter 都不拦（以前输入框有中文时会被一起拦）
   if(key&&!inComposer&&!sendButton)return;
   if(!key&&!inComposer&&!sendButton&&e.type!=='submit')return;
   // 粤语 / 日语译文本来就带汉字：刚翻好、没改过的译文由翻译器确认放行（和网页端一样），别的带汉字的照样拦
   const translatedHan=!!input&&editors.length===1&&!input.dispatchEvent(new Event('bt-verify-translated-han',{bubbles:true,cancelable:true}));
   const chinese=!translatedHan&&editors.some(n=>han.test(n.value??n.textContent));
   const unknown=editors.some(n=>!input||(!input.contains(n)&&!n.contains(input)));
   const pending=globalThis.__sdPending?.()===true;
   // A missing translator cannot approve Han text. Allow the user's native
   // send only for an unambiguous, nonempty, unchanged foreign draft.
   if(!ready()&&!chinese&&!unknown&&!pending&&input&&input.textContent.trim()&&e.isTrusted&&
      !e.isComposing&&e.keyCode!==229&&!e.repeat&&gate.thread()&&
      ((key&&input.contains(e.target)&&e.key==='Enter'&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey)||
       (sendButton&&button.closest('.CompositionArea')?.contains(input)))){
     approved.add(e);return;
   }
   if(gesture?.denied&&button===gesture.button&&(e.type==='mousedown'||e.type==='click')){
     if(e.type==='click')resetGesture();
     block(e);return;
   }
   if(gesture&&e.isTrusted&&gesture.input===input&&input?.isConnected&&gesture.thread===gate.thread()&&
      gesture.draft===input.textContent&&ready()&&!pending&&!unknown&&globalThis.__sdManual?.()&&
      !e.isComposing&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&performance.now()<gesture.until){
     const paired=gesture.key
       ? e.key==='Enter'&&input.contains(e.target)&&(e.type==='keyup'||(e.type==='keypress'&&!gesture.pressed))
       : button===gesture.button&&(e.type==='click'||(e.type==='mousedown'&&!gesture.pressed));
     if(paired){
       if(e.type==='keyup'||e.type==='click')resetGesture();else gesture.pressed=true;
       approved.add(e);return;
     }
   }
   if(!ready()||chinese||pending||(unknown&&(key||sendButton||inComposer||e.type==='submit'))||(!input&&(sendButton||e.type==='submit'))){
     if(key&&e.key===' '&&inComposer&&!button)return;
     if(key&&(e.isComposing||e.keyCode===229)){e.stopImmediatePropagation();return;}
     if(key&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&input?.contains(e.target)&&e.key==='Enter'){e.stopImmediatePropagation();return;}
     const enter=e.type==='keydown'&&e.key==='Enter'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&input?.contains(e.target);
     const click=(e.type==='pointerdown'&&e.button===0||e.type==='click')&&sendButton&&button.closest('.CompositionArea')?.contains(input);
     if(ready()&&chinese&&!unknown&&!pending&&input&&e.isTrusted&&(enter||click)&&globalThis.__sdManual?.()){
       const draft=input.textContent,thread=gate.thread();
       if(thread&&han.test(draft)&&window.confirm('这条消息含有中文。确认直接发送原文？')&&
          ready()&&input.isConnected&&input.textContent===draft&&gate.thread()===thread&&globalThis.__sdManual()&&!globalThis.__sdPending?.()){
         if(enter||e.type==='pointerdown')gesture={input,thread,draft,key:enter,button,until:performance.now()+1500};
         approved.add(e);return;
       }
       if(e.type==='pointerdown')gesture={denied:true,button};
       block(e);return;
     }
     block(e);
     if(ready()&&chinese&&input?.contains(e.target)&&e.type==='keydown'&&e.key==='Enter'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)globalThis.__sdDraft?.(input);
   }
 }
 for(const type of ['keydown','keypress','keyup','pointerdown','mousedown','click','submit'])window.addEventListener(type,guard,true);
})();
