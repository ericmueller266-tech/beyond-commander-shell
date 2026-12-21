'use strict';
const PetLibrary = (() => {
  const W=96, H=104, maxBytes=16*1024*1024;
  let database;
  function db(){
    if(!database)database=new Promise((resolve,reject)=>{
      const req=indexedDB.open('commander-pets',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('skins',{keyPath:'id'}).createIndex('names','name');
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    }).catch(e=>{database=null;throw e;});
    return database;
  }
  async function access(mode,run){
    const tx=(await db()).transaction('skins',mode), store=tx.objectStore('skins');
    return new Promise((resolve,reject)=>{
      const req=run(store);tx.oncomplete=()=>resolve(req?.result);tx.onabort=()=>reject(tx.error||Error('桌宠库写入失败'));
    });
  }
  const get=id=>access('readonly',store=>store.get(id));
  const commit=(skins,removed)=>access('readwrite',store=>{
    for(const skin of skins)store.put(skin);
    for(const id of removed)store.delete(id);
  });
  async function list(){
    const items=[];
    await access('readonly',store=>{
      const cursor=store.index('names').openKeyCursor();
      cursor.onsuccess=()=>{const entry=cursor.result;if(entry){items.push({id:entry.primaryKey,name:entry.key});entry.continue();}};
    });
    return items;
  }

  // pet.json 里的自定义动作和右键菜单：只留认得的字段，长度和数量都有上限
  const BUILT_IN=['pat','feed','play','rest'];
  function cleanBehavior(raw,rows=9){
    if(!raw||typeof raw!=='object')return null;
    const text=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,max):'';
    const num=(v,min,max,fallback)=>Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback;
    const actions=[],ids=new Set();
    for(const a of Array.isArray(raw.actions)?raw.actions.slice(0,24):[]){
      const id=text(a?.id,32);
      if(!/^[\w-]{1,32}$/.test(id)||id==='inbox'||ids.has(id))continue;
      const builtIn=BUILT_IN.includes(id),label=text(a.label,16);
      if(!builtIn&&!label)continue;
      const row=Number.isInteger(a.row)&&a.row>=0&&a.row<rows?a.row:(builtIn?undefined:3);
      const say=(Array.isArray(a.say)?a.say:[a.say]).map(x=>text(x,40)).filter(Boolean).slice(0,8);
      const item={id};if(label)item.label=label;if(row!==undefined)item.row=row;if(say.length)item.say=say;
      if(!builtIn){item.seconds=num(a.seconds,.5,10,1.5);const food=num(a.food,-50,50,0),energy=num(a.energy,-50,50,0);if(food)item.food=Math.round(food);if(energy)item.energy=Math.round(energy);}
      ids.add(id);actions.push(item);
    }
    const menu=[];
    for(const v of Array.isArray(raw.menu)?raw.menu.slice(0,32):[]){
      const id=text(v,32);
      if(id==='-'){if(menu.length&&menu[menu.length-1]!=='-')menu.push('-');}
      else if((BUILT_IN.includes(id)||ids.has(id))&&!menu.includes(id))menu.push(id);
    }
    while(menu[menu.length-1]==='-')menu.pop();
    const click=text(raw.click,32),out={actions,menu};
    if(click&&click!=='pat'&&(BUILT_IN.includes(click)||ids.has(click)))out.click=click;
        for(const key of ['idle','drag'])if(Number.isInteger(raw[key])&&raw[key]>=0&&raw[key]<rows)out[key]=raw[key];
    if(raw.roam===true)out.roam=true;
    const stages=[];
    for(const s of Array.isArray(raw.stages)?raw.stages.slice(0,5):[]){
      if(!Number.isInteger(s?.at)||s.at<1||s.at>100000000||s.at<=(stages.at(-1)?.at||0))continue;
      const stage={at:s.at,name:text(s.name,12)||'进化 '+(stages.length+1),fx:['off','ring'].includes(s.fx)?s.fx:'stars'};
      if(typeof s.rgba==='string'&&s.rgba.length===53248&&/^[a-zA-Z0-9+/]+$/.test(s.rgba))stage.rgba=s.rgba;
      for(const k of ['idle','drag'])if(Number.isInteger(s[k])&&s[k]>=0&&s[k]<rows)stage[k]=s[k];
    if(BUILT_IN.includes(s.click)||ids.has(s.click))stage.click=s.click;
    if(Number.isInteger(s.minutes)&&s.minutes>0&&s.minutes<=60000)stage.minutes=s.minutes;
    stages.push(stage);
    }
    if(stages.length)out.stages=stages;
    return out.stages||actions.length||menu.length||out.click||out.roam||out.idle!=null||out.drag!=null?out:null;
  }
  // 自定义动作：在图集后面加一行 8 帧（图集最多 16 行）。模板动作用桌宠待机的样子做变换；AI 动作照着待机的样子画 8 帧
  const MOTIONS={dance:'跳舞',spin:'转圈',sway:'摇摆',bounce:'弹跳',walk:'左右走',roll:'翻滚',flip:'后空翻',shake:'发抖',nod:'点头',pop:'变大变小'};
  async function atlasOf(asset){const img=new Image();img.src=asset.png;await img.decode();return img;}
  async function idleOf(asset){const img=await atlasOf(asset),c=canvas(W,H);c.getContext('2d').drawImage(img,0,0,W,H,0,0,W,H);return c;}
  async function appendRow(asset,paint){
    const img=await atlasOf(asset),rows=img.height/H;
    if(img.width!==W*8||!Number.isInteger(rows))throw Error('桌宠图集无效。');
    const row=asset.replaceRow??rows;
    if(!Number.isInteger(row)||row<9||row>rows||row>=16)throw Error('请选择可替换的动作。');
    const count=Math.max(rows,row+1),atlas=canvas(W*8,H*count),g=atlas.getContext('2d');g.drawImage(img,0,0);
    g.clearRect(0,row*H,W*8,H);
    for(let col=0;col<8;col++){g.save();g.beginPath();g.rect(col*W,row*H,W,H);g.clip();paint(g,col,col*W,row*H);g.restore();}
    return {png:atlas.toDataURL('image/png'),rows:count,row};
  }
  async function removeMotion(asset,row){
    const img=await atlasOf(asset),rows=img.height/H;
    if(img.width!==W*8||rows!==asset.rows||!Number.isInteger(row)||row<9||row>=rows)throw Error('图集或动作无效。');
    const atlas=canvas(W*8,H*(rows-1)),g=atlas.getContext('2d');
    g.drawImage(img,0,0);
    g.clearRect(0,row*H,W*8,H*rows);
    if(row+1<rows)g.drawImage(img,0,(row+1)*H,W*8,(rows-row-1)*H,0,row*H,W*8,(rows-row-1)*H);
    return {png:atlas.toDataURL('image/png'),rows:rows-1};
  }
  async function addMotion(asset,kind){
    if(!Object.hasOwn(MOTIONS,kind))throw Error('未知的动作模板。');
    const pic=await idleOf(asset);
    return appendRow(asset,(g,col,x,y)=>{
      const t=col/8,a=t*Math.PI*2,s=Math.sin(a),u=Math.abs(s),hop=Math.sin(Math.PI*t);
      let dx=0,dy=0,rot=0,sx=1,sy=1,flip=1,mid=false;
      if(kind==='spin'){rot=a;mid=true;}
      else if(kind==='sway')rot=s*.2;
      else if(kind==='bounce'){dy=-hop*16;if(hop<.3){sx=1.07;sy=.92;}}
      else if(kind==='dance'){flip=(col>>1)%2?-1:1;rot=s*.16;dy=-u*7;}
      else if(kind==='walk'){dx=s*14;dy=-Math.abs(Math.sin(a*2))*3;flip=Math.cos(a)>=0?1:-1;}
      else if(kind==='roll'){rot=a;dx=s*12;mid=true;}
      else if(kind==='flip'){rot=-a;dy=-hop*18;mid=true;}
      else if(kind==='shake'){dx=(col%2?1:-1)*3;rot=(col%2?1:-1)*.035;}
      else if(kind==='nod'){sy=1-u*.08;rot=s*.04;}
      else if(kind==='pop'){sx=sy=1+s*.14;}
      // 会跳高、变大、转圈的动作整体缩小一点，不出格子（以前头顶会被切掉）
      const py=mid?60:100,k={spin:.8,roll:.8,flip:.78,bounce:.82,pop:.86,dance:.88,walk:.92}[kind]||1;
      g.translate(x+48+dx,y+py+dy);g.rotate(rot);g.scale(flip*sx*k,sy*k);g.drawImage(pic,-48,-py);
    });
  }
  async function addAiMotion(asset,text,key,model=''){
    text=String(text||'').trim().slice(0,60);
    if(!text)throw Error('先写一句话：让它做什么动作。');
    const pic=await idleOf(asset),ref=canvas(512,512),r=ref.getContext('2d');
    r.imageSmoothingQuality='high';r.drawImage(pic,64,48,W*4,H*4);
    const result=await window.bt.generatePetAction(String(key).trim(),ref.toDataURL('image/png'),text,model);
    if(!result?.png)throw Error(result?.error||'未收到图像。');
    const img=new Image();img.src=result.png;await img.decode();
    const cw=img.width/4,ch=img.height/2,frames=[];
    for(let i=0;i<8;i++){
      const tile=canvas(cw,ch);tile.getContext('2d').drawImage(img,(i%4)*cw,Math.floor(i/4)*ch,cw,ch,0,0,cw,ch);
      try{frames.push(subject(tile));}catch{frames.push(null);}
    }
    if(!frames.some(Boolean))throw Error('AI 画出来的图里没有角色，换个说法再试。');
    for(let i=0;i<8;i++)if(!frames[i])frames[i]=frames[i-1]||frames.find(Boolean);
    // 8 帧用同一个缩放：角色大小不跳
    const scale=Math.min(82/Math.max(...frames.map(f=>f.width)),87/Math.max(...frames.map(f=>f.height)));
    return appendRow(asset,(g,col,x,y)=>{const f=frames[col],w=f.width*scale,h=f.height*scale;g.imageSmoothingQuality='high';g.drawImage(f,x+48-w/2,y+97-h,w,h);});
  }
  function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
  function skin(name,atlas){return {id:crypto.randomUUID(),name:String(name||'新桌宠').slice(0,48),png:atlas.toDataURL('image/png')};}
  async function pack(file){
    if(file.size>maxBytes)throw Error('请选择 16 MB 以内的桌宠 ZIP。');
    const data=new Uint8Array(await file.arrayBuffer());
    const unzip=(match,limit)=>fflate.unzipSync(data,{filter:f=>{
      if(!match(f.name))return false;
      if(f.originalSize>limit)throw Error('宠物包内容过大。');
      return true;
    }});
    let found=false;
    const manifests=unzip(n=>{
      if(!/(^|\/)pet\.json$/i.test(n)||n.startsWith('__MACOSX/'))return false;
      if(found)throw Error('请选择只包含一只桌宠的 ZIP。');found=true;return true;
    },393216);
    const [entry]=Object.keys(manifests);
    if(!entry)throw Error('ZIP 中缺少 pet.json。');
    const meta=JSON.parse(new TextDecoder().decode(manifests[entry]));
    const path=meta.spritesheetPath||'spritesheet.webp';
    if(typeof path!=='string'||!/^([\w .-]+\/)*[\w .-]+\.(webp|png)$/i.test(path)||path.split('/').includes('..'))throw Error('宠物图集路径无效。');
    const filename=entry.slice(0,entry.lastIndexOf('/')+1)+path;
    const bytes=unzip(n=>n===filename,maxBytes)[filename];
    if(!bytes)throw Error('找不到宠物包指定的图集。');
    const bitmap=await createImageBitmap(new Blob([bytes]));
    try{
      if(bitmap.width!==1536 || bitmap.height%208 || bitmap.height/208<9 || bitmap.height/208>16)throw Error('支持每行 8 格、9～16 行的宠物图集（每格 192×208）。');
      const rows=bitmap.height/208, atlas=canvas(W*8,H*rows), ctx=atlas.getContext('2d',{willReadFrequently:true});
      const tile=canvas(W,H), t=tile.getContext('2d',{willReadFrequently:true});
      for(let row=0;row<rows;row++){
        const cols=[];
        for(let col=0;col<8;col++){
          t.clearRect(0,0,W,H);t.drawImage(bitmap,col*192,row*208,192,208,0,0,W,H);
          const pixels=t.getImageData(0,0,W,H).data;
          if(pixels.some((v,i)=>i%4===3&&v>16))cols.push(col);
        }
        if(!cols.length && row===0)throw Error('图集缺少待机动作。');
        for(let col=0;col<8;col++){
          if(!cols.length)ctx.drawImage(atlas,col*W,0,W,H,col*W,row*H,W,H);
          else ctx.drawImage(bitmap,cols[Math.floor(col*cols.length/8)]*192,row*208,192,208,col*W,row*H,W,H);
        }
      }
      const behavior=cleanBehavior(meta,rows);
      return {...skin(meta.displayName||meta.id,atlas),rows,...(behavior?{behavior}:{})};
    }finally{bitmap.close();}
  }
  // Remove only the background connected to the border. Interior features survive.
  function subject(bmp){
    const scale=Math.min(1,184/Math.max(bmp.width,bmp.height)), w=Math.max(1,Math.round(bmp.width*scale)),h=Math.max(1,Math.round(bmp.height*scale));
    const c=canvas(w,h),ctx=c.getContext('2d');ctx.drawImage(bmp,0,0,w,h);
    const img=ctx.getImageData(0,0,w,h), p=img.data;
    const corners=[0,w-1,(h-1)*w,w*h-1], transparent=corners.filter(i=>p[i*4+3]<32).length>=2;
    if(!transparent){
      const seen=new Uint8Array(w*h),queue=[];
      const similar=i=>corners.some(j=>Math.max(...[0,1,2].map(k=>Math.abs(p[i*4+k]-p[j*4+k])))<36);
      function add(i){if(!seen[i]&&similar(i)){seen[i]=1;queue.push(i);}}
      for(let x=0;x<w;x++){add(x);add((h-1)*w+x);}
      for(let y=0;y<h;y++){add(y*w);add(y*w+w-1);}
      for(let i=0;i<queue.length;i++){
        const j=queue[i];if(j%w)add(j-1);if(j%w<w-1)add(j+1);if(j>=w)add(j-w);if(j<w*(h-1))add(j+w);
      }
      if(queue.length>w*h*.06 && queue.length<w*h*.90)for(const i of queue)p[i*4+3]=0;
      ctx.putImageData(img,0,0);
    }
    let l=w,r=-1,t=h,b=-1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(p[(y*w+x)*4+3]>24){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}
    if(r<l)throw Error('图片全透明，请选择有可见角色的图片。');
    const crop=canvas(r-l+1,b-t+1);crop.getContext('2d').drawImage(c,l,t,crop.width,crop.height,0,0,crop.width,crop.height);
    return crop;
  }
  const breeds={cat:'奶橘',dog:'柯基',bunny:'蜜桃兔'};
  let builtIn;
  async function sheet(breed){
    if(!Object.hasOwn(breeds,breed))throw Error('未知的桌宠造型。');
    const img=new Image();img.src='pet-'+breed+'.webp';await img.decode();return img;
  }
  function chibi(sheetImage,palette){
    const size=224, frames=[];
    for(let i=0;i<4;i++){
      const tile=canvas(size,size),ctx=tile.getContext('2d',{willReadFrequently:true});
      const w=sheetImage.width/2,h=sheetImage.height/2;
      ctx.drawImage(sheetImage,i%2*w,Math.floor(i/2)*h,w,h,0,0,size,size);
      const img=ctx.getImageData(0,0,size,size),p=img.data;
      if(palette){
        // Recolor the orange fur only, keeping highlights, face, outline and scarf.
        for(let j=0;j<p.length;j+=4){
          const r=p[j],g=p[j+1],b=p[j+2];
          if(r<115||r<=g||g-b<13||r-b<35)continue;
          const amount=Math.min(1,(r-b-24)/68);
          const light=(r+g+b)/3;
          for(let k=0;k<3;k++)p[j+k]=p[j+k]*(1-amount)+amount*Math.max(32,Math.min(255,palette[k]*.72+60+(light-170)*.90));
        }
        ctx.putImageData(img,0,0);
      }
      frames.push(subject(tile));
    }
    const atlas=canvas(W*8,H*9),g=atlas.getContext('2d');
    for(let row=0;row<9;row++)for(let col=0;col<8;col++){
      const running=row===1||row===2||row===7, sleeping=row===6;
      const pose=sleeping?3:row===3?1:row===4||running?2:0;
      const pic=frames[pose], a=col*Math.PI/4, wave=Math.sin(a), up=(1-Math.cos(a))/2;
      const scale=Math.min(82/pic.width,87/pic.height);
      const w=pic.width*scale,h=pic.height*scale;
      g.save();g.beginPath();g.rect(col*W,row*H,W,H);g.clip();
      g.translate(col*W+48,row*H+97-up*(running?8:row===4?6:1));
      g.rotate(wave*(running?.07:row===3?.075:sleeping?0:.015));
      g.scale(row===2?-1:1,1+wave*(sleeping?.028:row===8?.045:.015));
      g.drawImage(pic,-w/2,-h,w,h);g.restore();
    }
    return atlas;
  }
  async function builtin(breed='cat'){
    if(builtIn?.breed===breed)return builtIn;
    const asset=skin(breeds[breed],chibi(await sheet(breed)));
    builtIn={...asset,id:'builtin-'+breed,breed};return builtIn;
  }
  async function portrait(file,key,style='',model=''){
    // 密钥可以不填：主程序用首页「AI 密钥」里保存的 OpenAI 密钥
    if(file.size>maxBytes||!['image/png','image/webp','image/jpeg'].includes(file.type))throw Error('请选择 16 MB 以内的图片。');
    const bmp=await createImageBitmap(file);
    let png;
    try{
      const scale=Math.min(1,960/Math.max(bmp.width,bmp.height));
      const c=canvas(Math.max(1,Math.round(bmp.width*scale)),Math.max(1,Math.round(bmp.height*scale)));
      c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);png=c.toDataURL('image/png');
    }finally{bmp.close();}
    const result=await window.bt.generatePetPortrait(key.trim(),png,style,model);
    if(!result?.png)throw Error(result?.error||'未收到图像。');
    const img=new Image();img.src=result.png;await img.decode();
    return skin(file.name.replace(/\.[^.]+$/,'')+(style?' · 定制':' · Q版'),chibi(img));
  }
  async function photo(file,breed=''){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>maxBytes)throw Error('请选择 16 MB 以内的 PNG、JPG 或 WebP。');
    const bmp=await createImageBitmap(file);
    try{
      const sprite=subject(bmp);
      if(breed){
        const fac=new FastAverageColor();
        const palette=fac.getColor(sprite,{algorithm:'dominant'}).value;fac.destroy();
        return skin(file.name.replace(/\.[^.]+$/,'')+' · '+breeds[breed],chibi(await sheet(breed),palette));
      }
      const atlas=canvas(W*8,H*9),g=atlas.getContext('2d');
      const scale=Math.min(72/sprite.width,76/sprite.height),w=sprite.width*scale,h=sprite.height*scale;
      for(let row=0;row<9;row++)for(let col=0;col<8;col++){
        const angle=col*Math.PI/4, wave=Math.sin(angle),up=(1-Math.cos(angle))/2;
        const leap=[1,2,4,7].includes(row),sleep=row===6;
        g.save();g.translate(col*W+48+(row===1?4:row===2?-4:0)*wave,row*H+91-(leap?15:2)*up);
        g.rotate((row===3?.13:leap?.085:.025)*wave+(sleep?.13:0));
        g.scale(1+(sleep?.06:.028)*wave,(sleep?.78:1)-(row===8?.085:.035)*wave);
        g.drawImage(sprite,-w/2,-h,w,h);g.restore();
      }
      return skin(file.name.replace(/\.[^.]+$/,''),atlas);
    }finally{bmp.close();}
  }
  return {photo,portrait,builtin,breeds,pack,get,commit,list,cleanBehavior,motions:MOTIONS,removeMotion,addMotion,addAiMotion};
})();

