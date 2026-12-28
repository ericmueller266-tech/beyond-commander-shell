'use strict';
const CommanderPetBreeds=Object.freeze({cat:'奶橘',dog:'柯基',bunny:'蜜桃兔'});
const CommanderAppearance = (() => {
  const key = 'cmd:appearance:v1';
  const defaults = {wallVideo:'',playVideo:false,wall:'',logo:'',petImage:'',petSkin:'',breed:'cat',accent:'',sample:'',position:50,surface:52,blur:0,pet:false,name:'奶橘',size:84,left:false};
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
    p.sharedWall=value.sharedWall===true;
    p.windowOpacity=Number.isFinite(value.windowOpacity)?Math.max(65,Math.min(95,value.windowOpacity)):82;
    p.pet=value.pet===true; p.left=value.left===true;
    if(p.wall&&typeof value.wallVideo==='string'&&/^v-[a-z0-9]{4,24}$/.test(value.wallVideo))p.wallVideo=value.wallVideo;
    // 旧版选了视频就会播放。未设置视频的用户只用静态背景。
    p.playVideo=!!p.wallVideo&&value.playVideo!==false;
    if(typeof value.petSkin==="string" && /^[a-f0-9-]{36}$/i.test(value.petSkin))p.petSkin=value.petSkin;
    if(Object.hasOwn(CommanderPetBreeds,value.breed))p.breed=value.breed;
    p.scenes=WorkScenes.clean(value.scenes);
    return p;
  }
  function load(){
    try { return normalize(JSON.parse(localStorage.getItem(key))||{}); } catch { return normalize({}); }
  }
  let saved=load(), updateTimer, revision=0, lastSettings='', lastSkin=null, lastPetPng='';
  window.bt?.on?.('petOff',()=>{
    try{const next={...saved,pet:false};localStorage.setItem(key,JSON.stringify(next));saved=next;updatePet(next);}
    catch{status('未能保存关闭桌宠设置。','warn');}
  });
  let currentAsset=null, legacyImage='', legacyAsset=null;
  function imageFile(src,name){
    const [meta,data]=src.split(',');
    return new File([Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))],name,{type:meta.slice(5,-7)});
  }
  // 只加载程序内置的脚本。并发打开预览和桌宠窗口时共享同一次加载，失败后可重试。
  const petScripts=new Map();
  function loadPetScript(file){
    if(!petScripts.has(file)){
      const ready=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.onload=()=>resolve();
        script.onerror=()=>{petScripts.delete(file);script.remove();reject(Error('桌宠组件未能加载，请重试。'));};
        script.src=file;
        document.head.append(script);
      });
      petScripts.set(file,ready);
    }
    return petScripts.get(file);
  }
  async function resolveAsset(p){
    await loadPetScript('pet-library.js');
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
    root.toggleAttribute('data-pet-enabled',p.pet);
    if(!document.body || !window.bt?.configurePet)return;
    if(!p.pet&&lastSettings==='off')return;
    updateTimer=setTimeout(async()=>{
      try{
        const asset=p.pet?await resolveAsset(p):null;
        if(ticket!==revision)return;
        const id=asset?.id||'',quiet=root.hasAttribute('data-quiet-pet');
        const behavior=asset?.behavior?JSON.stringify(asset.behavior):'';
        const key=JSON.stringify([p.pet,p.name,p.size,p.left,id,quiet,behavior,(asset?.png||'').length,(asset?.png||'').slice(-64)]);
        if(key===lastSettings)return;
        // 同一只桌宠加了新动作，图集变了也要重发（以前只在换桌宠时发图）
        const png=asset?.png||'',samePng=lastSkin===id&&lastPetPng===png;
        lastSettings='';
        const ok=await window.bt.configurePet(p.pet,p.name,p.size,p.left,samePng?null:png,quiet,behavior,p.petImage&&!p.petSkin?'legacy-photo':id);
        if(ok&&ticket===revision){lastSettings=p.pet?key:'off';lastSkin=p.pet?id:null;lastPetPng=p.pet?png:'';}
        else if(!ok&&ticket===revision&&p.pet)throw Error('桌宠窗口未能打开。');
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
          // Sample the visible crop once. Video uses its poster, never a per-frame readback.
          const swatch=document.createElement('canvas');
          swatch.width=swatch.height=32;
          swatch.getContext('2d').drawImage(c,0,0,32,32);
          const [r,g,b]=palette.getColor(swatch,{algorithm:'dominant'}).value;
          const hi=Math.max(r,g,b),delta=hi-Math.min(r,g,b);
          const hue=delta<1?0:60*(hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta);
          root.style.setProperty('--scope-hue',String(Math.round(hue)));
          root.style.setProperty('--scope-sat',Math.min(92,delta*3)+'%');
          imageVar('--wall-frame',frame);lastSignal='';
        }
        const global=!!frame&&!!p.sharedWall;
        const tag=global?'glass:'+p.windowOpacity:frame?'card':'clear';
        if(tag!==lastSignal && window.bt?.signalWallpaper){
          // 非全局时静帧只供本机通知卡片使用，聊天页保留网页桥主题。
          const ok=await window.bt.signalWallpaper(global?'':frame,global,p.windowOpacity);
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
  let currentLogo='',currentIcon='',iconVersion=0;
  function publishBrand(){
    window.bt?.pageBrand?.(currentLogo,currentIcon)?.catch(()=>{});
    window.dispatchEvent(new CustomEvent('commander-icon',{detail:currentIcon||currentLogo}));
  }
  function useIcon(icon){
    iconVersion++;
    currentIcon=icon||'';
    publishBrand();
  }
  window.bt?.shortcutIcon?.({op:'get'})?.then(r=>{if(!iconVersion&&r?.icon)useIcon(r.icon);},()=>{});
  function apply(p) {
    if(currentLogo!==(p.logo||'')){currentLogo=p.logo||'';publishBrand();}
    WorkScenes.apply(p.scenes,switchTo);
    imageVar('--user-logo',p.logo);
    root.toggleAttribute('data-wallpaper',!!p.wall); root.toggleAttribute('data-shared-wall',!!p.wall&&!!p.sharedWall); root.toggleAttribute('data-custom-logo',!!p.logo);
    const c=p.accent || (p.wall && p.sample);
    root.toggleAttribute('data-custom-accent',!!c);
    if(c){root.style.setProperty('--user-light',readable(c,true));root.style.setProperty('--user-dark',readable(c,false));}
    root.style.setProperty('--user-position',p.position+'%');root.style.setProperty('--user-surface',p.surface+'%');
    renderWall(p);updatePet(p);WallVideo.show(p.playVideo?p.wallVideo:'',p.position);cacheResizeBackdrop(p);
  }
  const palette=new FastAverageColor();

  // ---- 动态壁纸（视频）
  // Cache the still source (or video poster) only when wallpaper settings change.
  let resizeAsset=null,resizePosition,resizeRevision=0;
  async function cacheResizeBackdrop(p){
    const send=window.bt?.resizeBackdrop;
    if(!send||resizeAsset===p.wall&&resizePosition===p.position)return;
    resizeAsset=p.wall;resizePosition=p.position;
    const revision=++resizeRevision;
    send('',p.position);
    if(!p.wall||!p.wall.startsWith('data:image/'))return;
    try{
      const image=new Image();image.src=p.wall;
      await image.decode();
      if(revision!==resizeRevision)return;
      const scale=Math.min(1,1440/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
      canvas.toBlob(blob=>{
        if(!blob||revision!==resizeRevision)return;
        const reader=new FileReader();
        reader.onload=()=>{if(revision===resizeRevision)send(reader.result.split(',')[1],p.position);};
        reader.readAsDataURL(blob);
      },'image/jpeg',.85);
    }catch{}
  }
  const WallVideo=(()=>{
    const DB='cmd-wall-video',STORE='files';
    function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('本机存储不可用'));});}
    async function tx(mode,fn){const d=await db();try{return await new Promise((resolve,reject)=>{const t=d.transaction(STORE,mode),req=fn(t.objectStore(STORE));t.oncomplete=()=>resolve(req?.result);t.onerror=t.onabort=()=>reject(t.error||Error('本机存储写入失败'));});}finally{d.close();}}
    const put=(id,blob)=>tx('readwrite',s=>s.put(blob,id)), get=id=>tx('readonly',s=>s.get(id));
    // 清理旧视频与写入下一份预览可能交错，不能依据上次保存时的编号删除新文件。
    const previews=new Set();
    async function release(ids,prune=false){
      for(const id of ids)previews.delete(id);
      if(!prune&&!ids.size)return;
      try{
        await tx('readwrite',store=>{
          const remove=keys=>{
            for(const id of keys)if(id!==saved.wallVideo&&!previews.has(id))store.delete(id);
          };
          if(!prune){remove(ids);return;}
          const request=store.getAllKeys();
          request.onsuccess=()=>remove(request.result);
        });
      }catch{status('旧壁纸未能清理，请检查本机存储空间。','warn');}
    }
    let video=null,current='',url='',want=null,battery=null,position=50,loading=null;
    let timer=null,reduce=null;
    function startWatching(){
      reduce=matchMedia('(prefers-reduced-motion: reduce)');
      reduce.addEventListener?.('change',tick);
      document.addEventListener('visibilitychange',tick);
      window.addEventListener('commander-comfort',tick);
      const watch=timer=setInterval(()=>{if(!document.hidden&&root.dataset.comfort!=='eco')tick();},1500);
      navigator.getBattery?.().then(b=>{
        if(watch!==timer)return;
        battery=b;b.addEventListener('chargingchange',tick);tick();
      }).catch(()=>{});
    }
    function stopWatching(){
      if(timer===null)return;
      clearInterval(timer);timer=null;
      battery?.removeEventListener?.('chargingchange',tick);battery=null;
      reduce.removeEventListener?.('change',tick);reduce=null;
      document.removeEventListener('visibilitychange',tick);
      window.removeEventListener('commander-comfort',tick);
    }
    function element(){
      if(video?.isConnected)return video;
      const host=document.querySelector('.aurora');if(!host)return null;
      video=document.createElement('video');video.className='wall-video';video.muted=true;video.loop=true;video.playsInline=true;
      video.disablePictureInPicture=true;video.setAttribute('aria-hidden','true');video.preload='auto';
      const v=video;
      v.onplaying=()=>{if(v===video&&url&&v.src===url&&playable())root.setAttribute('data-wall-video','');};
      v.onerror=()=>{if(v===video&&v.error)root.removeAttribute('data-wall-video');};
      host.append(video);if(url)video.src=url;return video;
    }
    // 流畅模式手动选了「关闭」：用电池也照常播
    function smoothSetting(){try{return JSON.parse(localStorage.getItem('cmd:smooth')||'"auto"');}catch{return 'auto';}}
    window.bt?.on?.('resizing',active=>{
      root.classList.toggle('bt-resizing',!!active);
      if(video)tick();
    });
    function playable(){
      return !!current&&!root.classList.contains('bt-resizing')&&!document.hidden&&!document.body?.classList.contains('g-compat')&&!reduce.matches&&
        !(battery&&!battery.charging&&smoothSetting()!=='off')&&!root.hasAttribute('data-smooth');
    }
    let stalledSince=0,lastFrame=-1,repairs=0,stableSince=0;
    function resetProgress(){
      stalledSince=stableSince=repairs=0;lastFrame=-1;
    }
    function stalled(v){
      const now=performance.now();
      const frames=v.getVideoPlaybackQuality?.().totalVideoFrames;
      const frame=frames>0?frames:v.currentTime;
      if(frame!==lastFrame){
        lastFrame=frame;stalledSince=now;
        if(!stableSince)stableSince=now;
        if(now-stableSince>15000)repairs=0;
        return false;
      }
      if(now-stalledSince<6500)return false;
      stableSince=0;
      root.removeAttribute('data-wall-video');
      if(repairs<2){repairs++;stalledSince=now;v.load();}
      return true;
    }
    function tick(){
      if(!url)return;
      const v=element();if(!v)return;
      v.style.objectPosition='50% '+position+'%';
      if(playable()){
        if(stalled(v))return;
        if(v.paused){const src=url;v.play().catch(()=>{if(src===url&&v.paused)root.removeAttribute('data-wall-video');});}
        else if(v.readyState>=2)root.setAttribute('data-wall-video','');
      }
      else{resetProgress();if(!v.paused)v.pause();if(!current)root.removeAttribute('data-wall-video');}
    }
    async function show(id,pos){
      position=pos;want=id||'';
      if(loading?.id===want)return;
      loading=null;
      if(want===current){tick();return;}
      resetProgress();
      stopWatching();
      if(url){URL.revokeObjectURL(url);url='';}
      current='';root.removeAttribute('data-wall-video');
      if(video){video.pause();video.removeAttribute('src');video.load();video.remove();video=null;}
      if(!want)return;
      const ticket=loading={id:want};let blob=null;
      try{blob=await get(ticket.id);}catch{}
      if(loading!==ticket)return;
      loading=null;
      if(!blob)return;
      current=ticket.id;url=URL.createObjectURL(blob);startWatching();
      const v=element();if(v&&v.src!==url)v.src=url;
      tick();
    }
    // 导入：检查格式、读出第一帧当静态画面
    async function read(file){
      if(!['video/mp4','video/webm'].includes(file.type))throw Error('动态壁纸请选择 MP4 或 WebM 视频。');
      if(file.size>200*1024*1024)throw Error('视频超过 200 MB，请先压缩或剪短。');
      const probe=document.createElement('video');probe.muted=true;probe.preload='auto';
      const src=URL.createObjectURL(file);
      try{
        await new Promise((resolve,reject)=>{probe.onloadeddata=resolve;probe.onerror=()=>reject(Error('这个视频打不开，换成 H.264 编码的 MP4 试试。'));probe.src=src;});
        probe.currentTime=Math.min(0.5,(probe.duration||1)/2);
        await new Promise(r=>{probe.onseeked=r;setTimeout(r,1500);});
        const w=probe.videoWidth,h=probe.videoHeight;if(!w||!h)throw Error('读不到视频画面。');
        const scale=Math.min(1,1920/Math.max(w,h)),c=document.createElement('canvas');
        c.width=Math.round(w*scale);c.height=Math.round(h*scale);c.getContext('2d').drawImage(probe,0,0,c.width,c.height);
        const poster=c.toDataURL('image/webp',.82);
        if(!validImage(poster))throw Error('读不到视频画面。');
        const id='v-'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
        const sample=palette.getColor(c,{algorithm:'dominant'}).hex;
        previews.add(id);
        try{await put(id,file);}catch(e){previews.delete(id);throw e;}
        return {src:poster,sample,video:id,
          note:(Math.min(w,h)>1080?'这个视频超过 1080p，集成显卡的电脑上可能会卡，建议换成 1080p 以内的。':'')+(root.hasAttribute('data-smooth')?'动态壁纸已暂停。请到设置 → 流畅与省电退出节能，在高级设置里关闭精简特效。':'')};
      }finally{URL.revokeObjectURL(src);}
    }
    return {show,read,release};
  })();
  async function readWall(file){return file.type.startsWith('video/')?WallVideo.read(file):{...await readImage(file,true),video:''};}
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
  function shortcutIconRow(){
    const prev=el('img',{class:'sc-icon-prev',alt:'',src:'brand-light.png'}), note=el('small',{class:'sc-icon-note',text:'用在桌面快捷方式和任务栏上。'});
    const picker=el('input',{type:'file',hidden:true,accept:'.ico,.png,.jpg,.jpeg,.bmp,image/png,image/jpeg,image/bmp,image/x-icon'});
    const say=(t,warn)=>{note.textContent=t;note.classList.toggle('warn',!!warn);};
    const show=r=>{prev.src=r?.icon||'brand-light.png';};
    let busy=false,updated=false;
    async function run(o,done){
      if(busy)return;busy=true;row.classList.add('busy');say('正在更新图标…');
      try{
        const result=await window.bt.shortcutIcon(o);
        // 恢复默认值返回含空 icon 的对象，宿主操作失败则整个结果为空。
        if(!result||(result.icon!==null&&typeof result.icon!=='string'))throw Error('图标没能更新，请稍后再试。');
        updated=true;show(result);useIcon(result.icon);say(done);
      }catch(e){say(e?.message||'图标没能更新，请稍后再试。',true);}finally{busy=false;row.classList.remove('busy');}
    }
    picker.onchange=()=>{
      const file=picker.files[0];picker.value='';if(!file)return;
      if(file.size>8e6){say('图片太大了（最大 8 MB）。',true);return;}
      const r=new FileReader();r.onload=()=>run({op:'set',data:String(r.result),name:file.name},'已换成新图标：桌面快捷方式和任务栏都更新了。');r.onerror=()=>say('图片读不出来，请换一张。',true);r.readAsDataURL(file);
    };
    window.bt.shortcutIcon?.({op:'get'}).then(r=>{if(!updated)show(r);},()=>{});
    const row=el('div',{class:'sc-icon-row'},el('span',{class:'sc-icon-tile'},prev),el('div',{class:'sc-icon-main'},el('b',{text:'桌面快捷方式图标'}),note),
      el('span',{class:'sc-icon-actions'},btn('选择图片或 ICO',()=>picker.click()),btn('恢复默认图标',()=>run({op:'reset'},'已恢复默认图标。'))));
    return row;
  }
  function wallpaperRow(){
    const picker=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp,video/mp4,video/webm'});
    let selection=0;
    picker.onchange=async()=>{
      const file=picker.files[0];if(!file)return;
      const ticket=++selection,created=new Set();
      let committed=false;
      try{const {src,sample,video,note}=await readWall(file);
        if(video)created.add(video);
        if(ticket!==selection)return;
        const next={...saved,wall:src,sample,accent:'',wallVideo:video,playVideo:!!video};
        localStorage.setItem(key,JSON.stringify(next));saved=next;committed=true;apply(saved);
        status(note||(video?'动态壁纸已应用，切换窗口时继续播放。':'壁纸主题已应用。'),note?'warn':'info');
      }catch(e){if(ticket===selection)status(e.message,'warn');}
      finally{if(ticket===selection)picker.value='';await WallVideo.release(created,committed);}
    };
    return el('div',{class:'setrow'},el('b',{text:'壁纸主题'}),el('span',{},picker,btn('导入壁纸（图片或视频）',()=>picker.click())));
  }
  async function edit() {
    let draft=structuredClone(saved), petEditor=null;
    const videos=new Set();
    const session={alive:true,version:0,selectedAsset:null,staged:new Map(),removed:new Set()};
    const {staged,removed}=session;
    async function preparePet(p){
      await Promise.all(['pet-library.js','fflate.js','pet-editor.js'].map(loadPetScript));
      if(!session.alive)return;
      petEditor??=await createPetEditor(session,{fields,feedback,save,apply,draw,defaultName:defaults.name,
        cacheAsset:asset=>{currentAsset=asset;}});
      return staged.get(p.petSkin)||await resolveAsset(p);
    }
    async function togglePet(e){
      const enabled=e.target.checked,ticket=++session.version;
      if(enabled){
        fields.inert=save.disabled=true;
        try{
          const asset=await preparePet(draft);
          if(!session.alive||ticket!==session.version)return;
          session.selectedAsset=asset;
        }catch(error){
          if(session.alive&&ticket===session.version){e.target.checked=false;feedback.textContent=error.message;}
          return;
        }finally{if(session.alive&&ticket===session.version)fields.inert=save.disabled=false;}
      }
      draft.pet=enabled;apply(draft);draw();
    }
    const fields=el('div',{class:'appearance-fields'}), feedback=el('p',{class:'feedback',role:'status'});
    const save=btn('保存',async()=>{
      save.disabled=true;
      fields.inert=true;
      const ticket=++session.version;
      try{
        if(session.selectedAsset&&draft.petSkin&&draft.name.trim()&&session.selectedAsset.name!==draft.name.trim()){
          session.selectedAsset={...session.selectedAsset,name:draft.name.trim()};currentAsset=session.selectedAsset;
          staged.set(session.selectedAsset.id,session.selectedAsset);
        }
        if(session.selectedAsset&&staged.has(session.selectedAsset.id))currentAsset=session.selectedAsset=staged.get(session.selectedAsset.id);
        if(staged.size)await PetLibrary.commit(staged.values(),[]);
        if(!session.alive||ticket!==session.version)return;
        draft.name=draft.name.trim()||defaults.name;
        localStorage.setItem(key,JSON.stringify(draft));saved=draft;
        petEditor?.savePreferences();
        closeModal('save');
        if(removed.size){
          try{await PetLibrary.commit([],removed);}
          catch{status('外观已保存，但旧桌宠移除失败。可再次打开个性化重试。','warn');}
        }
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
          for(const k of ['wall','logo','petImage']){
            if(!doc.appearance[k])continue;
            if(!next[k])throw Error('主题包中的图片无效。');
            const [meta,data]=next[k].split(',');
            const bytes=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
            const fileImage=new File([bytes],'theme-image',{type:meta.slice(5,-7)});
            const decoded=await readImage(fileImage,k==='wall');
            next[k]=decoded.src;if(k==='wall')next.sample=decoded.sample;
          }
          if(!session.alive||ticket!==session.version)return;
          const embedded=doc.appearance.petAsset;
          if(embedded||next.petSkin)await loadPetScript('pet-library.js');
          let asset=null;
          if(embedded){
            if(typeof embedded.png!=='string'||embedded.png.length>5000000||!/^data:image\/png;base64,/.test(embedded.png))throw Error('桌宠图集无效。');
            const bmp=await createImageBitmap(imageFile(embedded.png,'pet.png'));
            let rows=9;
            try{if(bmp.width!==768||bmp.height%104||bmp.height/104<9||bmp.height/104>16)throw Error('桌宠图集尺寸无效。');rows=bmp.height/104;}
            finally{bmp.close();}
            const behavior=PetLibrary.cleanBehavior(embedded.behavior,rows);
            asset={id:crypto.randomUUID(),name:String(embedded.name||next.name).slice(0,48),png:embedded.png,rows,...(behavior?{behavior}:{})};
          }else if(next.petSkin)asset=await PetLibrary.get(next.petSkin);
          if(!session.alive||ticket!==session.version)return;
          if(asset&&embedded)staged.set(asset.id,asset);
          next.petSkin=asset?.id||'';
          if(next.pet)asset=await preparePet(next);
          if(!session.alive||ticket!==session.version)return;
          session.selectedAsset=currentAsset=asset;
          draft=next;apply(draft);draw();feedback.textContent='已预览导入的主题包，保存后生效。';
        }catch(e){if(session.alive&&ticket===session.version)feedback.textContent='导入失败：'+e.message;}
        finally{if(session.alive&&ticket===session.version)save.disabled=false;}
      }});
      async function exportTheme(){
        if(draft.petSkin&&!session.selectedAsset){
          const ticket=++session.version;
          try{
            const asset=await resolveAsset(draft);
            if(!session.alive||ticket!==session.version)return;
            session.selectedAsset=asset;
          }catch(error){feedback.textContent=error.message;return;}
        }
        const blob=new Blob([JSON.stringify({format:'beyond.theme',version:1,appearance:{...normalize(draft),...(session.selectedAsset&&!session.selectedAsset.breed?{petAsset:{name:session.selectedAsset.name,png:session.selectedAsset.png,...(session.selectedAsset.behavior?{behavior:session.selectedAsset.behavior}:{})}}:{})}})],{type:'application/json'});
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
        group('指挥舱桌宠',label('显示桌宠',el('input',{type:'checkbox',checked:draft.pet,onchange:togglePet})),
          ...(draft.pet&&petEditor?petEditor.controls(draft,label,slider):[])),
        WorkScenes.editor(draft.scenes,()=>{apply(draft);draw();},feedback),
        group('主题包',el('div',{class:'appearance-actions'},pack,btn('导入预览',()=>pack.click()),btn('导出主题包',exportTheme))));
    }
    if(draft.pet){
      try{session.selectedAsset=await preparePet(draft);}
      catch(error){feedback.textContent=error.message;}
    }
    draw();
    const result=await openModal('个性化',fields,[feedback,btn('恢复默认',()=>{++session.version;fields.inert=save.disabled=false;draft=normalize({});session.selectedAsset=null;apply(draft);draw();feedback.textContent='已预览默认外观。';}),btn('取消',()=>closeModal(null)),save],true);
    session.alive=false;
    // 同一皮肤的预览可能已替换缓存。取消时让保存的配置重新读取持久化版本。
    if(result!=='save'&&staged.has(currentAsset?.id))currentAsset=null;
    apply(saved);
    await WallVideo.release(videos,result==='save');
  }
  apply(saved);
  document.addEventListener('DOMContentLoaded',()=>apply(saved),{once:true});
  function sharedWallRow(){
    const enabled=el('input',{type:'checkbox',checked:!!saved.sharedWall,'aria-label':'全局壁纸'});
    enabled.onchange=()=>{
      const next={...saved,sharedWall:enabled.checked};
      try{localStorage.setItem(key,JSON.stringify(next));}
      catch{enabled.checked=!!saved.sharedWall;status('无法保存全局壁纸设置。','warn');return;}
      saved=next;apply(saved);
      if(saved.sharedWall&&!saved.wall)status('请先导入壁纸，导入后会自动应用到所有内嵌窗口。','info');
    };
    return el('label',{class:'setrow'},el('b',{text:'全局壁纸'}),enabled,
      el('small',{text:'内嵌浏览器和 Signal 桌面端透出同一张壁纸。视频随首页播放，可在个性化中调节窗口不透明度。'}));
  }
  return {edit,wallpaperRow,sharedWallRow,icon:()=>currentIcon||currentLogo};
})();
