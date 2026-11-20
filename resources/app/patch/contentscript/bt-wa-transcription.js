(()=>{
 'use strict';
 if(location.protocol!=='https:'||location.hostname!=='web.whatsapp.com'||window.top!==window)return;
 const entries=new Map();let scanning=false,suspended=false,scanTimer=null;
 const request=async(op,messageId)=>{const response=await chrome.runtime.sendMessage({channel:'__bt_wa_audio_v492',op,messageId});if(!response?.ok)throw Error(response?.error||'本地语音服务未连接，请确认总启动器已打开');return response.value;};
 const node=(tag,text,parent)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;parent?.append(e);return e;};
 function settings(){
  if(document.getElementById('bt-wa-transcription-settings'))return;
  const overlay=node('div'),panel=node('section',undefined,overlay);overlay.id='bt-wa-transcription-settings';overlay.dataset.trOwned='1';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','本地语音转写设置');
  node('strong','本地语音转写 · 英文',panel);node('p','自动识别语音语言并转为英文。识别在本机完成，不发送聊天消息。你发的、对方发的语音和视频都可以转。支持 25 MB、10 分钟以内的语音和视频。',panel);
  const status=node('p','正在检查组件…',panel),actions=node('div',undefined,panel),install=node('button','下载并启用本地组件',actions),cancel=node('button','取消下载',actions),close=node('button','关闭',actions);let timer,closed=false,busy=false;
  function finish(){closed=true;clearTimeout(timer);overlay.remove();document.removeEventListener('keydown',key,true);}
  function key(e){if(e.key==='Escape'){e.stopImmediatePropagation();finish();}}
  close.onclick=finish;overlay.onclick=e=>{if(e.target===overlay)finish();};document.addEventListener('keydown',key,true);document.body.append(overlay);
  async function refresh(){if(closed)return;try{const s=await request('status');if(closed)return;status.textContent=s.ready?'组件已就绪，关闭后点语音或视频下方的“转写”。':s.state==='installing'?(s.stage||'下载中')+' '+(s.percent||0)+'%':s.error||'首次启用需下载本地组件（约 260 MB）。';install.hidden=s.ready||s.state==='installing';cancel.hidden=s.state!=='installing';if(s.state==='installing')timer=setTimeout(refresh,2000);}catch(e){status.textContent=e.message;}}
  install.onclick=async()=>{if(busy)return;busy=true;install.disabled=true;try{await request('install');await refresh();}catch(e){status.textContent=e.message;}finally{busy=false;install.disabled=false;}};
  cancel.onclick=async()=>{try{await request('cancel-install');await refresh();}catch(e){status.textContent=e.message;}};refresh();
 }
 function attach(row,messageId){
  const root=node('section');root.className='bt-wa-transcription';root.dataset.trOwned='1';root.setAttribute('aria-label','语音转写英文');
  const controls=node('div',undefined,root),start=node('button','转写英文',controls),cancel=node('button','取消',controls),copy=node('button','复制英文',controls),setup=node('button','转写设置',controls),status=node('small','',root),result=node('p','',root);
  for(const b of [start,cancel,copy,setup])b.type='button';cancel.hidden=copy.hidden=result.hidden=true;status.setAttribute('aria-live','polite');
  const isVideo=!row.querySelector('audio,[data-icon^="ptt"],[data-icon^="audio"]');const label=isVideo?'转写视频':'转写英文';start.textContent=label;setup.hidden=true;
  const item={root,row,messageId,timer:null,generation:0,readGeneration:0,preparing:false,busy:false,state:'idle'};entries.set(messageId,item);row.append(root);
  function valid(visit){return root.isConnected&&row.getAttribute('data-id')===messageId&&item.generation===visit;}
  function show(value){
   if(value.messageId&&value.messageId!==messageId)throw Error('转写消息已变化，未显示其他消息的结果');
   item.state=value.state;item.busy=value.state==='working';start.textContent=value.state==='done'?'重新转写':label;setup.hidden=value.state!=='error';start.disabled=item.busy;cancel.hidden=!item.busy;status.textContent=item.busy?'本机识别中，可继续聊天…':value.state==='error'?(value.error||'识别失败，可重试'):value.state==='done'?'英文自动转写 · 请核对原音频':'';
   if(value.state==='done'){result.textContent=value.text||'';result.hidden=copy.hidden=!value.text;}
   if(item.busy&&!suspended)item.timer=setTimeout(poll,1800);
  }
  item.resume=()=>{clearTimeout(item.timer);if(item.busy&&!item.preparing)poll();};
  async function poll(){if(suspended)return;const visit=item.generation,check=++item.readGeneration;if(!valid(visit))return;try{const value=await request('read',messageId);if(valid(visit)&&check===item.readGeneration)show(value);}catch(e){if(valid(visit)&&check===item.readGeneration){status.textContent=e.message;start.disabled=false;item.busy=false;cancel.hidden=true;}}}
  start.onclick=async e=>{
   e.preventDefault();e.stopPropagation();if(item.busy)return;clearTimeout(item.timer);const visit=++item.generation;item.preparing=true;item.busy=true;start.disabled=true;status.textContent='准备语音…';
   try{if(item.state==='done'){await request('cancel',messageId);result.hidden=copy.hidden=true;result.textContent='';}else{const saved=await request('read',messageId);if(!valid(visit))return;if(['working','done'].includes(saved.state)){show(saved);return;}}
    const runtime=await request('status');if(!valid(visit))return;if(!runtime.ready){settings();setup.hidden=false;throw Error('启用本地组件后，再点一次“'+label+'”。');}
    const value=await request('start',messageId);if(valid(visit))show(value);
   }catch(error){if(valid(visit)){status.textContent=error.message;item.busy=false;start.disabled=false;cancel.hidden=true;setup.hidden=false;}}finally{item.preparing=false;}
  };
  cancel.onclick=async e=>{e.stopPropagation();clearTimeout(item.timer);const visit=++item.generation;try{await request('cancel',messageId);if(valid(visit)){item.state='idle';item.busy=false;start.disabled=false;cancel.hidden=true;status.textContent='已取消';}}catch(error){if(valid(visit)){status.textContent='取消尚未确认，继续检测：'+error.message;item.timer=setTimeout(poll,1800);}}};
  copy.onclick=async e=>{e.stopPropagation();try{await navigator.clipboard.writeText(result.textContent);status.textContent='英文已复制，不会自动发送';}catch{status.textContent='复制失败，请手动选择文字复制';}};
  setup.onclick=e=>{e.stopPropagation();settings();};
 }
 function scan(){
  scanTimer=null;scanning=false;if(suspended)return;const rows=new Map(),quote='[data-testid*="quoted"],[data-quoted-message]';
  const voice='audio,[data-icon="audio-play"],[data-icon="audio-pause"],[data-icon="ptt-play"],[data-icon="ptt-pause"],[data-icon="audio-download"],button[aria-label*="Play voice"],button[aria-label*="播放语音"]';
  // R52：视频消息（你发的、对方发的都算）；动图（GIF）不算
  const video='video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"]';
  for(const icon of document.querySelectorAll(voice+','+video)){const row=icon.closest('[data-id]'),id=row?.getAttribute('data-id');if(!id||!/^(true|false)_/.test(id)||icon.closest(quote)||row.querySelector('[data-icon="view-once-audio"],[data-icon="audio-once"],[data-icon="view-once-viewed"],[data-icon*="view-once"],[data-icon="media-gif"],[data-testid="recalled-message"]'))continue;if(icon.closest('.bt-wa-transcription'))continue;rows.set(id,row);}
  for(const [id,item]of entries)if(!item.root.isConnected||item.row.getAttribute('data-id')!==id||rows.get(id)!==item.row){
   if(item.row.isConnected&&item.row.getAttribute('data-id')===id&&!rows.has(id))request('cancel',id).catch(()=>{});
   clearTimeout(item.timer);item.generation++;item.root.remove();entries.delete(id);
  }
  for(const [id,row]of rows)if(!entries.has(id)&&!row.querySelector('.bt-wa-transcription'))attach(row,id);
 }

 const quiet=r=>{const el=r.target?.nodeType===1?r.target:r.target?.parentElement;return !!el?.closest?.('[contenteditable]:not([contenteditable="false"]),footer,header,#pane-side,#side,.bt-wa-transcription');};
 const observer=new MutationObserver(records=>{if(!suspended&&!scanning&&!document.hidden&&!records.every(quiet)){scanning=true;scanTimer=setTimeout(scan,150);}});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!suspended&&!scanning){scanning=true;scanTimer=setTimeout(scan,150);}});
 function init(){const style=node('style');style.textContent=".bt-wa-transcription{margin:5px 4px 3px;padding:7px 8px;border-top:1px solid #8b9aaa44;font:12px/1.6 system-ui;color:inherit;max-width:440px}.bt-wa-transcription>div{display:flex;gap:10px;flex-wrap:wrap}.bt-wa-transcription button{font:11px system-ui;border:0;background:transparent;color:#2789aa;cursor:pointer;padding:2px 0}.bt-wa-transcription small{display:block;white-space:normal;overflow-wrap:anywhere;opacity:.8}.bt-wa-transcription p{white-space:pre-wrap;user-select:text;overflow-wrap:anywhere;margin:7px 0 0}.bt-wa-transcription [hidden]{display:none!important}#bt-wa-transcription-settings{position:fixed;inset:0;z-index:2147483500;background:#15253688;display:grid;place-items:center;font:14px/1.8 system-ui}#bt-wa-transcription-settings section{background:#fff;color:#233047;border-radius:14px;padding:24px;max-width:500px;width:85vw;box-shadow:0 12px 50px #0003}#bt-wa-transcription-settings button{font:inherit;border:1px solid #ccd6e3;border-radius:7px;background:#f7faff;padding:6px 10px;margin:4px;cursor:pointer}\n/* Beyond 4.10 — the widget stays inside its native voice message. */\n.bt-wa-transcription{margin-top:8px;padding:8px 1px 1px;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent);font:12px/1.7 \"Segoe UI\",\"Microsoft YaHei UI\",sans-serif;max-width:440px}\n.bt-wa-transcription>div{gap:8px;align-items:center}\n.bt-wa-transcription button{font:11px/1.6 \"Segoe UI\",\"Microsoft YaHei UI\",sans-serif;border:1px solid currentColor;border-radius:6px;padding:2px 7px;background:transparent;color:inherit;opacity:.85}\n.bt-wa-transcription button:not(:disabled):hover{opacity:1;background:#8eafd51a}\n.bt-wa-transcription small{font-size:10px;line-height:1.7;opacity:.85}.bt-wa-transcription p{font-size:12px;line-height:1.75}\n.bt-wa-transcription button:focus-visible{outline:2px solid currentColor;outline-offset:2px}\n#bt-wa-transcription-settings{background:#10213d80;backdrop-filter:blur(3px)}\n#bt-wa-transcription-settings section{background:#fff;color:#172940;border:1px solid #dfe6f0;border-top:3px solid #6a9ce8;border-radius:16px;padding:24px;font:13px/1.8 \"Segoe UI\",\"Microsoft YaHei UI\",sans-serif;box-shadow:0 22px 70px #102c4833;max-height:calc(100dvh - 40px);overflow:auto}\n#bt-wa-transcription-settings button{background:#edf3fd;color:#2865d8;border:1px solid #dce6f5;border-radius:8px;font-size:12px;min-height:34px}\n@media(prefers-color-scheme:dark){#bt-wa-transcription-settings section{background:#162439;color:#edf3fd;border-color:#2b3d57}#bt-wa-transcription-settings button{background:#233a5b;color:#b5d0f5;border-color:#355073}}\n@media(prefers-reduced-motion:reduce){#bt-wa-transcription-settings{backdrop-filter:none}}\n";document.head.append(style);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-id','data-icon']});scan();}
  // R48：登录 / 注册页上什么都不装（不加按钮、样式、面板），登录进去以后再装。网站在登录页看不到任何翻译插件的痕迹
  function btSignInPage() { return document.readyState === 'loading' || /^\/(?:accounts\/(?:login|emailsignup|signup|password)|login|signup|register|checkpoint|recover|reg\/)/i.test(location.pathname) ||
      !!document.querySelector('input[type="password"]') || (location.hostname === 'web.whatsapp.com' && !document.querySelector('#side,#pane-side')); }
  function btWhenSignedIn(fn) { const go = () => (!document.body || btSignInPage()) ? setTimeout(go, 1500) : fn(); go(); }
  btWhenSignedIn(init);
  window.addEventListener('pagehide',()=>{suspended=true;observer.disconnect();clearTimeout(scanTimer);scanTimer=null;scanning=false;for(const item of entries.values()){item.readGeneration++;clearTimeout(item.timer);}});
  window.addEventListener('pageshow',()=>{if(!suspended)return;suspended=false;observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-id','data-icon']});scan();for(const item of entries.values())item.resume();});
})();
