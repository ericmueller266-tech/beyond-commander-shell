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
