// Only change the local layout of the two visible SMS panes.
(()=>{
 const key='beyond:gv:threads-width:v1';
 const sheet=document.createElement('style');
 sheet.textContent=`
 [data-bt-gv-view] > [data-bt-gv-left]{position:relative!important;box-sizing:border-box}
 [data-bt-gv-view][data-bt-sized] > [data-bt-gv-left]{flex:0 0 var(--bt-left)!important;width:var(--bt-left)!important;min-width:0!important;max-width:none!important}
 [data-bt-gv-view][data-bt-sized] > [data-bt-gv-right]{flex:1 1 0%!important;width:auto!important;min-width:0!important}
 [data-bt-gv-right] gv-message-list :is(.messages-container,ul.list,ul.list>li,gv-message-item,gv-text-message-item,.full-container,.full-container>.container,.message-row),
 [data-bt-gv-right] gv-message-list,[data-bt-gv-right] gv-message-list>section{
   box-sizing:border-box!important;width:100%!important;max-width:none!important;max-inline-size:none!important;min-width:0!important;margin-inline:0!important
 }
 [data-bt-gv-right] gv-message-list ul.list{padding-inline:clamp(10px,1.2vw,24px)!important}
 [data-bt-gv-right] gv-message-list .message-row .bubble-container{max-width:65%!important;min-width:0!important;box-sizing:border-box}
 [data-bt-gv-right] gv-message-list .bubble-container>.bubble{max-width:100%!important;box-sizing:border-box;overflow-wrap:anywhere}
 [data-bt-gv-right] gv-message-list .bubble-container :is(img:not(.emoji),video){max-width:100%!important}
 [data-bt-gv-grip]{position:absolute;inset:0 0 0 auto;width:7px;z-index:5;cursor:col-resize;touch-action:none;user-select:none}
 [data-bt-gv-grip]:is(:hover,:active,:focus-visible){background:linear-gradient(90deg,transparent 3px,#4285f6 3px 5px,transparent 5px)}
 `;
 (document.head||document.documentElement).append(sheet);
 let current=null,preferred=null;
 try{const n=Number(localStorage.getItem(key));if(n>=224&&n<=640)preferred=n;}catch{}
 function sync(){
   if(document.hidden)return;
   const list=location.pathname.split('/').includes('messages')&&document.querySelector('gv-thread-list');
   const view=list&&list.closest('.messaging-view,gv-threads-view');
   const left=view&&view.querySelector(':scope > :is(.threads,gv-thread-list),:scope > :has(gv-thread-list)');
   const right=view&&view.querySelector(':scope > .thread-detail-container,:scope > gv-thread-details,:scope > :has(gv-thread-details)');
   if(left&&left===right){current?.dispose();current=null;return;}
   if(current&&current.view===view&&current.left===left&&current.right===right&&current.grip.isConnected)return;
   current?.dispose();current=null;
   if(!left||!right)return;
   const grip=document.createElement('div');
   grip.dataset.btGvGrip='';grip.dataset.trOwned='1';grip.tabIndex=0;
   grip.setAttribute('role','separator');grip.setAttribute('aria-orientation','vertical');
   grip.setAttribute('aria-label','联系人列表宽度');grip.title='拖动调整宽度，双击恢复默认';
   const measure=()=>left.offsetWidth;
   let drag=null,frame=0;
   function reset(){
     delete view.dataset.btGvView;delete view.dataset.btSized;
     delete left.dataset.btGvLeft;delete right.dataset.btGvRight;
     view.style.removeProperty('--bt-left');grip.hidden=true;drag=null;
   }
   function resize(){
     const l=left.getBoundingClientRect(),r=right.getBoundingClientRect();
     const max=Math.min(640,left.offsetWidth+right.offsetWidth-380);
     if(max<224||!l.width||!r.width||l.right>r.left+2||!getComputedStyle(view).display.includes('flex')){reset();return;}
     if(!view.hasAttribute('data-bt-gv-view')){
       view.dataset.btGvView='';left.dataset.btGvLeft='';right.dataset.btGvRight='';grip.hidden=false;
     }
     const value=drag?.value??preferred;
     const width=Math.round(Math.min(max,Math.max(224,value??measure())));
     if(value==null){delete view.dataset.btSized;view.style.removeProperty('--bt-left');}
     else if(view.style.getPropertyValue('--bt-left')!==width+'px'){
       view.style.setProperty('--bt-left',width+'px');view.dataset.btSized='';
     }
     grip.setAttribute('aria-valuemin','224');grip.setAttribute('aria-valuemax',String(max));grip.setAttribute('aria-valuenow',String(width));
   }
   function save(n){
     preferred=n;resize();
     try{if(n==null)localStorage.removeItem(key);else localStorage.setItem(key,String(n));}catch{}
   }
   function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;resize();});}
   grip.onpointerdown=e=>{
     if(e.button!==0||drag)return;
     e.stopPropagation();grip.setPointerCapture(e.pointerId);
     drag={id:e.pointerId,x:e.clientX,start:measure()};
   };
   grip.onpointermove=e=>{
     if(e.pointerId!==drag?.id)return;
     drag.value=drag.start+(e.clientX-drag.x)*measure()/Math.max(1,left.getBoundingClientRect().width);schedule();
   };
   grip.onpointerup=e=>{
     if(e.pointerId!==drag?.id)return;
     resize();const changed=drag?.value!=null;drag=null;
     if(changed)save(Number(grip.getAttribute('aria-valuenow')));
   };
   grip.onlostpointercapture=()=>{drag=null;resize();};
   grip.onclick=e=>e.stopPropagation();
   grip.ondblclick=e=>{e.stopPropagation();save(null);};
   grip.onkeydown=e=>{
     if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return;
     e.preventDefault();e.stopPropagation();
     save(e.key==='Home'?null:Math.round(Math.max(224,Math.min(Number(grip.getAttribute('aria-valuemax')),measure()+(e.key==='ArrowRight'?16:-16)))));
   };
   left.append(grip);
   const ro=new ResizeObserver(schedule);ro.observe(view);ro.observe(left);ro.observe(right);
   current={view,left,right,grip,resize,dispose(){ro.disconnect();cancelAnimationFrame(frame);reset();grip.remove();}};
   resize();
 }
 // Only a physical unmodified Escape in the open SMS conversation may leave it.
 const visible=n=>!!n.getClientRects().length&&getComputedStyle(n).visibility==='visible';
 const overlay='dialog[open],[role="dialog"],[role="menu"],[role="listbox"],.cdk-overlay-pane,.cdk-overlay-backdrop,[data-crm-overlay],.ct-panel:not([hidden]),#bt-dock:not([hidden]),gv-active-call,gv-ongoing-call,gv-emoji-picker,gv-attachment-preview';
 const blocked=()=>document.fullscreenElement||document.hidden||Array.from(document.querySelectorAll(overlay)).some(visible);
 let consumeUp=false;
 window.addEventListener('keyup',e=>{
   if(e.key==='Escape'&&consumeUp&&e.isTrusted){consumeUp=false;e.preventDefault();e.stopImmediatePropagation();}
 },true);
 window.addEventListener('blur',()=>{consumeUp=false;});
 window.addEventListener('keydown',e=>{
   if(e.key!=='Escape'||!e.isTrusted)return;
   if(e.repeat&&consumeUp){e.preventDefault();e.stopImmediatePropagation();return;}
   consumeUp=false;
   if(e.isComposing||e.keyCode===229||e.repeat||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.defaultPrevented)return;
   const url=new URL(location.href);
   if(!/^\/u\/\d+\/messages\/?$/.test(url.pathname)||!url.searchParams.get('itemId')||blocked())return;
   const entries=[...document.querySelectorAll('gv-message-entry textarea')].filter(visible);
   if(entries.length!==1||entries[0].value||entries[0].disabled||entries[0].readOnly)return;
   if(e.target!==entries[0]&&e.target.closest?.('input,textarea,[contenteditable=true],[role=search],[role=combobox],[aria-expanded=true],#ct-ui,#bt-dock'))return;
   if([...document.querySelectorAll('gv-message-entry input[type=file]')].some(n=>n.files?.length)||
      Array.from(document.querySelectorAll('gv-message-entry :is(img:not(.emoji):not(button img),video,[class*="attachment-preview" i],[class*="media-preview" i],gv-message-attachment)')).some(visible))return;
   const accountPath=url.pathname.replace(/\/$/,'');
   const links=[...document.querySelectorAll('mat-nav-list :is(a,button,[role=link]),.navListItemWrapper .navListItem,nav a.navListItem')].filter(n=>{
     if(!visible(n)||n.closest('[hidden],[inert],[disabled],[aria-disabled="true"],[aria-hidden="true"]')||n.hasAttribute('download')||(n.target&&n.target!=='_self'))return false;
     const href=n.getAttribute('href');
     if(href&&href!=='#'){
       try{
         const u=new URL(href,location.href);
         return u.origin===location.origin&&u.pathname.replace(/\/$/,'')===accountPath&&!u.searchParams.has('itemId')&&!u.hash;
       }catch{return false;}
     }
     const label=n.querySelector('.navItemLabel')?.textContent||n.getAttribute('aria-label')||n.title||'';
     return /^(messages|短信|消息|信息|簡訊|訊息|mensajes)$/i.test(label.trim());
   });
   if(links.length!==1)return;
   const link=links[0];
   consumeUp=true;e.preventDefault();e.stopImmediatePropagation();
   const cancelFallback=event=>{if(event.target===link)event.preventDefault();};
   window.addEventListener('click',cancelFallback);
   try{link.click();}finally{window.removeEventListener('click',cancelFallback);}
 },true);
 document.addEventListener('visibilitychange',sync);
 window.addEventListener('pageshow',sync);
 setInterval(sync,1200);sync();
})();