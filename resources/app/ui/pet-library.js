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
    },65536);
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
      if(bitmap.width!==1536 || ![1872,2288].includes(bitmap.height))throw Error('支持 8×9 或 8×11 的标准 Codex 宠物图集。');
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
      return skin(meta.displayName||meta.id,atlas);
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
  async function portrait(file,key){
    if(!key.trim())throw Error('请输入自己的 OpenAI API 密钥。');
    if(file.size>maxBytes||!['image/png','image/webp','image/jpeg'].includes(file.type))throw Error('请选择 16 MB 以内的图片。');
    const bmp=await createImageBitmap(file);
    let png;
    try{
      const scale=Math.min(1,960/Math.max(bmp.width,bmp.height));
      const c=canvas(Math.max(1,Math.round(bmp.width*scale)),Math.max(1,Math.round(bmp.height*scale)));
      c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);png=c.toDataURL('image/png');
    }finally{bmp.close();}
    const result=await window.bt.generatePetPortrait(key.trim(),png);
    if(!result?.png)throw Error(result?.error||'未收到图像。');
    const img=new Image();img.src=result.png;await img.decode();
    return skin(file.name.replace(/\.[^.]+$/,'')+' · Q版',chibi(img));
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
  return {photo,portrait,builtin,breeds,pack,get,commit,list};
})();

