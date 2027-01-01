  // Reopening settings creates a different picker while an earlier decode
  // may still be running. All pickers share the saved wallpaper.
  let wallSelection=0;
  function wallpaperRow(){
    const picker=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp,video/mp4,video/webm'});
    picker.onchange=async()=>{
      const file=picker.files[0];if(!file)return;
      const ticket=++wallSelection,created=new Set();
      let committed=false;
      try{const {src,sample,video,note}=await readWall(file);
        if(video)created.add(video);
        if(ticket!==wallSelection)return;
        const next={...saved,wall:src,sample,accent:'',wallVideo:video,playVideo:!!video};
        persist(next);saved=next;committed=true;apply(saved);
        status(note||(video?'动态壁纸已应用，切换窗口时继续播放。':'壁纸主题已应用。'),note?'warn':'info');
      }catch(e){if(ticket===wallSelection)status(e.message,'warn');}
      finally{if(ticket===wallSelection)picker.value='';await WallVideo.release(created,committed);}
    };
    return el('div',{class:'setrow'},el('b',{text:'壁纸主题'}),el('span',{},picker,btn('导入壁纸（图片或视频）',()=>picker.click())));
  }
