(()=>{
 'use strict';
 let dismiss,clearAttachment;
 globalThis.closeBeyondMediaDraft=()=>dismiss?.();
 function node(tag,text,parent){const el=document.createElement(tag);if(text!==null)el.textContent=text;parent?.append(el);return el;}
 function button(parent,label,fn){const b=node('button',label,parent);b.type='button';b.onclick=fn;return b;}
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
 async function attachWhatsApp(file,options){
   const {current,resolveEditor}=options;
   const editor=resolveEditor(),main=editor?.closest('#main,[role="main"]'),footer=editor?.closest('footer');
   if(!main||!footer||!current())throw Error('原聊天输入框或发送保护尚未就绪，请重新打开媒体栏。');
   const documentFile=file.type==='image/gif', before=nativeDraftEvidence(main,file);
   if(before.size)throw Error('请先处理当前的 WhatsApp 附件草稿。');
   const transfer=new DataTransfer();transfer.items.add(file);
   const buttonLabel=n=>[n.getAttribute('aria-label'),n.getAttribute('title'),n.getAttribute('data-testid'),n.getAttribute('data-icon'),n.textContent].filter(Boolean).join(' ').trim();
   // 中文版 WhatsApp 的“+”标签是“附加”，图标名也会换（plus-rounded / wds-ic-plus…），只要沾边就算
   const isAttach=n=>{const label=buttonLabel(n);return /(attach|attachment|clip|paperclip|media|photo|file|plus|附件|附加|添加|加号|媒体|照片|文件|相片|파일|adjuntar|pièce jointe)/i.test(label)||!!n.querySelector?.('[data-icon*="clip" i],[data-icon*="plus" i],[data-icon*="attach" i],[data-testid*="attach" i],[data-testid*="media" i]');};
   const notAttach=n=>/(emoji|sticker|gif|voice|ptt|mic|send|表情|贴纸|语音|发送|录音)/i.test(buttonLabel(n)+' '+[...(n.querySelectorAll?.('[data-icon]')||[])].map(x=>x.getAttribute('data-icon')).join(' '));
   const visibleNode=n=>typeof n.getClientRects==='function'&&n.getClientRects().length;
   const findAttach=()=>{
     const roots=[footer,main,...document.querySelectorAll('[role="dialog"],[data-testid*="drawer" i]')].filter(Boolean);
     for(const root of roots){if(typeof root.querySelectorAll!=='function')continue;const found=[...root.querySelectorAll('button,[role="button"],[data-icon],[data-testid]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&isAttach(n));if(found)return found;}
     const any=[...document.querySelectorAll('button,[role="button"],[data-icon],[data-testid]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&isAttach(n));
     if(any)return any;
     // 认不出标签：取输入栏里第一个不是表情 / 贴纸 / 语音 / 发送的按钮（WhatsApp 的“+”排第一）。点错也只会打不开下面要核对的菜单
     return [...footer.querySelectorAll('button,[role="button"]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&!notAttach(n));
   };
   let attachButton=findAttach();
   for(let n=0;!attachButton&&n<20;n++){await new Promise(r=>setTimeout(r,100));attachButton=findAttach();}
   if(!attachButton)throw Error('未找到 WhatsApp 的附件菜单，请确认当前聊天已加载后重试。');
   const menuItem=()=>[...document.querySelectorAll('[role="menuitem"]')].find(n=>{
     const label=(n.getAttribute('aria-label')||n.textContent).trim();
     return !n.closest('#ct-ui')&&n.getClientRects().length&&(documentFile?/^(Document|文档|文件)$/i:/^(Photos? (?:&|and) videos?|照片和视频|相片和影片|照片和影片)$/i).test(label);
   });
   if(!menuItem())attachButton.click();
   for(let n=0;n<12&&!menuItem();n++)await new Promise(r=>setTimeout(r,70));
   const item=menuItem();
   if(!item||!current())throw Error('未能确认原聊天的附件菜单，请重新选择附件。');
   // WhatsApp creates its file input in a portal when the menu item is clicked.
   // Capture only that synchronous chooser, then let its own change handler build the draft.
   let target=null;
   function capture(e){
     const field=e.target;
     if(!(field instanceof HTMLInputElement)||field.type!=='file')return;
     e.preventDefault();
     const accepts=field.accept.toLowerCase().split(',').map(s=>s.trim());
     if(!field.disabled&&!field.hasAttribute('capture')&&(documentFile?accepts.some(v=>['*','*/*',''].includes(v)):accepts.some(v=>v==='video/*'||v===file.type)))target=field;
   }
   document.addEventListener('click',capture,true);
   try{item.click();}finally{document.removeEventListener('click',capture,true);}
   if(!target||!current())throw Error('网页未打开所选类型的附件入口。');
   target.files=transfer.files;target.dispatchEvent(new Event('change',{bubbles:true}));
   const deadline=Date.now()+6000;
   while(Date.now()<deadline){
     if(options.cancelled?.())throw Error('附件预览已关闭');
     if(main.isConnected&&[...nativeDraftEvidence(main,file)].some(el=>!before.has(el)))return documentFile?'GIF 原文件已加入 WhatsApp 文档草稿':'视频已加入 WhatsApp 附件草稿';
     await new Promise(r=>setTimeout(r,150));
   }
   throw Error('未检测到 WhatsApp 的附件预览。请核对当前草稿后再试。');
 }
 // Messenger / Facebook 私信 / Instagram 私信：把文件交给网页自己的附件入口，像手动选了文件一样出现在输入框上方的附件预览里。
 // 依次试：输入框附近的文件选择框 → 粘贴进输入框 → 拖放到聊天区；每一步都确认附件预览真的出现了才算成功。
 const blobMedia=()=>new Set(document.querySelectorAll('img[src^="blob:"],video[src^="blob:"],video source[src^="blob:"],[style*="blob:"]'));
 const ownUi=n=>!!n.closest?.('#ct-ui,[data-tr-owned],.bt-file-chip');
 async function previewAppeared(before,cancelled,ms=3500){
   for(let t=0;t<ms;t+=150){
     if(cancelled?.())throw Error('附件预览已关闭');
     await new Promise(r=>setTimeout(r,150));
     for(const n of blobMedia())if(!before.has(n)&&!ownUi(n)&&n.getClientRects().length)return true;
   }
   return false;
 }
 function nearbyFileInputs(editor,file){
   const kind=file.type.split('/')[0]+'/*',ok=n=>{const acc=(n.accept||'').split(',').map(a=>a.trim().toLowerCase()).filter(Boolean);return !acc.length||acc.includes(file.type)||acc.includes(kind)||acc.includes('*/*');};
   // 从输入框往外找，最近一层里能收这种文件的选择框
   for(let root=editor.parentElement,d=0;root&&d<12;root=root.parentElement,d++){
     const list=[...root.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>!ownUi(n)&&ok(n));
     if(list.length)return list;
   }
   return [];
 }
 async function attach(file,{editor,current,resolveEditor,cancelled}){
   if(resolveEditor)editor=resolveEditor();
   if(!editor||!current())throw Error('请在原聊天输入框就绪后重新打开媒体栏。');
   const supported=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com'].includes(location.hostname);
   clearAttachment?.();
   if(supported){
     const transfer=()=>{const t=new DataTransfer();t.items.add(file);return t;};
     // 1. 文件选择框
     for(const input of nearbyFileInputs(editor,file).slice(0,3)){
       const before=blobMedia();
       try{input.files=transfer().files;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}catch{continue;}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
       // 网页读完文件会把选择框清空：预览没认出来也算交上去了，别再粘贴一份造成重复
       if(!input.files?.length)return '已交给网页，请核对附件预览后发送';
     }
     // 2. 粘贴进输入框
     {
       const before=blobMedia();
       try{editor.focus();const data=transfer();editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));}catch{}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
     }
     // 3. 拖放到聊天区
     {
       const before=blobMedia(),target=editor.closest('[role="main"],main,form')||editor;
       try{const data=transfer();for(const type of ['dragenter','dragover','drop'])target.dispatchEvent(new DragEvent(type,{dataTransfer:data,bubbles:true,cancelable:true}));}catch{}
       if(await previewAppeared(before,cancelled,4500))return '已加入聊天附件，请核对预览后发送';
     }
   }
   // 都不行：留一个附件草稿，手动拖进去或保存后再添加
   const chip=node('aside',null,document.getElementById('ct-ui')||document.body);chip.className='bt-file-chip';chip.dataset.trOwned='1';
   const link=node('a','附件草稿 · '+file.name,chip),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.draggable=true;
   link.onclick=e=>{if(!current())e.preventDefault();};
   link.title='拖到附件区，或点此保存';
   link.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
   const timer=setInterval(()=>{if(!current())clearAttachment?.();},600);
   clearAttachment=()=>{clearInterval(timer);URL.revokeObjectURL(url);chip.remove();clearAttachment=null;};
   button(chip,'移除',()=>clearAttachment?.());return '网页没有接收附件：可把“附件草稿”拖进聊天，或点它保存后从聊天添加';
 }
 globalThis.openBeyondMediaDraft=function(options){
   if(dismiss){dismiss();return;}
   if(location.hostname==='web.whatsapp.com'){
     const resolveEditor=bindWhatsAppDraft();
     options={...options,resolveEditor,current:()=>!!resolveEditor()&&options.guardReady()};
   }
   const {ui,onClose}=options,root=node('section',null,ui);root.id='bt-media-drawer';root.dataset.trOwned='1';root.ariaLabel='18禁媒体';
   const header=node('header',null,root);node('strong','18禁',header);const close=button(header,'关闭',()=>dismiss?.());close.ariaLabel='关闭媒体栏';
   const form=node('form',null,root),input=node('input',null,form);input.type='search';input.placeholder='搜索视频或 GIF';input.ariaLabel='搜索媒体';const search=button(form,'搜索',()=>list());form.onsubmit=e=>{e.preventDefault();void list();};
   const sources=node('div',null,root);sources.className='bt-media-sources';
   const pick=node('select',null,root);pick.ariaLabel='媒体库账号';pick.hidden=true;
   const info=node('p','正在连接媒体库…',root);info.setAttribute('role','status');
   const grid=node('div',null,root);grid.className='bt-media-grid';
   const preview=node('div',null,root);preview.className='bt-media-preview';preview.hidden=true;
   const more=button(root,'加载更多',()=>list(true));more.hidden=true;
   let account=0,src='rg',offset=0,revision=0,view=0,closed=false,loading=false,connected=false,formatBusy=false;
   const urls=[],buttons=new Map();let playerUrl=null;
   let port=null,seq=0,useMessages=false,relay=null,relayName='',cancelRelayLoad=null;
   const waiting=new Map();
   function disconnect(){
     const old=port;port=null;
     for(const task of waiting.values())task.reject(Error('媒体连接已断开，请点重新连接。'));
     waiting.clear();
     if(old){try{old.disconnect();}catch{}}
     cancelRelayLoad?.();cancelRelayLoad=null;
     relay?.remove();relay=null;relayName='';
   }
   function openPort(){
     if(port)return port;
     const channel=chrome.runtime.connect({name:relayName||'beyond-media-drawer'});
     port=channel;
     channel.onMessage.addListener(msg=>{
       const task=waiting.get(msg.seq);
       if(task){waiting.delete(msg.seq);task.resolve(msg.result);}
     });
     channel.onDisconnect.addListener(()=>{
       void chrome.runtime.lastError;
       if(port===channel){connected=false;disconnect();}
     });
     return channel;
   }
   async function call(action,values={}){
     const request={channel:'bt-drawer-v2',action,account,...values};
     const channel=useMessages?null:openPort(),id=++seq;
     const result=await new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>{waiting.delete(id);reject(Error('本机媒体服务响应超时，请重试。'));},action==='connect'?20000:action==='file'?120000:35000);
       waiting.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
       try {if(channel)channel.postMessage({seq:id,request});else chrome.runtime.sendMessage(request).then(r=>{const task=waiting.get(id);waiting.delete(id);task?.resolve(r);},e=>{const task=waiting.get(id);waiting.delete(id);task?.reject(e);});}
       catch(e){waiting.delete(id);clearTimeout(timer);reject(e);}
     });
     if(result?.ok===false)throw Object.assign(Error(result.error||'媒体服务未完成请求'),{serviceReply:true});
     if(result?.ok!==true)throw Error('媒体扩展后台未应答');
     return result.value;
   }
   function resetPreview(){view++;formatBusy=false;preview.querySelector('video')?.pause();preview.replaceChildren();preview.hidden=true;if(playerUrl){URL.revokeObjectURL(playerUrl);playerUrl=null;}grid.hidden=false;}
   function releaseGrid(){for(const u of urls.splice(0))URL.revokeObjectURL(u);grid.replaceChildren();}
   function cleanup(){if(closed)return;closed=true;revision++;disconnect();resetPreview();releaseGrid();document.removeEventListener('keydown',escape,true);root.remove();dismiss=null;onClose();}
   function escape(e){if(e.key==='Escape'&&root.contains(document.activeElement)){e.preventDefault();e.stopPropagation();if(!preview.hidden)back();else cleanup();}}
   dismiss=cleanup;document.addEventListener('keydown',escape,true);
   function back(){resetPreview();info.textContent=grid.children.length?'选择素材预览':'';more.hidden=!more.dataset.next;}
   async function select(item){
     resetPreview();const token=view;grid.hidden=true;more.hidden=true;preview.hidden=false;info.textContent='正在加载预览…';
     button(preview,'‹ 返回结果',back);
     try{const data=await call('preview',{url:item.full});if(closed||view!==token)return;
       const blob=decode(data);playerUrl=URL.createObjectURL(blob);const video=blob.type.startsWith('video/');const media=node(video?'video':'img',null,preview);
       media.src=playerUrl;if(video){media.controls=true;media.playsInline=true;}else media.alt=item.title;
       info.textContent=item.title||'';
       const actions=node('div',null,preview);actions.className='bt-media-actions';
       // 只有能把 .gif 原样发成动图的网站才给 GIF：Messenger / Facebook 私信。
       // WhatsApp 网页版会把 .gif 变成文件或静态图，Instagram 私信也不保证动图，这些只发视频。
       const gifOk=['www.messenger.com','www.facebook.com'].includes(location.hostname);
       for(const [format,label] of (gifOk?[['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']]:[['video','作为视频加入草稿']]))button(actions,label,async()=>{
         if(formatBusy||closed||view!==token)return;
         if(!options.current()){info.textContent='请先打开并确认原聊天输入框，再重新选择附件。';return;}
         formatBusy=true;for(const b of actions.children)b.disabled=true;
         try{info.textContent=format==='gif'?'正在准备 GIF 原文件…':'正在准备视频…';const data=await call('file',{id:item.id,format});if(closed||view!==token)return;
           const ext={'image/gif':'gif','video/mp4':'mp4','video/webm':'webm'}[data.contentType];
           if(!ext||(ext==='gif')!==(format==='gif'))throw Error('返回的文件格式与选择不一致');
           const file=new File([decode(data)],'clip.'+ext,{type:data.contentType});
           const message=location.hostname==='web.whatsapp.com'?await attachWhatsApp(file,{...options,cancelled:()=>closed||view!==token,current:()=>!closed&&view===token&&options.current()}):await attach(file,{...options,cancelled:()=>closed||view!==token});
           if(!closed&&view===token){cleanup();options.notify(message);}}
         catch(e){if(!closed&&view===token)info.textContent=e.message;}
         finally{formatBusy=false;for(const b of actions.children)b.disabled=false;}
       });
     }catch(e){if(!closed&&view===token)info.textContent=e.message;}
   }
   async function list(next=false){
     if(!connected){if(!loading)await connect();return;}
     if(next&&loading)return;const token=++revision;resetPreview();
     if(!next){offset=0;releaseGrid();grid.scrollTop=0;}more.hidden=true;delete more.dataset.next;loading=true;info.textContent='正在搜索…';
     try{const data=await call('list',{src,q:input.value.trim(),offset});if(closed||revision!==token)return;
       const thumbs=[];
       for(const item of data.items){const tile=button(grid,'',()=>select(item));tile.className='bt-media-tile';tile.ariaLabel=item.title||'预览素材';
         const frame=node('div','▷',tile);frame.className='bt-media-thumb';if(item.title){tile.title=item.title;node('span',item.title,tile);}
         if(item.thumb)thumbs.push([frame,item.thumb]);}
       offset+=12;more.hidden=!data.more;if(data.more)more.dataset.next='1';
       info.textContent=data.warning==='translation-unavailable'?'中文关键词翻译暂不可用，可用英文重试。':data.warning==='giphy-key-missing'?'请先在 Signal 的 GIPHY 设置中填写密钥。':grid.children.length?'选择素材预览':'没有匹配的素材';
       async function thumbnails(){while(thumbs.length&&!closed&&revision===token){const [frame,url]=thumbs.shift();try{
         const data=await call('preview',{url,small:true});if(closed||revision!==token)break;
         const blob=decode(data);if(!blob.type.startsWith('image/'))continue;const src=URL.createObjectURL(blob);urls.push(src);const img=node('img',null);img.alt='';img.src=src;frame.replaceChildren(img);
       }catch{}}}
       for(let i=0;i<3;i++)void thumbnails();
     }catch(e){if(!closed&&revision===token){info.textContent=e.message;button(info,'重试',()=>list());}}
     finally{if(revision===token)loading=false;}
   }
   async function connectService(){
     // Existing browser profiles can run an older cached worker after an unpacked extension update.
     // An acknowledged reply proves the worker implements discovery. Only replay this read.
     useMessages=true;
     try{return await call('connect');}
     catch(first){
       if(closed||first.serviceReply)throw first;
       disconnect();useMessages=false;
       const token=crypto.randomUUID();
       relayName='bt-drawer-relay:'+token;
       relay=document.createElement('iframe');
       relay.hidden=true;relay.setAttribute('aria-hidden','true');relay.tabIndex=-1;
       relay.src=chrome.runtime.getURL('drawer-relay.html')+'#'+token;
       try{
         await new Promise((resolve,reject)=>{
           const finish=error=>{clearTimeout(timer);cancelRelayLoad=null;error?reject(error):resolve();};
           const timer=setTimeout(()=>finish(Error('媒体组件加载超时')),3000);
           cancelRelayLoad=()=>finish(Error('媒体栏已关闭'));
           relay.onload=()=>finish();relay.onerror=()=>finish(Error('浏览器未能加载媒体组件'));
           root.append(relay);
         });
         if(closed)throw Error('媒体栏已关闭');
         return await call('connect');
       }catch(error){disconnect();throw error;}
     }
   }
   async function connect(){if(closed||loading)return;disconnect();connected=false;useMessages=false;loading=true;info.textContent='正在连接媒体库…';
     try{const result=await connectService();const {accounts}=result;if(closed)return;connected=true;pick.replaceChildren();
       for(const [i,name] of accounts.entries()){const opt=node('option',name,pick);opt.value=String(i);}
       pick.hidden=accounts.length<2;await list();}
     catch(e){if(!closed){info.textContent=e.message;button(info,'重新连接',connect);}}
     finally{loading=false;}}
   for(const [id,label] of [['rg','RedGIFs'],['ph','Pornhub'],['gp','GIPHY'],['recent','常用']]){
     const b=button(sources,label,()=>{src=id;for(const [k,tab] of buttons)tab.setAttribute('aria-pressed',String(k===src));input.disabled=src==='recent';search.disabled=input.disabled;void list();});
     b.setAttribute('aria-pressed',String(id===src));buttons.set(id,b);}
   pick.onchange=()=>{account=Number(pick.value);void list();};
   input.focus();void connect();
 };
})();
