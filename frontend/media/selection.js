   async function select(item){
     resetPreview();const token=view;grid.hidden=true;more.hidden=true;preview.hidden=false;info.textContent='正在加载预览…';
     button(preview,'‹ 返回结果',back);
     try{const data=await call('preview',{url:item.full});if(closed||view!==token)return;
       const blob=decode(data);playerUrl=URL.createObjectURL(blob);const video=blob.type.startsWith('video/');const media=node(video?'video':'img',null,preview);
       media.src=playerUrl;if(video){media.playsInline=true;media.muted=true;media.loop=false;media.addEventListener('click',()=>{media.paused?media.play().catch(()=>{}):media.pause();});}else media.alt=item.title;
       const trim=video?mediaTrimmer(media,{gif:15,video:60}):null;if(trim){preview.append(trim.node);media.play?.().catch?.(()=>{});}
       info.textContent=item.title||'';
       const actions=node('div',null,preview);actions.className='bt-media-actions';
       // 只有上传 .gif 后对方看到的还是动图的网站才给 GIF：Messenger / Facebook 私信、Google Voice 彩信。
       // WhatsApp 网页版会把 .gif 变成静态图，Instagram 私信、Snapchat 网页版也不保证动图，TextNow 未实测，这些只发视频。
       const gifOk=['www.messenger.com','www.facebook.com','voice.google.com'].includes(location.hostname);
       for(const [format,label] of (gifOk?[['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']]:[['video','作为视频加入草稿']]))button(actions,label,async()=>{
         if(formatBusy||closed||view!==token)return;
         if(!options.current()){info.textContent='请先打开并确认原聊天输入框，再重新选择附件。';return;}
         formatBusy=true;for(const b of actions.children)b.disabled=true;
         try{info.textContent=format==='gif'?'正在准备 GIF 原文件…':'正在准备视频…';const clip=trim?trim.clip(format):null;const data=await call('file',{id:item.id,format,...(clip?{clip}:{})});if(closed||view!==token)return;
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
