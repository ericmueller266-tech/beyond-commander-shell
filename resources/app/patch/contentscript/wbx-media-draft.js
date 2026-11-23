(()=>{
 'use strict';
 let dismiss,clearAttachment;
 globalThis.closeBeyondMediaDraft=()=>dismiss?.();
 function node(tag,text,parent){const el=document.createElement(tag);if(text!==null)el.textContent=text;parent?.append(el);return el;}
 function button(parent,label,fn){const b=node('button',label,parent);b.type='button';b.onclick=fn;return b;}
 function decode(data){if(!data?.base64||data.base64.length>34952536)throw Error('文件无效或超过 25 MB');return new Blob([Uint8Array.from(atob(data.base64),c=>c.charCodeAt(0))],{type:data.contentType});}
 function attach(file,{editor,current}){
   if(!editor||!current())throw Error('请在原聊天输入框就绪后重新打开媒体栏。');
   const form=editor.closest('form,footer,[data-testid*="composer"]');
   const supported=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com'].includes(location.hostname);
   const choices=form&&supported?[...form.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>n.accept.split(',').some(a=>[file.type,file.type.split('/')[0]+'/*'].includes(a.trim().toLowerCase()))):[];
   clearAttachment?.();
   if(choices.length===1){const transfer=new DataTransfer();transfer.items.add(file);choices[0].files=transfer.files;choices[0].dispatchEvent(new Event('change',{bubbles:true}));return;}
   const chip=node('aside',null,document.getElementById('ct-ui')||document.body);chip.className='bt-file-chip';chip.dataset.trOwned='1';
   const link=node('a','附件草稿 · '+file.name,chip),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.draggable=true;
   link.title='拖到附件区，或点此保存';
   link.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
   const timer=setInterval(()=>{if(!current())clearAttachment?.();},600);
   clearAttachment=()=>{clearInterval(timer);URL.revokeObjectURL(url);chip.remove();clearAttachment=null;};
   button(chip,'移除',()=>clearAttachment?.());
 }
 globalThis.openBeyondMediaDraft=function(options){
   if(dismiss){dismiss();return;}
   const {ui,onClose}=options,root=node('section',null,ui);root.id='bt-media-drawer';root.dataset.trOwned='1';root.ariaLabel='18禁媒体';
   const header=node('header',null,root);node('strong','18禁媒体',header);const close=button(header,'关闭',()=>dismiss?.());close.ariaLabel='关闭媒体栏';
   const form=node('form',null,root),input=node('input',null,form);input.type='search';input.placeholder='搜索视频或 GIF';input.ariaLabel='搜索媒体';const search=button(form,'搜索',()=>list());form.onsubmit=e=>{e.preventDefault();void list();};
   const sources=node('div',null,root);sources.className='bt-media-sources';
   const pick=node('select',null,root);pick.ariaLabel='媒体库账号';pick.hidden=true;
   const info=node('p','正在连接媒体库…',root);info.setAttribute('role','status');
   const grid=node('div',null,root);grid.className='bt-media-grid';
   const preview=node('div',null,root);preview.className='bt-media-preview';preview.hidden=true;
   const more=button(root,'加载更多',()=>list(true));more.hidden=true;
   let account=0,src='rg',offset=0,revision=0,view=0,closed=false,loading=false,connected=false,formatBusy=false;
   const urls=[],buttons=new Map();let playerUrl=null;
   const call=async(action,values={})=>{const r=await chrome.runtime.sendMessage({channel:'bt-drawer-v2',action,account,...values});if(!r?.ok)throw Error(r?.error||'扩展尚未更新，请重新打开浏览器工作区');return r.value;};
   function resetPreview(){view++;formatBusy=false;preview.querySelector('video')?.pause();preview.replaceChildren();preview.hidden=true;if(playerUrl){URL.revokeObjectURL(playerUrl);playerUrl=null;}grid.hidden=false;}
   function releaseGrid(){for(const u of urls.splice(0))URL.revokeObjectURL(u);grid.replaceChildren();}
   function cleanup(){if(closed)return;closed=true;revision++;resetPreview();releaseGrid();document.removeEventListener('keydown',escape,true);root.remove();dismiss=null;onClose();}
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
       if(!video)button(actions,'识别图片文字',async()=>{
         if(formatBusy||closed||view!==token)return;formatBusy=true;for(const b of actions.children)b.disabled=true;info.textContent='正在识别图片文字…';
         try{const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));const r=await call('ocr',{base64:btoa(binary),contentType:blob.type||'image/png'});if(closed||view!==token)return;if(!r?.text)throw Error('没有识别到文字');
           preview.querySelector('.bt-ocr-result')?.remove();const box=node('textarea',null,preview);box.className='bt-ocr-result';box.value=r.text;box.setAttribute('aria-label','识别出的图片文字');
           button(preview,'复制识别文字',()=>navigator.clipboard?.writeText(box.value));button(preview,'插入当前输入框',()=>{if(!options.current()){info.textContent='请先打开聊天输入框';return;}options.insertText?.(box.value);info.textContent='已插入输入框，发送前仍会执行中文保护。'});info.textContent='识别完成，可复制或插入输入框。';
         }catch(e){if(!closed&&view===token)info.textContent=e.message||'图片文字识别失败';}finally{formatBusy=false;for(const b of actions.children)b.disabled=false;}
       });
       for(const [format,label] of [['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']])button(actions,label,async()=>{
         if(formatBusy||closed||view!==token)return;
         if(!options.current()){info.textContent='请先打开并确认原聊天输入框，再重新选择附件。';return;}
         formatBusy=true;for(const b of actions.children)b.disabled=true;
         try{const data=await call('file',{id:item.id,format});if(closed||view!==token)return;
           const ext={'image/gif':'gif','video/mp4':'mp4','video/webm':'webm'}[data.contentType];
           if(!ext||(ext==='gif')!==(format==='gif'))throw Error('返回的文件格式与选择不一致');
           attach(new File([decode(data)],'clip.'+ext,{type:data.contentType}),options);cleanup();options.notify('附件已加入草稿');}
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
       for(const item of data.items){const tile=button(grid,'',()=>select(item));tile.title=item.title;tile.className='bt-media-tile';
         const frame=node('span','▷',tile);frame.className='bt-media-thumb';node('span',item.title,tile);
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
   async function connect(){if(closed)return;loading=true;info.textContent='正在连接媒体库…';
     try{const {accounts}=await call('connect');if(closed)return;connected=true;pick.replaceChildren();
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
