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
