  function normalize(value) {
    const p = {...defaults};
    for (const k of ['wall','logo']) if(validImage(value[k])) p[k] = value[k];
    for (const k of ['sample','accent']) p[k] = color(value[k]);
    // Ignore saved blur on every load/import. Retain zero as the surface migration marker.
    for (const [k,min,max] of [['position',0,100],['surface',32,88]])
      if(Number.isFinite(value[k])) p[k] = Math.max(min,Math.min(max,value[k]));
    // Migrate old near-opaque defaults while preserving relative slider choices.
    if(!Number.isFinite(value.blur)&&Number.isFinite(value.surface))
      p.surface=Math.min(88,Math.max(32,52+value.surface-88));
    p.sharedWall=value.sharedWall===true;
    p.windowOpacity=Number.isFinite(value.windowOpacity)?Math.max(65,Math.min(95,value.windowOpacity)):82;
    if(p.wall&&typeof value.wallVideo==='string'&&/^v-[a-z0-9]{4,24}$/.test(value.wallVideo))p.wallVideo=value.wallVideo;
    // 旧版选了视频就会播放。未设置视频的用户只用静态背景。
    p.playVideo=!!p.wallVideo&&value.playVideo!==false;
    p.scenes=WorkScenes.clean(value.scenes);
    return p;
  }
  function load(){
    try { return normalize(JSON.parse(localStorage.getItem(key))||{}); } catch { return normalize({}); }
  }
  let saved=load();
  // 外观设置与旧版数据共用一个键。只更新当前字段，旧数据不参与预览和导出。
  function persist(next){
    const raw=localStorage.getItem(key);
    let previous;
    try{previous=JSON.parse(raw);}catch{}
    const keep=previous&&typeof previous==='object'&&!Array.isArray(previous)?previous:{};
    localStorage.setItem(key,JSON.stringify({...keep,...next}));
  }
  function switchTo(name){
    if(!saved.scenes.items.some(item=>item.name===name))return;
    const next={...saved,scenes:{...saved.scenes,active:name}};
    try{persist(next);saved=next;}catch{status('工作场景未保存。','warn');}
    apply(saved);
  }
