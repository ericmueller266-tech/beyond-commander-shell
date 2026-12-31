    async function show(id,pos){
      position=pos;want=id||'';
      if(loading?.id===want)return;
      loading=null;
      if(want===current){tick();return;}
      resetProgress();
      stopWatching();
      if(url){URL.revokeObjectURL(url);url='';}
      current='';root.removeAttribute('data-wall-video');
      if(video){video.pause();video.removeAttribute('src');video.load();video.remove();video=null;}
      if(!want)return;
      const ticket=loading={id:want};let blob=null;
      // 页面恢复时读取被中断，只为仍在使用的预览重开一次只读事务。
      // 缺失的文件和持久错误保留封面，不重放写入或删除操作。
      for(let attempt=0;attempt<2&&loading===ticket;attempt++){
        try{blob=await get(ticket.id);break;}
        catch(error){if(error?.name!=='AbortError')break;}
      }
      if(loading!==ticket)return;
      loading=null;
      if(!blob)return;
      current=ticket.id;url=URL.createObjectURL(blob);startWatching();
      const v=element();if(v&&v.src!==url)v.src=url;
      tick();
    }
