   async function list(next=false){
     if(!connected){if(!loading)await connect();return;}
     if(account<0)return;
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
