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
    renderWall(p);WallVideo.show(p.playVideo?p.wallVideo:'',p.position);cacheResizeBackdrop(p);
  }
  const palette=new FastAverageColor();
