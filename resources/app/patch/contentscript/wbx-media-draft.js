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
   const digits=raw.replace(/[ ()\u00a0.-]/g,'');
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
 function decode(data){if(!data?.base64||data.base64.length>34952536)throw Error('文件无效或超过 25 MB');return new Blob([Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))],{type:data.contentType});}
 function attach(file,{editor,current,resolveEditor}){
   if(resolveEditor)editor=resolveEditor();
   if(!editor||!current())throw Error('请在原聊天输入框就绪后重新打开媒体栏。');
   const form=editor.closest('form,footer,[data-testid*="composer"]');
   const supported=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com'].includes(location.hostname);
   const choices=form&&supported?[...form.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>n.accept.split(',').some(a=>[file.type,file.type.split('/')[0]+'/*'].includes(a.trim().toLowerCase()))):[];
   clearAttachment?.();
   const gifDraft=location.hostname==='web.whatsapp.com'&&file.type==='image/gif';
   if(!gifDraft&&choices.length===1){const transfer=new DataTransfer();transfer.items.add(file);choices[0].files=transfer.files;choices[0].dispatchEvent(new Event('change',{bubbles:true}));return;}
   const chip=node('aside',null,document.getElementById('ct-ui')||document.body);chip.className='bt-file-chip';chip.dataset.trOwned='1';
   const link=node('a','附件草稿 · '+file.name,chip),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.draggable=true;
   if(gifDraft){
     const preview=node('img',null,chip);preview.src=url;preview.alt='动图草稿预览';chip.prepend(preview);
     link.textContent='保存 GIF 原文件';
     node('small','可在聊天的文件附件中选择原文件',chip);
     chip.classList.add('bt-gif-draft');
   }
   link.onclick=e=>{if(!current())e.preventDefault();};
   link.title='拖到附件区，或点此保存';
   link.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
   const timer=setInterval(()=>{if(!current())clearAttachment?.();},600);
   clearAttachment=()=>{clearInterval(timer);URL.revokeObjectURL(url);chip.remove();clearAttachment=null;};
   button(chip,'移除',()=>clearAttachment?.());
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
       info.textContent=item.title;
       const actions=node('div',null,preview);actions.className='bt-media-actions';
       for(const [format,label] of [['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']])button(actions,label,async()=>{
         if(formatBusy||closed||view!==token)return;
         if(!options.current()){info.textContent='请先打开并确认原聊天输入框，再重新选择附件。';return;}
         formatBusy=true;for(const b of actions.children)b.disabled=true;
         try{const data=await call('file',{id:item.id,format});if(closed||view!==token)return;
           const ext={'image/gif':'gif','video/mp4':'mp4','video/webm':'webm'}[data.contentType];
           if(!ext||(ext==='gif')!==(format==='gif'))throw Error('返回的文件格式与选择不一致');
           attach(new File([decode(data)],'clip.'+ext,{type:data.contentType}),options);cleanup();options.notify(format==='gif'&&location.hostname==='web.whatsapp.com'?'动图已在指挥舱草稿中打开':'附件已加入草稿');}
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
         const frame=node('span','▷',tile);frame.className='bt-media-thumb';if(item.title){tile.title=item.title;node('span',item.title,tile);}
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
