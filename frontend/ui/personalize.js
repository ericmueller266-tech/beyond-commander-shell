'use strict';
const CommanderAppearance = (() => {
  const key = 'cmd:appearance:v1';
  const defaults = {wallVideo:'',playVideo:false,wall:'',logo:'',accent:'',sample:'',position:50,surface:52,blur:0};
  const root = document.documentElement;
  const validImage = s => typeof s === 'string' && s.length <= 2300000 && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(s);
  const color = s => /^#[a-f0-9]{6}$/i.test(s || '') ? s : '';
// #include workspace/theme-storage.js
// #include workspace/theme-appearance.js

// #include workspace/theme-resize.js
  const WallVideo=(()=>{
    const DB='cmd-wall-video',STORE='files';
// #include workspace/wall-storage.js
    let video=null,current='',url='',want=null,battery=null,position=50,loading=null;
    let timer=null,reduce=null;
// #include workspace/wall-playback.js
// #include workspace/wall-display.js
// #include workspace/wall-import.js
    return {show,read,release};
  })();
// #include workspace/theme-import.js
// #include workspace/wall-row.js
// #include workspace/theme-editor.js
  apply(saved);
  document.addEventListener('DOMContentLoaded',()=>apply(saved),{once:true});
// #include workspace/wall-sharing.js
  return {edit,wallpaperRow,sharedWallRow,icon:()=>currentIcon||currentLogo};
})();
