'use strict';
const CommanderAppearance = (() => {
  const key = 'cmd:appearance:v1';
  const defaults = {wall:'',logo:'',petImage:'',petSkin:'',breed:'cat',accent:'',sample:'',position:50,surface:52,blur:0,pet:false,name:'奶橘',size:84,left:false};
  const root = document.documentElement;
  const validImage = s => typeof s === 'string' && s.length <= 2300000 && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(s);
  const color = s => /^#[a-f0-9]{6}$/i.test(s || '') ? s : '';
  function normalize(value) {
    const p = {...defaults};
    for (const k of ['wall','logo','petImage']) if(validImage(value[k])) p[k] = value[k];
    for (const k of ['sample','accent']) p[k] = color(value[k]);
    // Ignore saved blur on every load/import. Retain zero as the surface migration marker.
    for (const [k,min,max] of [['position',0,100],['surface',32,88],['size',36,144]])
      if(Number.isFinite(value[k])) p[k] = Math.max(min,Math.min(max,value[k]));
    if(typeof value.name === 'string' && value.name.trim()) p.name=value.name.trim().slice(0,24);
    // Migrate old near-opaque defaults while preserving relative slider choices.
    if(!Number.isFinite(value.blur)&&Number.isFinite(value.surface))
      p.surface=Math.min(88,Math.max(32,52+value.surface-88));
    p.pet=value.pet===true; p.left=value.left===true;
    if(typeof value.petSkin==="string" && /^[a-f0-9-]{36}$/i.test(value.petSkin))p.petSkin=value.petSkin;
    if(Object.hasOwn(PetLibrary.breeds,value.breed))p.breed=value.breed;
    p.scenes=WorkScenes.clean(value.scenes);
    return p;
  }
  function load(){
    try { return normalize(JSON.parse(localStorage.getItem(key))||{}); } catch { return normalize({}); }
  }
  let saved=load(), updateTimer, revision=0, lastSettings='', lastSkin=null;
  let currentAsset=null, legacyImage='', legacyAsset=null;
  function imageFile(src,name){
    const [meta,data]=src.split(',');
    return new File([Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))],name,{type:meta.slice(5,-7)});
  }
  async function resolveAsset(p){
    if(p.petSkin){
      if(currentAsset?.id===p.petSkin)return currentAsset;
      const asset=await PetLibrary.get(p.petSkin);
      if(!asset)throw Error('找不到所选桌宠，请重新选择或导入。');
      currentAsset=asset;return asset;
    }
    if(p.petImage){
      if(legacyImage!==p.petImage){
        legacyImage=p.petImage;legacyAsset=PetLibrary.photo(imageFile(p.petImage,p.name));
      }
      return legacyAsset;
    }
    return PetLibrary.builtin(p.breed);
  }
  // The owner window draws the pet even when a native browser covers the WebView.
  function updatePet(p){
    const ticket=++revision;clearTimeout(updateTimer);
    if(!document.body || !window.bt?.configurePet)return;
    updateTimer=setTimeout(async()=>{
      try{
        const asset=p.pet?await resolveAsset(p):null;
        if(ticket!==revision)return;
        const id=asset?.id||'',quiet=root.hasAttribute('data-quiet-pet');
        const key=JSON.stringify([p.pet,p.name,p.size,p.left,id,quiet]);
        if(key===lastSettings)return;
        const ok=await window.bt.configurePet(p.pet,p.name,p.size,p.left,lastSkin===id?null:(asset?.png||''),quiet);
        if(ok){lastSettings=key;lastSkin=p.pet?id:null;}
        else if(ticket===revision&&p.pet)throw Error('桌宠窗口未能打开。');
      }catch(e){if(ticket===revision)status(e.message,'warn');}
    },65);
  }
  function switchTo(name){
    if(!saved.scenes.items.some(item=>item.name===name))return;
    const next={...saved,scenes:{...saved.scenes,active:name}};
    try{localStorage.setItem(key,JSON.stringify(next));saved=next;}catch{status('工作场景未保存。','warn');}
    apply(saved);
  }
  function luminance(rgb) {
    const linear=rgb.map(v=>{const s=v/255;return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4;});
    return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
  }
  function readable(hex,light) {
    let rgb = hex.slice(1).match(/../g).map(s=>parseInt(s,16));
    while(light ? luminance(rgb)>.175 : luminance(rgb)<.51)
      rgb=rgb.map(v=>light?Math.floor(v*.90):Math.ceil(v+(255-v)*.12));
    return 'rgb('+rgb.join(',')+')';
  }
  function imageVar(name,value) {
    if(value)root.style.setProperty(name,'url("'+value+'")');
    else root.style.removeProperty(name);
  }
  let wallState, wallTimer, frameVersion=0, lastSource='', lastCrop='', frame='', lastSignal='';
  function renderWall(p){
    wallState=p;
    clearTimeout(wallTimer);
    const ticket=++frameVersion;
    wallTimer=setTimeout(async()=>{
      const host=document.getElementById('host');
      if(!host||!innerWidth||!innerHeight)return;
      const w=innerWidth,h=innerHeight;
      const crop=[w,h,p.position,devicePixelRatio].join(',');
      try{
        if(!p.wall){
          frame=lastSource=lastCrop='';imageVar('--wall-frame','');
        }else if(p.wall!==lastSource||crop!==lastCrop){
          const source=p.wall,img=new Image();img.src=source;await img.decode();
          if(ticket!==frameVersion)return;
          // Rasterize once after a resize or slider change. No live per-panel blur.
          const scale=Math.min(devicePixelRatio,1920/Math.max(w,h));
          const c=document.createElement('canvas');
          c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
          const ctx=c.getContext('2d');
          const ratio=Math.max(c.width/img.width,c.height/img.height);
          const dw=img.width*ratio,dh=img.height*ratio;
          ctx.drawImage(img,(c.width-dw)/2,(c.height-dh)*p.position/100,dw,dh);
          frame=c.toDataURL('image/webp',.90);lastCrop=crop;lastSource=source;
          imageVar('--wall-frame',frame);lastSignal='';
        }
        const box=host.getBoundingClientRect();
        if(!box.width||!box.height)return;
        const geometry=[p.surface,w/box.width,h/box.height,box.left/box.width,box.top/box.height];
        const tag=frame?geometry.join(','):'clear';
        if(tag!==lastSignal && window.bt?.signalWallpaper){
          const ok=await window.bt.signalWallpaper(frame,...geometry);
          if(ok&&ticket===frameVersion)lastSignal=tag;
        }
      }catch(e){if(ticket===frameVersion)status('壁纸预览失败，试试其他图片。','warn');}
    },90);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    const host=document.getElementById('host');
    if(host)new ResizeObserver(()=>renderWall(wallState)).observe(host);
    window.addEventListener('resize',()=>renderWall(wallState));
  },{once:true});
  function apply(p) {
    WorkScenes.apply(p.scenes,switchTo);
    imageVar('--user-logo',p.logo);
    root.toggleAttribute('data-wallpaper',!!p.wall); root.toggleAttribute('data-custom-logo',!!p.logo);
    const c=p.accent || (p.wall && p.sample);
    root.toggleAttribute('data-custom-accent',!!c);
    if(c){root.style.setProperty('--user-light',readable(c,true));root.style.setProperty('--user-dark',readable(c,false));}
    root.style.setProperty('--user-position',p.position+'%');root.style.setProperty('--user-surface',p.surface+'%');
    renderWall(p);updatePet(p);
  }
  const palette=new FastAverageColor();
  async function readImage(file,wall) {
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>16*1024*1024)
      throw Error('请选择 16 MB 以内的 JPG、PNG 或 WebP 图片。');
    const bitmap=await createImageBitmap(file);
    try {
      const limit=wall?1920:256, scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d'); ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const src=canvas.toDataURL('image/webp',.82);
      if(!validImage(src)) throw Error('图片细节过多，请选尺寸小一些的图片。');
      return {src,sample:wall?palette.getColor(canvas,{algorithm:'dominant'}).hex:''};
    } finally {bitmap.close();}
  }
  async function shortcutTool(feedback) {
    try {
      if (await window.bt.openShortcutAppearance?.()) { feedback.textContent='已打开桌面快捷方式图标工具。'; return; }
    } catch {}
    feedback.textContent='可打开指挥舱安装目录下 Signal-web 文件夹里的「自定义桌面图标」。';
  }
  function wallpaperRow(){
    const picker=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp'});
    picker.onchange=async()=>{
      const file=picker.files[0];if(!file)return;
      try{const {src,sample}=await readImage(file,true);
        const next={...saved,wall:src,sample,accent:''};
        localStorage.setItem(key,JSON.stringify(next));saved=next;apply(saved);status('壁纸主题已应用。');
      }catch(e){status(e.message,'warn');}finally{picker.value='';}
    };
    return el('div',{class:'setrow'},el('b',{text:'壁纸主题'}),el('span',{},picker,btn('导入壁纸',()=>picker.click())));
  }
  async function edit() {
    let draft=structuredClone(saved), alive=true, version=0;
    let library=[], staged=new Map(), removed=new Set(), selectedAsset=null;
    try{library=await PetLibrary.list();if(draft.pet||draft.petSkin||draft.petImage)selectedAsset=await resolveAsset(draft);}catch(e){status(e.message,'warn');}
    const fields=el('div',{class:'appearance-fields'}), feedback=el('p',{class:'feedback',role:'status'});
    const save=btn('保存',async()=>{
      save.disabled=true;
      fields.inert=true;
      const ticket=++version;
      try{
        if(selectedAsset&&draft.petSkin&&draft.name.trim()&&selectedAsset.name!==draft.name.trim()){
          selectedAsset={...selectedAsset,name:draft.name.trim()};currentAsset=selectedAsset;
          staged.set(selectedAsset.id,selectedAsset);
        }
        if(staged.size)await PetLibrary.commit(staged.values(),[]);
        if(!alive||ticket!==version)return;
        draft.name=draft.name.trim()||defaults.name;
        localStorage.setItem(key,JSON.stringify(draft));saved=draft;
        closeModal('save');
        if(removed.size){
          try{await PetLibrary.commit([],removed);}
          catch{status('外观已保存，但旧桌宠移除失败。可再次打开个性化重试。','warn');}
        }
      }catch{feedback.textContent='个性化未保存，本机存储空间不足或不可用。';}
      finally{fields.inert=false;if(alive&&version===ticket)save.disabled=false;}
    },'primary');
    function draw(){
      const group=(title,...children)=>el('div',{class:'set-sec'},el('h4',{text:title}),...children);
      const label=(text,input)=>el('label',{class:'setrow'},el('b',{text}),input);
      const slider=(text,k,min,max)=>label(text,el('input',{type:'range',min,max,value:draft[k],oninput:e=>{
        draft[k]=Number(e.target.value);apply(draft);
      }}));
      function choose(text,k) {
        const input=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp',onchange:async()=>{
          const file=input.files[0];if(!file)return;
          const ticket=++version;save.disabled=true;
          try{const result=await readImage(file,k==='wall'); if(!alive||ticket!==version)return;
            draft[k]=result.src;if(k==='wall'){draft.sample=result.sample;draft.accent='';}
            apply(draft);draw();feedback.textContent='已预览，保存后下次打开仍会使用。';
          }catch(e){if(alive&&ticket===version)feedback.textContent=e.message||'无法读取这张图片。';}
          finally{if(alive&&ticket===version)save.disabled=false;}
        }});
        return el('div',{class:'appearance-actions'},input,btn(text,()=>input.click()),
          draft[k]?btn('移除',()=>{++version;save.disabled=false;draft[k]='';if(k==='wall')draft.sample='';apply(draft);draw();}):null);
      }
      function adopt(asset){
        selectedAsset=currentAsset=asset;
        if(asset?.breed)draft.breed=asset.breed;
        draft.petSkin=asset?.breed?'':(asset?.id||'');draft.petImage='';
        draft.name=asset?asset.name.slice(0,24):defaults.name;
        apply(draft);draw();
      }
      function importPet(title,kind,accept){
        const input=el('input',{type:'file',hidden:true,accept,'aria-label':title,onchange:async()=>{
          const file=input.files[0];if(!file)return;
          const ticket=++version;save.disabled=true;feedback.textContent='正在准备桌宠预览…';
          try{
            const asset=kind==='cartoon'?await PetLibrary.photo(file,draft.breed):await PetLibrary[kind](file);
            if(!alive||ticket!==version)return;
            staged.set(asset.id,asset);adopt(asset);feedback.textContent='桌宠已生成预览，保存后加入我的桌宠。';
          }catch(e){if(alive&&ticket===version)feedback.textContent='桌宠导入失败：'+e.message;}
          finally{if(alive&&ticket===version)save.disabled=false;input.value='';}
        }});
        return el('span',{},input,btn(title,()=>input.click()));
      }
      const selector=el('select',{'aria-label':'我的桌宠',onchange:async e=>{
        const id=e.target.value,ticket=++version;save.disabled=true;
        try{const asset=staged.get(id)||(id?await PetLibrary.get(id):await PetLibrary.builtin(draft.breed));
          if(alive&&ticket===version)adopt(asset);
        }catch(err){if(alive&&ticket===version)feedback.textContent=err.message;}
        finally{if(alive&&ticket===version)save.disabled=false;}
      }},el('option',{value:'',text:draft.petImage?'原有桌宠':'Q 版 · '+PetLibrary.breeds[draft.breed]}),...[...library,...staged.values()].filter(a=>!removed.has(a.id)).map(a=>el('option',{value:a.id,text:a.name})));
      selector.value=draft.petSkin||'';
      async function useBreed(breed){
        const ticket=++version;save.disabled=true;
        try{const asset=await PetLibrary.builtin(breed);if(alive&&version===ticket)adopt(asset);}
        catch(e){feedback.textContent=e.message;}
        finally{if(alive&&version===ticket)save.disabled=false;}
      }
      const choices=el('div',{class:'pet-choices'},...Object.entries(PetLibrary.breeds).map(([id,name])=>{
        const button=btn('',()=>useBreed(id));
        const art=el('span',{class:'pet-icon'});art.style.backgroundImage='url("pet-'+id+'.webp")';
        button.append(art,name);button.setAttribute('aria-pressed',String(!draft.petSkin&&!draft.petImage&&id===draft.breed));
        return button;
      }));
      const secret=el('input',{type:'password',autocomplete:'off',placeholder:'OpenAI API 密钥','aria-label':'图像 API 密钥'});
      const reference=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp','aria-label':'AI 参考照片'});
      const chooseReference=btn('选参考照片',()=>reference.click());
      reference.onchange=()=>{chooseReference.textContent=reference.files[0]?.name.slice(0,20)||'选参考照片';};
      const generate=btn('上传并生成',async()=>{
        const file=reference.files[0];
        if(!file||!secret.value.trim()){feedback.textContent='请先选择参考照片并填写密钥。';return;}
        const ticket=++version;save.disabled=generate.disabled=true;
        feedback.textContent='正在生成 Q 版形象，可能需要几分钟。生成成功后会存入我的桌宠。';
        try{
          const pending=PetLibrary.portrait(file,secret.value);secret.value='';
          const asset=await pending;
          try{await PetLibrary.commit([asset],[]);}
          catch{
            if(alive){
              staged.set(asset.id,asset);adopt(asset);
              feedback.textContent='形象已生成，桌宠库写入失败。可重试保存或导出主题包，无需重新付费生成。';
            }else status('形象已生成，但桌宠库存储失败。','warn');
            return;
          }
          if(!alive||ticket!==version){status('新形象已存入我的桌宠。');return;}
          library.push({id:asset.id,name:asset.name});adopt(asset);feedback.textContent='已生成，保存即可使用。';
        }catch(e){if(alive)feedback.textContent=e.message;else status(e.message,'warn');}
        finally{generate.disabled=false;if(alive&&ticket===version)save.disabled=false;}
      },'primary');
      const ai=el('details',{class:'pet-ai'},el('summary',{text:'用 AI 按照片重绘 Q 版形象'}),
        el('p',{class:'muted',text:'点击上传后，照片将发送给 OpenAI，按你的 API 账号计费。密钥仅用于本次生成。'}),
        el('div',{class:'appearance-actions'},secret,reference,chooseReference,generate));
      const preview=el('div',{class:'pet-preview',role:'img','aria-label':'桌宠待机预览'});
      if(selectedAsset){preview.style.backgroundImage='url("'+selectedAsset.png+'")';preview.style.backgroundSize='768px auto';}
      else preview.hidden=true;
      const accent=el('input',{type:'color',value:draft.accent||draft.sample||'#0a64ff',oninput:e=>{draft.accent=e.target.value;apply(draft);}});
      const pack=el('input',{type:'file',hidden:true,accept:'.json,application/json',onchange:async()=>{
        const file=pack.files[0]; if(!file)return;
        const ticket=++version;save.disabled=true;
        try{
          if(file.size>8*1024*1024)throw Error('主题包超过 8 MB。');
          const doc=JSON.parse(await file.text());
          if(doc?.format!=='beyond.theme'||doc.version!==1||!doc.appearance||typeof doc.appearance!=='object'||Array.isArray(doc.appearance))throw Error('无法识别此主题包版本。');
          const next=normalize(doc.appearance);
          for(const k of ['wall','logo','petImage']){
            if(!doc.appearance[k])continue;
            if(!next[k])throw Error('主题包中的图片无效。');
            const [meta,data]=next[k].split(',');
            const bytes=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
            const fileImage=new File([bytes],'theme-image',{type:meta.slice(5,-7)});
            const decoded=await readImage(fileImage,k==='wall');
            next[k]=decoded.src;if(k==='wall')next.sample=decoded.sample;
          }
          if(!alive||ticket!==version)return;
          const embedded=doc.appearance.petAsset;
          let asset=null;
          if(embedded){
            if(typeof embedded.png!=='string'||embedded.png.length>5000000||!/^data:image\/png;base64,/.test(embedded.png))throw Error('桌宠图集无效。');
            const bmp=await createImageBitmap(imageFile(embedded.png,'pet.png'));
            try{if(bmp.width!==768||![936,1144].includes(bmp.height))throw Error('桌宠图集尺寸无效。');}
            finally{bmp.close();}
            asset={id:crypto.randomUUID(),name:String(embedded.name||next.name).slice(0,48),png:embedded.png};
          }else if(next.petSkin)asset=await PetLibrary.get(next.petSkin);
          if(!alive||ticket!==version)return;
          if(asset&&embedded)staged.set(asset.id,asset);
          next.petSkin=asset?.id||'';selectedAsset=currentAsset=asset||await resolveAsset(next);
          if(!alive||ticket!==version)return;
          draft=next;apply(draft);draw();feedback.textContent='已预览导入的主题包，保存后生效。';
        }catch(e){if(alive&&ticket===version)feedback.textContent='导入失败：'+e.message;}
        finally{if(alive&&ticket===version)save.disabled=false;}
      }});
      function exportTheme(){
        const blob=new Blob([JSON.stringify({format:'beyond.theme',version:1,appearance:{...normalize(draft),...(selectedAsset&&!selectedAsset.breed?{petAsset:{name:selectedAsset.name,png:selectedAsset.png}}:{})}})],{type:'application/json'});
        const url=URL.createObjectURL(blob),link=el('a',{href:url,download:'指挥舱主题.json'});
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }
      fields.replaceChildren(
        group('壁纸主题',el('div',{class:'preview'},el('span',{},el('i'),document.getElementById('commanderName').textContent)),
          btn('雪山湖面',async()=>{
            const ticket=++version;save.disabled=true;
            try{
              const img=new Image();img.src='alpine.jpg';await img.decode();
              if(!alive||version!==ticket)return;
              const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
              c.getContext('2d').drawImage(img,0,0);
              Object.assign(draft,{wall:c.toDataURL('image/webp',.94),sample:'#455dbb',accent:'',position:50,surface:44});
              apply(draft);draw();feedback.textContent='已预览雪山湖面，保存后生效。';
            }catch{feedback.textContent='无法加载雪山壁纸。';}
            finally{if(alive&&version===ticket)save.disabled=false;}
          }),
          choose('选择壁纸','wall'),el('div',{class:'appearance-actions'},label('强调色',accent),btn('随壁纸取色',()=>{draft.accent='';apply(draft);draw();})),
          slider('画面重心','position',0,100),slider('面板不透明度','surface',32,88)),
        group('品牌图标',choose('选择指挥舱 Logo','logo'),btn('自定义桌面快捷方式图标',()=>shortcutTool(feedback))),
        group('指挥舱桌宠',label('显示桌宠',el('input',{type:'checkbox',checked:draft.pet,onchange:e=>{draft.pet=e.target.checked;apply(draft);draw();if(draft.pet&&!selectedAsset&&!draft.petSkin&&!draft.petImage)useBreed(draft.breed);}})),
          ...(draft.pet?[choices,label('我的桌宠',selector),preview,
            el('div',{class:'pet-tools'},importPet('原图做动效','photo','image/jpeg,image/png,image/webp'),
              importPet('照片配色 · '+PetLibrary.breeds[draft.breed],'cartoon','image/jpeg,image/png,image/webp'),
              importPet('导入宠物包','pack','.zip'),btn('下载更多桌宠',()=>window.bt.openPetGallery()),
              ...(draft.petSkin?[btn('移出我的桌宠',()=>{
              const id=draft.petSkin;staged.delete(id);removed.add(id);useBreed(draft.breed);
              feedback.textContent='保存后移除，取消可保留原来的桌宠。';
            })]:[])),
            el('p',{class:'muted',text:'左键摸摸，拖动挪位置，右键喂食、玩耍或休息。'}),ai,label('名字',el('input',{type:'text',maxlength:24,value:draft.name,oninput:e=>{draft.name=e.target.value;apply(draft);}})),
            slider('大小','size',36,144),label('靠左停放',el('input',{type:'checkbox',checked:draft.left,onchange:e=>{draft.left=e.target.checked;apply(draft);}}))]:[])),
        WorkScenes.editor(draft.scenes,()=>{apply(draft);draw();},feedback),
        group('主题包',el('div',{class:'appearance-actions'},pack,btn('导入预览',()=>pack.click()),btn('导出主题包',exportTheme))),
        feedback);
    }
    draw();
    await openModal('个性化',fields,[btn('恢复默认',()=>{++version;save.disabled=false;draft=normalize({});selectedAsset=null;apply(draft);draw();feedback.textContent='已预览默认外观。';}),btn('取消',()=>closeModal(null)),save],true);
    alive=false;
    apply(saved);
  }
  apply(saved);
  document.addEventListener('DOMContentLoaded',()=>apply(saved),{once:true});
  return {edit,wallpaperRow};
})();
