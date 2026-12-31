 function whatsAppDraftTarget(){
   const main=document.querySelector('#main')||document.querySelector('[role="main"]');
   if(!main)return null;
   const fields=[...main.querySelectorAll('footer [contenteditable="true"],[data-testid="conversation-compose-box-input"][contenteditable="true"]')].filter(el=>
     !el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[data-tr-owned]')&&
     !el.parentElement?.closest('[contenteditable="true"]')&&el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
   if(fields.length!==1)return null;
   const header=main.querySelector('header');
   const title=header?.querySelector('[data-testid="conversation-info-header-chat-title"]');
   const raw=(title?.textContent||header?.querySelector('span[title]')?.title||'').trim();
   const digits=raw.replace(/\s*[(（](?:you|你|您|自己)[)）]$/i,'').replace(/[ ()\u00a0.-]/g,'');
   const phone=/^\+[1-9]\d{5,14}$/.test(digits)?digits.slice(1):'';
   const ids=[...main.querySelectorAll('[data-id]')].slice(-40).map(n=>n.dataset.id);
   const links=[...(header?.querySelectorAll('a[href]')||[])].map(a=>a.href);
   const peer=globalThis.BTContactKey?.fromEvidence(ids,links)||'';
   const peerPhone=/^wa:(\d+)@c\.us$/.exec(peer)?.[1]||'';
   if(phone&&peerPhone&&phone!==peerPhone)return null;
   // New WhatsApp builds expose message IDs without a chat ID for saved contacts.
   // Use only outer message containers and confirm the selected row against the chat header.
   const anchors=new Set();
   let selected=null;
   if(!peer&&!phone){
     const rows=document.querySelectorAll('#pane-side [aria-selected="true"]');
     selected=rows.length===1?rows[0]:null;
     if(!raw||!selected||selected.querySelector('span[title]')?.title?.trim()!==raw)return null;
     for(const msg of main.querySelectorAll('[data-id][data-testid^="conv-msg-"]')){
       const id=msg.dataset.id;
       if(/^[0-9a-f]{16,64}$/i.test(id)&&msg.dataset.testid==='conv-msg-'+id&&!msg.parentElement?.closest('[data-testid^="conv-msg-"]'))anchors.add(id);
     }
     if(!anchors.size)return null;
   }
   return {el:fields[0],peer,phone:peerPhone||phone,raw,selected,anchors};
 }
 function bindWhatsAppDraft(){
   const opened=whatsAppDraftTarget();
   return ()=>{
     if(!opened)return null;
     const live=whatsAppDraftTarget();
     if(!live||(opened.peer&&live.peer&&opened.peer!==live.peer)||(opened.phone&&live.phone&&opened.phone!==live.phone))return null;
     if((opened.peer&&opened.peer===live.peer)||(opened.phone&&opened.phone===live.phone))return live.el;
     if(opened.raw!==live.raw||!opened.anchors.size||!live.anchors.size)return null;
     let matches=0;
     for(const id of opened.anchors)if(live.anchors.has(id))matches++;
     // A second independent anchor allows a rerender. A single message also needs the original row.
     return matches>=2||(matches===1&&opened.selected===live.selected)?live.el:null;
   };
 }
 function decode(data){
   if(!data?.base64||data.base64.length>34952536)throw Error('文件无效或超过 25 MB');
   const parts=[];
   for(let offset=0;offset<data.base64.length;offset+=65536){
     const chunk=atob(data.base64.slice(offset,offset+65536)),bytes=new Uint8Array(chunk.length);
     for(let i=0;i<chunk.length;i++)bytes[i]=chunk.charCodeAt(i);
     parts.push(bytes);
   }
   return new Blob(parts,{type:data.contentType});
 }
 function nativeDraftEvidence(main,file) {
   const regions=[main,...document.querySelectorAll('[role="dialog"],[data-testid="drawer-middle"]')];
   const evidence=new Set();
   for(const region of regions){
     if(!region || region.closest('#ct-ui,[data-tr-owned]'))continue;
     const visible=n=>n.getClientRects().length&&!n.closest('#ct-ui,[data-tr-owned],[hidden],[aria-hidden="true"],.message-in,.message-out,[data-testid^="conv-msg-"]');
     const send=[...region.querySelectorAll('[role="button"][aria-label^="Send "],button[aria-label^="Send "],button[aria-label^="发送"],button[aria-label="Send"],button[aria-label="发送"],[role="button"][aria-label="Send"],[data-icon="send"],[data-icon="wds-ic-send-filled"],[data-testid="send"]')].find(n=>visible(n)&&!n.closest('footer'));
     if(!send)continue;
     if(file.type==='image/gif'){
       for(const n of region.querySelectorAll('span,div[title],p'))if(visible(n)&&n.childElementCount===0&&(n.textContent.trim()===file.name||n.title===file.name))evidence.add(n);
     }else{
       for(const n of region.querySelectorAll('video'))if(visible(n)&&/^(blob:|data:video\/)/.test(n.currentSrc||n.src||n.querySelector('source')?.src||''))evidence.add(n);
     }
   }
   return evidence;
 }
