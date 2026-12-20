const fs = require('node:fs');
const path = require('node:path');

// 动态壁纸：壁纸可以导入 MP4 / WebM 视频。按集成显卡的旧电脑来省：
// - 切换工作区持续播放，窗口隐藏、用电池（流畅模式选了「关闭」就照常播）、减少动画、兼容或流畅模式时暂停
// - 视频文件存在本机（IndexedDB），设置里只存编号和第一帧画面；侧栏、Signal 网页的壁纸用第一帧（静止的）
// - 超过 1080p 的提示会比较吃显卡
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-video-wallpaper.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const MODULE = `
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
    async function keepOnly(ids){const keys=await tx('readonly',s=>s.getAllKeys());await tx('readwrite',s=>{for(const k of keys||[])if(!ids.includes(k))s.delete(k);return null;});}
    let video=null,current='',url='',want=null,battery=null,position=50,loading=null;
    navigator.getBattery?.().then(b=>{battery=b;b.addEventListener('chargingchange',tick);}).catch(()=>{});
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');reduce.addEventListener?.('change',tick);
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
      const v=element();if(!v||!url)return;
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
      if(url){URL.revokeObjectURL(url);url='';}
      current='';root.removeAttribute('data-wall-video');
      if(video){video.pause();video.removeAttribute('src');video.load();}
      if(!want)return;
      const ticket=loading={id:want};let blob=null;
      try{blob=await get(ticket.id);}catch{}
      if(loading!==ticket)return;
      loading=null;
      if(!blob)return;
      current=ticket.id;url=URL.createObjectURL(blob);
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
        await put(id,file);
        return {src:poster,sample:palette.getColor(c,{algorithm:'dominant'}).hex,video:id,
          note:(Math.min(w,h)>1080?'这个视频超过 1080p，集成显卡的电脑上可能会卡，建议换成 1080p 以内的。':'')+(root.hasAttribute('data-smooth')?'动态壁纸已暂停。请到设置 → 流畅与省电退出节能，在高级设置里关闭精简特效。':'')};
      }finally{URL.revokeObjectURL(src);}
    }
    document.addEventListener('visibilitychange',tick);
    setInterval(tick,1500);
    return {show,read,keepOnly};
  })();
  async function readWall(file){return file.type.startsWith('video/')?WallVideo.read(file):{...await readImage(file,true),video:''};}
`;

module.exports = function prepareVideoWallpaper(ui) {
  const file = path.join(ui, 'personalize.js');
  edit(file, [
    ["          imageVar('--wall-frame',frame);lastSignal='';", "          // Sample the visible crop once. Video uses its poster, never a per-frame readback.\n          const swatch=document.createElement('canvas');\n          swatch.width=swatch.height=32;\n          swatch.getContext('2d').drawImage(c,0,0,32,32);\n          const [r,g,b]=palette.getColor(swatch,{algorithm:'dominant'}).value;\n          const hi=Math.max(r,g,b),delta=hi-Math.min(r,g,b);\n          const hue=delta<1?0:60*(hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta);\n          root.style.setProperty('--scope-hue',String(Math.round(hue)));\n          root.style.setProperty('--scope-sat',Math.min(92,delta*3)+'%');\n          imageVar('--wall-frame',frame);lastSignal='';", "--scope-hue"],
    ["const defaults = {wall:'',", "const defaults = {wallVideo:'',wall:'',", "wallVideo:''"],
    ["    p.pet=value.pet===true; p.left=value.left===true;\n",
     "    p.pet=value.pet===true; p.left=value.left===true;\n    if(p.wall&&typeof value.wallVideo==='string'&&/^v-[a-z0-9]{4,24}$/.test(value.wallVideo))p.wallVideo=value.wallVideo;\n", "p.wallVideo=value.wallVideo"],
    ["  const palette=new FastAverageColor();\n", "  const palette=new FastAverageColor();\n" + MODULE, "const WallVideo="],
    ["    renderWall(p);updatePet(p);\n", "    renderWall(p);updatePet(p);WallVideo.show(p.wallVideo,p.position);cacheResizeBackdrop(p);\n", "WallVideo.show(p.wallVideo"],
    // 设置里的「导入壁纸」
    ["    const picker=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp'});\n    picker.onchange=async()=>{\n      const file=picker.files[0];if(!file)return;\n      try{const {src,sample}=await readImage(file,true);\n        const next={...saved,wall:src,sample,accent:''};\n        localStorage.setItem(key,JSON.stringify(next));saved=next;apply(saved);status('壁纸主题已应用。');",
     "    const picker=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp,video/mp4,video/webm'});\n    picker.onchange=async()=>{\n      const file=picker.files[0];if(!file)return;\n      try{const {src,sample,video,note}=await readWall(file);\n        const next={...saved,wall:src,sample,accent:'',wallVideo:video};\n        localStorage.setItem(key,JSON.stringify(next));saved=next;apply(saved);WallVideo.keepOnly([saved.wallVideo]).catch(()=>{});status(note||(video?'动态壁纸已应用，切换窗口时继续播放。':'壁纸主题已应用。'),note?'warn':'info');",
     "readWall(file);\n        const next={...saved,wall:src"],
    ["btn('导入壁纸',()=>picker.click())", "btn('导入壁纸（图片或视频）',()=>picker.click())", "导入壁纸（图片或视频）"],
    // 个性化窗口里的「选择壁纸」
    ["        const input=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp',onchange:async()=>{\n          const file=input.files[0];if(!file)return;\n          const ticket=++version;save.disabled=true;\n          try{const result=await readImage(file,k==='wall'); if(!alive||ticket!==version)return;\n            draft[k]=result.src;if(k==='wall'){draft.sample=result.sample;draft.accent='';}\n            apply(draft);draw();feedback.textContent='已预览，保存后下次打开仍会使用。';",
     "        const input=el('input',{type:'file',hidden:true,accept:k==='wall'?'image/jpeg,image/png,image/webp,video/mp4,video/webm':'image/jpeg,image/png,image/webp',onchange:async()=>{\n          const file=input.files[0];if(!file)return;\n          const ticket=++version;save.disabled=true;\n          try{const result=k==='wall'?await readWall(file):await readImage(file,false); if(!alive||ticket!==version)return;\n            draft[k]=result.src;if(k==='wall'){draft.sample=result.sample;draft.accent='';draft.wallVideo=result.video||'';}\n            apply(draft);draw();feedback.textContent=result.note||(result.video?'动态壁纸保存后，切换窗口时继续播放。最小化、用电池或开启流畅与兼容显示任一模式时暂停。':'已预览，保存后下次打开仍会使用。');",
     "draft.wallVideo=result.video||'';"],
    ["draft[k]?btn('移除',()=>{++version;save.disabled=false;draft[k]='';if(k==='wall')draft.sample='';",
     "draft[k]?btn('移除',()=>{++version;save.disabled=false;draft[k]='';if(k==='wall'){draft.sample='';draft.wallVideo='';}", "draft.wallVideo='';}"],
    ["Object.assign(draft,{wall:c.toDataURL('image/webp',.94),", "Object.assign(draft,{wallVideo:'',wall:c.toDataURL('image/webp',.94),", "{wallVideo:'',wall:c.toDataURL"],
    ["choose('选择壁纸','wall')", "choose('选择壁纸（图片或视频）','wall')", "选择壁纸（图片或视频）"],
    // 保存后清掉不用的视频；取消时也只留正在用的
    ["        localStorage.setItem(key,JSON.stringify(draft));saved=draft;\n        closeModal('save');",
     "        localStorage.setItem(key,JSON.stringify(draft));saved=draft;\n        WallVideo.keepOnly([saved.wallVideo]).catch(()=>{});\n        closeModal('save');", "WallVideo.keepOnly([saved.wallVideo]).catch(()=>{});\n        closeModal"],
  ]);
  // 视频从本机存储读出来是 blob: 地址，界面的安全策略要允许它
  edit(path.join(ui, 'index.html'), [["img-src 'self' data:;", "img-src 'self' data:; media-src 'self' blob:;", "media-src 'self' blob:"]]);
  const css = path.join(ui, 'personalize.css');
  let c = fs.readFileSync(css, 'utf8');
  if (!c.includes('--scope-tone')) {
    // Remove the wallpaper-only solid rim, including the wide-screen adjustment.
    c = c.replace(/:root\[data-wallpaper\]\[data-theme\] body \.scope(?:::(?:before|after)| \.arc)\s*\{[^}]*\}/g, '');
    fs.writeFileSync(css, c + `\n/* Use the original SVG arcs and keep the text paths outside them. */
:root[data-wallpaper][data-theme] body .scope {
  --scope-tone:hsl(var(--scope-hue,0) var(--scope-sat,0%) 43%);
  --g-a1:var(--scope-tone);
  --g-a2:hsl(calc(var(--scope-hue,0) - 18) var(--scope-sat,0%) 66%);
  --g-a3:hsl(calc(var(--scope-hue,0) + 20) var(--scope-sat,0%) 62%);
  --g-accent:var(--scope-tone);
  --ink-3:color-mix(in srgb,var(--scope-tone) 30%,var(--g-ink));
}
:root[data-wallpaper][data-theme="dark"] body .scope {
  --scope-tone:hsl(var(--scope-hue,0) var(--scope-sat,0%) 72%);
}
:root[data-wallpaper][data-theme] body .scope .bezel text {
  paint-order:stroke fill;
  stroke:color-mix(in srgb,var(--reading-surface) 68%,transparent);
  stroke-width:2px;stroke-linejoin:round;
}\n`);
  }
  if (!c.includes('html.bt-resizing')) fs.appendFileSync(css, `
html.bt-resizing, html.bt-resizing *, html.bt-resizing *::before, html.bt-resizing *::after {
  transition:none !important; animation-play-state:paused !important;
}
html.bt-resizing body * { backdrop-filter:none !important; }
html.bt-resizing .aurora { filter:none !important; }
`);
  if (!c.includes('.wall-video')) fs.appendFileSync(css, `
/* 动态壁纸：视频铺满背景层；没在播放时看到的是第一帧（--wall-frame） */
.aurora .wall-video { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; display:none; }
html[data-wallpaper][data-wall-video] .aurora .wall-video { display:block; }
`);
};
