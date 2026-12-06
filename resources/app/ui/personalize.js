'use strict';
const CommanderAppearance = (() => {
  const key = 'cmd:appearance:v1';
  const defaults = {wall:'',logo:'',petImage:'',accent:'',sample:'',position:50,surface:88,pet:false,name:'小搭档',size:54,left:false};
  const root = document.documentElement;
  const validImage = s => typeof s === 'string' && s.length <= 2300000 && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(s);
  const color = s => /^#[a-f0-9]{6}$/i.test(s || '') ? s : '';
  function normalize(value) {
    const p = {...defaults};
    for (const k of ['wall','logo','petImage']) if(validImage(value[k])) p[k] = value[k];
    for (const k of ['sample','accent']) p[k] = color(value[k]);
    for (const [k,min,max] of [['position',0,100],['surface',75,98],['size',36,90]])
      if(Number.isFinite(value[k])) p[k] = Math.max(min,Math.min(max,value[k]));
    if(typeof value.name === 'string' && value.name.trim()) p.name=value.name.trim().slice(0,24);
    p.pet=value.pet===true; p.left=value.left===true;
    p.scenes=WorkScenes.clean(value.scenes);
    return p;
  }
  function load(){
    try { return normalize(JSON.parse(localStorage.getItem(key))||{}); } catch { return normalize({}); }
  }
  let saved=load(), pet, face, bubble, petText, visit, avatarSrc;
  function switchTo(name){
    if(!saved.scenes.items.some(item=>item.name===name))return;
    const next={...saved,scenes:{...saved.scenes,active:name}};
    try{localStorage.setItem(key,JSON.stringify(next));saved=next;}catch{status('工作场景未保存。','warn');}
    WorkScenes.apply(saved.scenes,switchTo);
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
  function apply(p) {
    WorkScenes.apply(p.scenes,switchTo);
    imageVar('--user-wall',p.wall); imageVar('--user-logo',p.logo);
    root.toggleAttribute('data-wallpaper',!!p.wall); root.toggleAttribute('data-custom-logo',!!p.logo);
    const c=p.accent || (p.wall && p.sample);
    root.toggleAttribute('data-custom-accent',!!c);
    if(c){root.style.setProperty('--user-light',readable(c,true));root.style.setProperty('--user-dark',readable(c,false));}
    root.style.setProperty('--user-position',p.position+'%');root.style.setProperty('--user-surface',p.surface+'%');
    if(!pet && p.pet && document.getElementById('host')) buildPet();
    if(!pet)return;
    pet.hidden=!p.pet; pet.classList.toggle('left',p.left);
    pet.style.setProperty('--pet-size',p.size+'px');
    face.title=p.name;face.setAttribute('aria-label',p.name+' · 查看工作区动态');
    if(avatarSrc!==p.petImage){
      avatarSrc=p.petImage;
      face.replaceChildren(p.petImage?el('img',{src:p.petImage,alt:''}):document.createTextNode('🐈'));
    }
    if(!p.pet){bubble.hidden=true;face.setAttribute('aria-expanded','false');}
    syncPet();
  }
  function syncPet() {
    if(!pet || pet.hidden)return;
    const unread=document.querySelector('#dkUnread b')?.textContent || '0';
    const has=Number.parseInt(unread,10)>0;
    face.classList.toggle('attention',has);
    petText.textContent=has?'有 '+unread+' 条未读消息。':'目前没有未读消息。';
    visit.hidden=!has;
  }
  function buildPet() {
    petText=el('p');visit=btn('打开待处理窗口',()=>document.querySelector('#unreadList button')?.click());
    bubble=el('div',{class:'pet-bubble',hidden:true},petText,visit);
    face=el('button',{type:'button',class:'pet-face','aria-expanded':'false',onclick:()=>{
      syncPet();bubble.hidden=!bubble.hidden;face.setAttribute('aria-expanded',String(!bubble.hidden));
    }});
    pet=el('div',{class:'commander-pet'},bubble,face);document.getElementById('host').append(pet);
    new MutationObserver(syncPet).observe(document.querySelector('#dkUnread b'),{childList:true,characterData:true,subtree:true});
  }
  function extractColor(canvas) {
    const small=document.createElement('canvas'); small.width=32;small.height=32;
    const ctx=small.getContext('2d'); ctx.drawImage(canvas,0,0,32,32);
    const data=ctx.getImageData(0,0,32,32).data,bins=new Map();
    for(let i=0;i<data.length;i+=4){
      if(data[i+3]<128)continue;
      const [r,g,b]=[data[i],data[i+1],data[i+2]], id=(r>>5)*64+(g>>5)*8+(b>>5);
      const bucket=bins.get(id)||{weight:0,count:0,r:0,g:0,b:0};
      bucket.weight+=1+(Math.max(r,g,b)-Math.min(r,g,b))/64;
      bucket.count++;bucket.r+=r;bucket.g+=g;bucket.b+=b;bins.set(id,bucket);
    }
    const top=[...bins.values()].sort((a,b)=>b.weight-a.weight)[0];
    return top?'#'+[top.r,top.g,top.b].map(v=>Math.round(v/top.count).toString(16).padStart(2,'0')).join(''):'#56768f';
  }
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
      return {src,sample:wall?extractColor(canvas):''};
    } finally {bitmap.close();}
  }
  async function shortcutTool(feedback) {
    try {
      if (await window.bt.openShortcutAppearance?.()) { feedback.textContent='已打开桌面快捷方式图标工具。'; return; }
    } catch {}
    feedback.textContent='可打开指挥舱安装目录下 Signal-web 文件夹里的「自定义桌面图标」。';
  }
  async function edit() {
    let draft=structuredClone(saved), alive=true, version=0;
    const fields=el('div',{class:'appearance-fields'}), feedback=el('p',{class:'feedback',role:'status'});
    const save=btn('保存',()=>closeModal('save'),'primary');
    function draw(){
      const group=(title,...children)=>el('fieldset',{},el('legend',{text:title}),...children);
      const label=(text,input)=>el('label',{},el('span',{text}),input);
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
          draft=next;apply(draft);draw();feedback.textContent='已预览导入的主题包，保存后生效。';
        }catch(e){if(alive&&ticket===version)feedback.textContent='导入失败：'+e.message;}
        finally{if(alive&&ticket===version)save.disabled=false;}
      }});
      function exportTheme(){
        const blob=new Blob([JSON.stringify({format:'beyond.theme',version:1,appearance:normalize(draft)})],{type:'application/json'});
        const url=URL.createObjectURL(blob),link=el('a',{href:url,download:'指挥舱主题.json'});
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      }
      fields.replaceChildren(
        group('壁纸主题',el('div',{class:'preview'},el('span',{},el('i'),document.getElementById('commanderName').textContent)),
          choose('选择壁纸','wall'),el('div',{class:'appearance-actions'},label('强调色',accent),btn('随壁纸取色',()=>{draft.accent='';apply(draft);draw();})),
          slider('画面重心','position',0,100),slider('面板底色','surface',75,98)),
        group('品牌图标',choose('选择指挥舱 Logo','logo'),btn('自定义桌面快捷方式图标',()=>shortcutTool(feedback))),
        group('首页桌宠',label('显示桌宠',el('input',{type:'checkbox',checked:draft.pet,onchange:e=>{draft.pet=e.target.checked;apply(draft);draw();}})),
          ...(draft.pet?[choose('选择桌宠图片','petImage'),label('名字',el('input',{type:'text',maxlength:24,value:draft.name,oninput:e=>{draft.name=e.target.value;apply(draft);}})),
            slider('大小','size',36,90),label('靠左停放',el('input',{type:'checkbox',checked:draft.left,onchange:e=>{draft.left=e.target.checked;apply(draft);}}))]:[])),
        WorkScenes.editor(draft.scenes,()=>{apply(draft);draw();},feedback),
        group('主题包',el('div',{class:'appearance-actions'},pack,btn('导入预览',()=>pack.click()),btn('导出主题包',exportTheme))),
        feedback);
    }
    draw();
    const result=await openModal('个性化',fields,[btn('恢复默认',()=>{++version;save.disabled=false;draft=normalize({});apply(draft);draw();feedback.textContent='已预览默认外观。';}),btn('取消',()=>closeModal(null)),save],true);
    alive=false;
    if(result==='save'){
      draft.name=draft.name.trim()||defaults.name;
      try{localStorage.setItem(key,JSON.stringify(draft));saved=draft;}
      catch{status('个性化未保存，本机存储空间不足或不可用。','warn');}
    }
    apply(saved);
  }
  apply(saved);
  document.addEventListener('DOMContentLoaded',()=>apply(saved),{once:true});
  return {edit};
})();
