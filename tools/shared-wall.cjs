const fs = require('node:fs');
const path = require('node:path');

module.exports = function sharedWall(ui) {
  function change(name, marker, fn) {
    const file = path.join(ui, name);
    let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
    if (text.includes(marker)) return;
    fn((from,to) => {
      if (text.split(from).length !== 2) throw Error(name+' shared wall layout changed: '+from);
      text = text.replace(from,to);
    });
    fs.writeFileSync(file,text);
  }
  change('app.js','CommanderAppearance.sharedWallRow()',replace=>{
    replace("[KEEP, ...[ ['en', '英语']", "$&, ['zh-CN', '中文（须翻译核对）'], ['yue', '粤语（香港）']");
    replace("'壁纸主题': 'look',", "$& '全局壁纸': 'look',");
    replace('CommanderAppearance.wallpaperRow(),', '$&\n      CommanderAppearance.sharedWallRow(),');
  });
  change('personalize.js','data-shared-wall', replace=>{
    replace('  return {edit,wallpaperRow};',`  function sharedWallRow(){
    const enabled=el('input',{type:'checkbox',checked:!!saved.sharedWall,'aria-label':'全局壁纸'});
    enabled.onchange=()=>{
      const next={...saved,sharedWall:enabled.checked};
      try{localStorage.setItem(key,JSON.stringify(next));}
      catch{enabled.checked=!!saved.sharedWall;status('无法保存全局壁纸设置。','warn');return;}
      saved=next;apply(saved);
      if(saved.sharedWall&&!saved.wall)status('请先导入壁纸，导入后会自动应用到所有内嵌窗口。','info');
    };
    return el('label',{class:'setrow'},el('b',{text:'全局壁纸'}),enabled,
      el('small',{text:'内嵌浏览器和 Signal 桌面端透出同一张壁纸。视频随首页播放，可在个性化中调节窗口不透明度。'}));
  }
  return {edit,wallpaperRow,sharedWallRow};`);
    replace('  let currentAsset=',`  window.bt?.on?.('petOff',()=>{
    try{const next={...saved,pet:false};localStorage.setItem(key,JSON.stringify(next));saved=next;updatePet(next);}
    catch{status('未能保存关闭桌宠设置。','warn');}
  });
$&`);
    replace('p.pet=value.pet===true;',`p.sharedWall=value.sharedWall===true;
    p.windowOpacity=Number.isFinite(value.windowOpacity)?Math.max(65,Math.min(95,value.windowOpacity)):82;
    p.pet=value.pet===true;`);
    replace("root.toggleAttribute('data-wallpaper',!!p.wall);","$& root.toggleAttribute('data-shared-wall',!!p.wall&&!!p.sharedWall);");
    replace('if(!box.width||!box.height)return;', 'if(frame&&!p.sharedWall&&(!box.width||!box.height))return;');
    replace('const geometry=[p.surface,','const geometry=p.sharedWall||!frame?[p.surface,1,1,0,0,1]:[p.surface,');
    replace("const tag=frame?geometry.join(','):'clear';",`const global=!!frame&&!!p.sharedWall;
        const tag=global?'glass:'+p.windowOpacity:frame?geometry.join(','):'clear';`);
    replace('signalWallpaper(frame,...geometry)',"signalWallpaper(global?'':frame,...geometry,global,p.windowOpacity)");
    replace("slider('面板不透明度','surface',32,88)",`$&,
          label('全局壁纸',el('input',{type:'checkbox',checked:!!draft.sharedWall,onchange:e=>{
            draft.sharedWall=e.target.checked;apply(draft);draw();
          }})),
          el('p',{class:'muted',text:'内嵌浏览器和 Signal 桌面端共用一张壁纸。窗口越透明，文字和图片也越淡。释放后恢复原样。'}),
          ...(draft.sharedWall?[slider('窗口不透明度','windowOpacity',65,95)]:[])`);
  });
  change('personalize.css','[data-shared-wall]',replace=>{
    replace('/* Both surfaces use the same sharp frame. */',`$&
:root[data-wallpaper][data-shared-wall] body #host { background:transparent !important; }`);
  });
  // The popup starts at 280x320. Report the full content height, then let
  // the native window clamp it to this monitor's usable area in physical px.
  change('menu.js','m.scrollHeight',replace=>{
    replace('menuApi.size(Math.ceil(r.width), Math.ceil(r.height));',`const m=root.firstElementChild;
    menuApi.size(Math.ceil(r.width), Math.ceil(r.height+(m?Math.max(0,m.scrollHeight-m.clientHeight):0)));`);
  });
  change('menu.css','overscroll-behavior',replace=>{
    replace('max-height: none; overflow: visible;',`box-sizing:border-box; max-height:calc(100vh - 28px); overflow-x:hidden; overflow-y:auto;
    overscroll-behavior:contain; scrollbar-width:thin;`);
  });
};
