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
  // Build an articulated character from the subject palette. Eyes, ears, paws
  // and tail move independently so a photograph can also become an illustrated pet.
  function illustrated(sprite){
    const fac=new FastAverageColor();
    const fur=fac.getColor(sprite,{algorithm:'dominant'}).hex;
    const rgb=fac.getColor(sprite,{algorithm:'sqrt'}).value;
    fac.destroy();
    const mix=(light,weight)=>'rgb('+rgb.slice(0,3).map((c,i)=>Math.round(c*(1-weight)+light[i]*weight)).join(',')+')';
    const belly=mix([255,245,226],.78), ink=mix([35,27,39],.82), stripe=mix([68,42,48],.36);
    const atlas=canvas(W*8,H*9),g=atlas.getContext('2d');
    function oval(x,y,rx,ry,color){g.fillStyle=color;g.beginPath();g.ellipse(x,y,rx,ry,0,0,Math.PI*2);g.fill();}
    function curve(color,width,x,y,x1,y1,x2,y2,x3,y3){
      g.strokeStyle=color;g.lineWidth=width;g.lineCap='round';g.beginPath();g.moveTo(x,y);g.bezierCurveTo(x1,y1,x2,y2,x3,y3);g.stroke();
    }
    function ear(x,flip,twitch){
      g.save();g.translate(x,24);g.scale(flip,1);g.rotate(twitch);
      g.fillStyle=fur;g.beginPath();g.moveTo(-11,6);g.quadraticCurveTo(-13,-22,-8,-20);g.lineTo(10,0);g.fill();
      g.fillStyle='#efa4a7';g.beginPath();g.moveTo(-7,0);g.lineTo(-8,-13);g.lineTo(2,-2);g.fill();g.restore();
    }
    for(let row=0;row<9;row++)for(let col=0;col<8;col++){
      const t=col*Math.PI/4, w=Math.sin(t), swing=Math.cos(t), stride=[1,2,7].includes(row);
      const sleep=row===6, leap=row===4, pat=row===3, nibble=row===8;
      g.save();g.translate(col*W,row*H);
      oval(48,93,26-(leap?4*(1-swing):0),3,'rgba(28,32,48,.12)');
      g.translate(0,-(leap?7:stride?2:1)*(1-swing)+(sleep?5:0));
      if(row===2){g.translate(W,0);g.scale(-1,1);}
      curve(stripe,9,59,77,84,90,90,64+w*6,79+w*4,57);
      oval(48,71,24,20,fur);oval(47,76,15,12,belly);
      oval(34+3*(stride?w:0),88,11,5.5,belly);oval(61-3*(stride?w:0),87,10,5.5,belly);
      g.save();g.translate(48,41+(nibble?3*w:0));g.rotate((pat?.10:.037)*w);g.scale(1,sleep?.83:1);g.translate(-48,-41);
      ear(28,1,.06*w);ear(68,-1,-.06*w);
      oval(48,41,32,23,fur);oval(48,51,18,10,belly);
      for(const x of [39,48,57])curve(stripe,2.5,x,21,x,24,x+1,25,x+1,27);
      for(const x of [33,62]){
        if(sleep||pat||col===7)curve(ink,2.5,x-4,40,x-2,43,x+2,43,x+4,40);
        else{oval(x,40,3.2,4.6,ink);oval(x-.8,38.7,.9,1,'white');}
      }
      oval(48,48,3.8,2.4,'#cc848a');
      curve(ink,1.6,48,50,48,54,45,55,43,53);
      curve(ink,1.6,48,50,48,54,51,55,53,53);
      g.restore();
      if(pat)oval(68,67-8*(1-swing),7,8,belly);
      g.restore();
    }
    return atlas;
  }
  async function photo(file,cartoon=false){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>maxBytes)throw Error('请选择 16 MB 以内的 PNG、JPG 或 WebP。');
    const bmp=await createImageBitmap(file);
    try{
      const sprite=subject(bmp);
      if(cartoon)return skin(file.name.replace(/\.[^.]+$/,'')+' · 小猫',illustrated(sprite));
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
  return {photo,cartoon:file=>photo(file,true),pack,get,commit,list};
})();

