    function startWatching(){
      reduce=matchMedia('(prefers-reduced-motion: reduce)');
      reduce.addEventListener?.('change',tick);
      document.addEventListener('visibilitychange',tick);
      window.addEventListener('commander-comfort',tick);
      const watch=timer=setInterval(()=>{if(!document.hidden&&root.dataset.comfort!=='eco')tick();},1500);
      navigator.getBattery?.().then(b=>{
        if(watch!==timer)return;
        battery=b;b.addEventListener('chargingchange',tick);tick();
      }).catch(()=>{});
    }
    function stopWatching(){
      if(timer===null)return;
      clearInterval(timer);timer=null;
      battery?.removeEventListener?.('chargingchange',tick);battery=null;
      reduce.removeEventListener?.('change',tick);reduce=null;
      document.removeEventListener('visibilitychange',tick);
      window.removeEventListener('commander-comfort',tick);
    }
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
      if(!url)return;
      const v=element();if(!v)return;
      v.style.objectPosition='50% '+position+'%';
      if(playable()){
        if(stalled(v))return;
        if(v.paused){const src=url;v.play().catch(()=>{if(src===url&&v.paused)root.removeAttribute('data-wall-video');});}
        else if(v.readyState>=2)root.setAttribute('data-wall-video','');
      }
      else{resetProgress();if(!v.paused)v.pause();if(!current)root.removeAttribute('data-wall-video');}
    }
