  async function edit() {
    let draft=structuredClone(saved);
    const videos=new Set();
    const session={alive:true,version:0};
    const fields=el('div',{class:'appearance-fields'}), feedback=el('p',{class:'feedback',role:'status'});
    const save=btn('保存',()=>{
      save.disabled=true;
      fields.inert=true;
      const ticket=++session.version;
      try{
        persist(draft);saved=draft;
        ++wallSelection;
        closeModal('save');
      }catch{feedback.textContent='个性化未保存，本机存储空间不足或不可用。';}
      finally{fields.inert=false;if(session.alive&&session.version===ticket)save.disabled=false;}
    },'primary');
    function draw(){
      const group=(title,...children)=>el('div',{class:'set-sec'},el('h4',{text:title}),...children);
      const label=(text,input)=>el('label',{class:'setrow'},el('b',{text}),input);
      const slider=(text,k,min,max)=>label(text,el('input',{type:'range',min,max,value:draft[k],oninput:e=>{
        draft[k]=Number(e.target.value);apply(draft);
      }}));
      function choose(text,k) {
        const input=el('input',{type:'file',hidden:true,accept:k==='wall'?'image/jpeg,image/png,image/webp,video/mp4,video/webm':'image/jpeg,image/png,image/webp',onchange:async()=>{
          const file=input.files[0];if(!file)return;
          const ticket=++session.version;save.disabled=true;
          try{const result=k==='wall'?await readWall(file):await readImage(file,false);
            if(!session.alive||ticket!==session.version){
              if(result.video)await WallVideo.release(new Set([result.video]));
              return;
            }
            if(result.video)videos.add(result.video);
            draft[k]=result.src;if(k==='wall'){draft.sample=result.sample;draft.accent='';draft.wallVideo=result.video||'';draft.playVideo=!!result.video;}
            apply(draft);draw();feedback.textContent=result.note||(result.video?'动态壁纸保存后，切换窗口时继续播放。最小化、用电池或开启流畅与兼容显示任一模式时暂停。':'已预览，保存后下次打开仍会使用。');
          }catch(e){if(session.alive&&ticket===session.version)feedback.textContent=e.message||'无法读取这张图片。';}
          finally{if(session.alive&&ticket===session.version)save.disabled=false;}
        }});
        return el('div',{class:'appearance-actions'},input,btn(text,()=>input.click()),
          draft[k]?btn('移除',()=>{++session.version;save.disabled=false;draft[k]='';if(k==='wall'){draft.sample='';draft.wallVideo='';draft.playVideo=false;}apply(draft);draw();}):null);
      }

      const accent=el('input',{type:'color',value:draft.accent||draft.sample||'#0a64ff',oninput:e=>{draft.accent=e.target.value;apply(draft);}});
      const pack=el('input',{type:'file',hidden:true,accept:'.json,application/json',onchange:async()=>{
        const file=pack.files[0]; if(!file)return;
        const ticket=++session.version;save.disabled=true;
        try{
          if(file.size>8*1024*1024)throw Error('主题包超过 8 MB。');
          const doc=JSON.parse(await file.text());
          if(doc?.format!=='beyond.theme'||doc.version!==1||!doc.appearance||typeof doc.appearance!=='object'||Array.isArray(doc.appearance))throw Error('无法识别此主题包版本。');
          const next=normalize(doc.appearance);
          for(const k of ['wall','logo']){
            if(!doc.appearance[k])continue;
            if(!next[k])throw Error('主题包中的图片无效。');
            const [meta,data]=next[k].split(',');
            const bytes=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
            const fileImage=new File([bytes],'theme-image',{type:meta.slice(5,-7)});
            const decoded=await readImage(fileImage,k==='wall');
            next[k]=decoded.src;if(k==='wall')next.sample=decoded.sample;
          }
          if(!session.alive||ticket!==session.version)return;
          draft=next;apply(draft);draw();feedback.textContent='已预览导入的主题包，保存后生效。';
        }catch(e){if(session.alive&&ticket===session.version)feedback.textContent='导入失败：'+e.message;}
        finally{if(session.alive&&ticket===session.version)save.disabled=false;}
      }});
      function exportTheme(){
        const blob=new Blob([JSON.stringify({format:'beyond.theme',version:1,appearance:normalize(draft)})],{type:'application/json'});
        const url=URL.createObjectURL(blob),link=el('a',{href:url,download:'指挥舱主题.json'});
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }
      fields.replaceChildren(
        group('壁纸主题',el('div',{class:'preview'},el('span',{},el('i'),document.getElementById('commanderName').textContent)),
          btn('雪山湖面',async()=>{
            const ticket=++session.version;save.disabled=true;
            try{
              const img=new Image();img.src='alpine.jpg';await img.decode();
              if(!session.alive||session.version!==ticket)return;
              const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
              c.getContext('2d').drawImage(img,0,0);
              Object.assign(draft,{wallVideo:'',playVideo:false,wall:c.toDataURL('image/webp',.94),sample:'#455dbb',accent:'',position:50,surface:44});
              apply(draft);draw();feedback.textContent='已预览雪山湖面，保存后生效。';
            }catch{feedback.textContent='无法加载雪山壁纸。';}
            finally{if(session.alive&&session.version===ticket)save.disabled=false;}
          }),
          choose('选择壁纸（图片或视频）','wall'),el('div',{class:'appearance-actions'},label('强调色',accent),btn('随壁纸取色',()=>{draft.accent='';apply(draft);draw();})),
          ...(draft.wallVideo?[label('播放动态壁纸',el('input',{type:'checkbox',checked:draft.playVideo,onchange:e=>{
            draft.playVideo=e.target.checked;apply(draft);
            feedback.textContent=draft.playVideo?'已启用动态壁纸，节能时自动暂停。':'已使用视频封面，保存后仍可随时恢复播放。';
          }}))]:[]),
          slider('画面重心','position',0,100),slider('面板不透明度','surface',32,88),
          label('全局壁纸',el('input',{type:'checkbox',checked:!!draft.sharedWall,onchange:e=>{
            draft.sharedWall=e.target.checked;apply(draft);draw();
          }})),
          el('p',{class:'muted',text:'内嵌浏览器和 Signal 桌面端共用一张壁纸。窗口越透明，文字和图片也越淡。释放后恢复原样。'}),
          ...(draft.sharedWall?[slider('窗口不透明度','windowOpacity',65,95)]:[])),
        group('品牌图标',choose('选择指挥舱 Logo','logo'),shortcutIconRow()),
        WorkScenes.editor(draft.scenes,()=>{apply(draft);draw();},feedback),
        group('主题包',el('div',{class:'appearance-actions'},pack,btn('导入预览',()=>pack.click()),btn('导出主题包',exportTheme))));
    }
    draw();
    const result=await openModal('个性化',fields,[feedback,btn('恢复默认',()=>{++session.version;fields.inert=save.disabled=false;draft=normalize({});apply(draft);draw();feedback.textContent='已预览默认外观。';}),btn('取消',()=>closeModal(null)),save],true);
    session.alive=false;
    apply(saved);
    await WallVideo.release(videos,result==='save');
  }
