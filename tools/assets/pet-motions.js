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
