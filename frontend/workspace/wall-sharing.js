  function sharedWallRow(){
    const enabled=el('input',{type:'checkbox',checked:!!saved.sharedWall,'aria-label':'全局壁纸'});
    enabled.onchange=()=>{
      const next={...saved,sharedWall:enabled.checked};
      try{persist(next);}
      catch{enabled.checked=!!saved.sharedWall;status('无法保存全局壁纸设置。','warn');return;}
      saved=next;apply(saved);
      if(saved.sharedWall&&!saved.wall)status('请先导入壁纸，导入后会自动应用到所有内嵌窗口。','info');
    };
    return el('label',{class:'setrow'},el('b',{text:'全局壁纸'}),enabled,
      el('small',{text:'内嵌浏览器和 Signal 桌面端透出同一张壁纸。视频随首页播放，可在个性化中调节窗口不透明度。'}));
  }
