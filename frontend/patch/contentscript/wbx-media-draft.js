(()=>{
 'use strict';
 let dismiss,clearAttachment;
 globalThis.closeBeyondMediaDraft=()=>dismiss?.();
 function node(tag,text,parent){const el=document.createElement(tag);if(text!==null)el.textContent=text;parent?.append(el);return el;}
 // 照片式片段选择（和 Signal 的同一份，见 tools/signal-media-clip.cjs）
 function mediaTrimmer(video, limits) {
  // 照片式片段选择（和 Windows「照片」里裁剪视频一样）：缩略图时间轴、两个拖柄、选中段高亮、播放头，只循环播放选中的部分。
  // 整个函数会被原样抄进 Signal 网页桥和其他网站的 18 禁抽屉里，所以用到的东西（包括样式）都写在函数里面。
  const d = document;
  const mk = (tag, cls, parent) => { const e = d.createElement(tag); if (cls) e.className = cls; if (parent) parent.append(e); return e; };
  const wrap = mk('div', 'adult-clip'); wrap.hidden = true;
  mk('style', null, wrap).textContent = `
.adult-clip{display:grid;gap:8px;padding:10px 0 2px;font:12px/1.4 system-ui,"Microsoft YaHei UI",sans-serif;color:inherit;user-select:none;-webkit-user-select:none}
.adult-clip[hidden]{display:none}
.adult-clip-bar{display:grid;grid-template-columns:36px minmax(0,1fr);gap:10px;align-items:center}
.adult-clip-play{width:36px;height:36px;border-radius:50%;border:0;display:grid;place-items:center;cursor:pointer;color:#fff;background:#2f6fed;box-shadow:0 4px 12px -4px rgba(47,111,237,.7);padding:0}
.adult-clip-play:hover{background:#255fd6}.adult-clip-play svg{width:16px;height:16px;fill:currentColor}
.adult-clip-track{position:relative;height:54px;border-radius:10px;background:#0e1320;cursor:pointer;touch-action:none;overflow:visible}
.adult-clip-strip{position:absolute;inset:0;width:100%;height:100%;border-radius:10px;display:block;opacity:.95}
.adult-clip-dim{position:absolute;top:0;bottom:0;background:rgba(8,11,20,.62);pointer-events:none}
.adult-clip-dim.l{left:0;border-radius:10px 0 0 10px}.adult-clip-dim.r{right:0;border-radius:0 10px 10px 0}
.adult-clip-sel{position:absolute;top:-3px;bottom:-3px;border:3px solid #2f6fed;border-left-width:0;border-right-width:0;box-sizing:border-box;cursor:grab;box-shadow:0 0 0 1px rgba(255,255,255,.25)}
.adult-clip-sel:active{cursor:grabbing}
.adult-clip-h{position:absolute;top:-3px;bottom:-3px;width:14px;background:#2f6fed;cursor:ew-resize;display:grid;place-items:center;outline:none}
.adult-clip-h.s{left:-14px;border-radius:8px 0 0 8px}.adult-clip-h.e{right:-14px;border-radius:0 8px 8px 0}
.adult-clip-h::after{content:"";width:2px;height:18px;border-radius:2px;background:rgba(255,255,255,.9)}
.adult-clip-h:focus-visible{box-shadow:0 0 0 3px rgba(47,111,237,.45)}
.adult-clip-head{position:absolute;top:-6px;bottom:-6px;width:3px;margin-left:-1.5px;border-radius:2px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.35),0 1px 4px rgba(0,0,0,.4);pointer-events:none}
.adult-clip-info{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;padding-left:46px;opacity:.85}
.adult-clip-info .m{text-align:center;font-weight:600}.adult-clip-info .e{text-align:right}
.adult-clip-info b{font-variant-numeric:tabular-nums;font-weight:600}
.adult-clip-over .m{color:#e5484d}
`;
  const bar = mk('div', 'adult-clip-bar', wrap);
  const play = mk('button', 'adult-clip-play', bar); play.type = 'button';
  const track = mk('div', 'adult-clip-track', bar);
  const strip = mk('canvas', 'adult-clip-strip', track);
  const dimL = mk('div', 'adult-clip-dim l', track), dimR = mk('div', 'adult-clip-dim r', track);
  const sel = mk('div', 'adult-clip-sel', track);
  const hs = mk('div', 'adult-clip-h s', sel), he = mk('div', 'adult-clip-h e', sel);
  const head = mk('div', 'adult-clip-head', track);
  const info = mk('div', 'adult-clip-info', wrap);
  const left = mk('span', 's', info), mid = mk('span', 'm', info), right = mk('span', 'e', info);
  const label = mid; label.className = 'm adult-clip-label';
  for (const [h, name] of [[hs, '片段起点'], [he, '片段终点']]) { h.tabIndex = 0; h.setAttribute('role', 'slider'); h.setAttribute('aria-label', name); h.setAttribute('aria-valuemin', '0'); }
  const ICON = { play: 'M8 5.5v13l11-6.5z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z' };
  const setIcon = k => { play.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON[k] + '"/></svg>'; play.setAttribute('aria-label', k === 'play' ? '播放' : '暂停'); };
  setIcon('play');
  let duration = 0, a = 0, b = 0, ready = false;
  const MIN = 0.5;
  const r1 = v => Math.round(v * 10) / 10;
  const fmt = v => { v = Math.max(0, r1(v)); const m = Math.floor(v / 60), s = v - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
  const pct = v => (duration ? v / duration * 100 : 0) + '%';
  const paint = () => {
    dimL.style.width = pct(a); dimR.style.width = pct(duration - b);
    sel.style.left = pct(a); sel.style.width = pct(b - a);
    hs.setAttribute('aria-valuemax', String(r1(duration))); he.setAttribute('aria-valuemax', String(r1(duration)));
    hs.setAttribute('aria-valuenow', String(r1(a))); he.setAttribute('aria-valuenow', String(r1(b)));
    hs.setAttribute('aria-valuetext', fmt(a)); he.setAttribute('aria-valuetext', fmt(b));
    const len = b - a, over = len > limits.gif + 0.01;
    left.innerHTML = ''; left.append('起点 ', Object.assign(d.createElement('b'), { textContent: fmt(a) }));
    right.innerHTML = ''; right.append('终点 ', Object.assign(d.createElement('b'), { textContent: fmt(b) }));
    mid.textContent = '已选 ' + r1(len).toFixed(1) + ' 秒' + (over ? ' · GIF 最长 ' + limits.gif + ' 秒' : '');
    info.classList.toggle('adult-clip-over', over); wrap.classList.toggle('adult-clip-over', over);
    paintHead();
  };
  const paintHead = () => { if (duration) head.style.left = pct(Math.min(duration, Math.max(0, +video.currentTime || 0))); };
  const seek = t => { try { video.currentTime = t; } catch {} paintHead(); };
  const set = (s, e, which) => {
    s = Math.max(0, Math.min(s, duration)); e = Math.max(0, Math.min(e, duration));
    if (e - s < MIN) { if (which === 's') s = Math.max(0, e - MIN); else e = Math.min(duration, s + MIN); }
    a = r1(s); b = r1(e); paint();
  };
  const loop = () => { if (!ready) return; const t = +video.currentTime || 0; if (t >= b - 0.02 || t < a - 0.3) seek(a); else paintHead(); };
  // 拖动：拖柄改起点 / 终点；拖中间平移整段；点空白处跳到那里（落在选中范围里）
  let drag = null;
  const timeAt = x => { const r = track.getBoundingClientRect(); return r.width ? Math.max(0, Math.min(1, (x - r.left) / r.width)) * duration : 0; };
  track.addEventListener('pointerdown', ev => {
    if (!ready || ev.button > 0) return;
    ev.preventDefault();
    const kind = ev.target === hs ? 's' : ev.target === he ? 'e' : ev.target === sel ? 'move' : 'seek';
    const wasPlaying = typeof video.paused === 'boolean' && !video.paused;
    drag = { kind, x0: ev.clientX, t0: timeAt(ev.clientX), a0: a, b0: b, wasPlaying };
    if (kind !== 'seek' && wasPlaying) try { video.pause(); } catch {}
    try { track.setPointerCapture(ev.pointerId); } catch {}
    if (kind === 'seek') seek(Math.max(a, Math.min(b - 0.05, drag.t0)));
    (kind === 's' ? hs : kind === 'e' ? he : null)?.focus?.();
  });
  track.addEventListener('pointermove', ev => {
    if (!drag) return;
    const t = timeAt(ev.clientX), dt = t - drag.t0;
    if (drag.kind === 's') { set(drag.a0 + dt, b, 's'); seek(a); }
    else if (drag.kind === 'e') { set(a, drag.b0 + dt, 'e'); seek(Math.max(a, b - 0.05)); }
    else if (drag.kind === 'move') { const len = drag.b0 - drag.a0; const s = Math.max(0, Math.min(duration - len, drag.a0 + dt)); a = r1(s); b = r1(s + len); paint(); seek(a); }
    else seek(Math.max(a, Math.min(b - 0.05, t)));
  });
  const end = () => { if (!drag) return; const was = drag.wasPlaying, kind = drag.kind; drag = null; if (kind !== 'seek') seek(a); if (was) try { const p = video.play(); p?.catch?.(() => {}); } catch {} };
  track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
  // 键盘：左右键 0.1 秒，按住 Shift 1 秒
  for (const [h, which] of [[hs, 's'], [he, 'e']]) h.addEventListener('keydown', ev => {
    const step = (ev.shiftKey ? 1 : 0.1) * (ev.key === 'ArrowLeft' || ev.key === 'ArrowDown' ? -1 : ev.key === 'ArrowRight' || ev.key === 'ArrowUp' ? 1 : 0);
    if (!step) return; ev.preventDefault();
    if (which === 's') { set(a + step, b, 's'); seek(a); } else { set(a, b + step, 'e'); seek(Math.max(a, b - 0.05)); }
  });
  play.addEventListener('click', () => { try { if (video.paused) { if ((+video.currentTime || 0) < a || video.currentTime >= b - 0.05) seek(a); video.play()?.catch?.(() => {}); } else video.pause(); } catch {} });
  video.addEventListener('play', () => setIcon('pause')); video.addEventListener('pause', () => setIcon('play'));
  video.addEventListener('timeupdate', loop);
  video.addEventListener('seeked', paintHead);   // 真视频跳转是异步的：跳完再把播放头放到位
  let raf = 0; const tick = () => { raf = 0; if (!wrap.isConnected && ready) return; loop(); if (typeof video.paused === 'boolean' && !video.paused && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); };
  video.addEventListener('play', () => { if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick); });
  // 时间轴缩略图：另开一个静音的同源视频逐帧截图（取不到就只显示深色底）
  async function thumbs() {
    if (typeof HTMLVideoElement === 'undefined' || !(video instanceof HTMLVideoElement)) return;
    const src = video.currentSrc || video.src; if (!src) return;
    await new Promise(r => requestAnimationFrame(() => r()));
    const w = track.clientWidth, h = track.clientHeight; if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    strip.width = Math.round(w * dpr); strip.height = Math.round(h * dpr);
    const g = strip.getContext('2d'); if (!g) return;
    const v = d.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true; v.crossOrigin = video.crossOrigin; v.src = src;
    try {
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = no; setTimeout(no, 8000); });
      const ratio = (v.videoWidth / v.videoHeight) || 1.6, n = Math.max(3, Math.min(14, Math.round(w / (h * ratio))));
      const cw = strip.width / n;
      for (let i = 0; i < n; i++) {
        if (!wrap.isConnected) break;
        await new Promise((ok, no) => { v.onseeked = ok; v.onerror = no; v.currentTime = Math.min(duration - 0.05, (i + 0.5) * duration / n); setTimeout(ok, 1500); });
        const sw = v.videoWidth, sh = v.videoHeight, want = cw / strip.height;
        let sx = 0, sy = 0, cwid = sw, chei = sh;
        if (sw / sh > want) { cwid = sh * want; sx = (sw - cwid) / 2; } else { chei = sw / want; sy = (sh - chei) / 2; }
        g.drawImage(v, sx, sy, cwid, chei, Math.round(i * cw), 0, Math.ceil(cw), strip.height);
      }
    } catch {}
    finally { v.removeAttribute('src'); try { v.load(); } catch {} }
  }
  const start = () => {
    duration = +video.duration;
    if (!Number.isFinite(duration) || duration < 1) return;
    a = 0; b = r1(Math.min(duration, limits.gif)); ready = true; wrap.hidden = false; paint();
    if (typeof video.paused === 'boolean' && !video.paused) setIcon('pause');
    thumbs();
  };
  if (video.readyState >= 1) start(); else video.addEventListener('loadedmetadata', start, { once: true });
  return {
    node: wrap,
    set(s, e) { set(s, e); seek(a); },
    clip(format) {
      if (!ready) return null;
      const limit = format === 'gif' ? limits.gif : limits.video;
      if (b - a > limit + 0.01) throw Error(format === 'gif' ? 'GIF 最长 ' + limits.gif + ' 秒，请把片段缩短一些' : '视频片段最长 ' + limits.video + ' 秒');
      if (a <= 0.05 && b >= duration - 0.05) return null;   // 整段：不裁
      return { start: a, end: b };
    },
  };
}
 function button(parent,label,fn){const b=node('button',label,parent);b.type='button';b.onclick=fn;return b;}
 function whatsAppDraftTarget(){
   const main=document.querySelector('#main')||document.querySelector('[role="main"]');
   if(!main)return null;
   const fields=[...main.querySelectorAll('footer [contenteditable="true"],[data-testid="conversation-compose-box-input"][contenteditable="true"]')].filter(el=>
     !el.closest('[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],[data-tr-owned]')&&
     !el.parentElement?.closest('[contenteditable="true"]')&&el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
   if(fields.length!==1)return null;
   const header=main.querySelector('header');
   const title=header?.querySelector('[data-testid="conversation-info-header-chat-title"]');
   const raw=(title?.textContent||header?.querySelector('span[title]')?.title||'').trim();
   const digits=raw.replace(/\s*[(（](?:you|你|您|自己)[)）]$/i,'').replace(/[ ()\u00a0.-]/g,'');
   const phone=/^\+[1-9]\d{5,14}$/.test(digits)?digits.slice(1):'';
   const ids=[...main.querySelectorAll('[data-id]')].slice(-40).map(n=>n.dataset.id);
   const links=[...(header?.querySelectorAll('a[href]')||[])].map(a=>a.href);
   const peer=globalThis.BTContactKey?.fromEvidence(ids,links)||'';
   const peerPhone=/^wa:(\d+)@c\.us$/.exec(peer)?.[1]||'';
   if(phone&&peerPhone&&phone!==peerPhone)return null;
   // New WhatsApp builds expose message IDs without a chat ID for saved contacts.
   // Use only outer message containers and confirm the selected row against the chat header.
   const anchors=new Set();
   let selected=null;
   if(!peer&&!phone){
     const rows=document.querySelectorAll('#pane-side [aria-selected="true"]');
     selected=rows.length===1?rows[0]:null;
     if(!raw||!selected||selected.querySelector('span[title]')?.title?.trim()!==raw)return null;
     for(const msg of main.querySelectorAll('[data-id][data-testid^="conv-msg-"]')){
       const id=msg.dataset.id;
       if(/^[0-9a-f]{16,64}$/i.test(id)&&msg.dataset.testid==='conv-msg-'+id&&!msg.parentElement?.closest('[data-testid^="conv-msg-"]'))anchors.add(id);
     }
     if(!anchors.size)return null;
   }
   return {el:fields[0],peer,phone:peerPhone||phone,raw,selected,anchors};
 }
 function bindWhatsAppDraft(){
   const opened=whatsAppDraftTarget();
   return ()=>{
     if(!opened)return null;
     const live=whatsAppDraftTarget();
     if(!live||(opened.peer&&live.peer&&opened.peer!==live.peer)||(opened.phone&&live.phone&&opened.phone!==live.phone))return null;
     if((opened.peer&&opened.peer===live.peer)||(opened.phone&&opened.phone===live.phone))return live.el;
     if(opened.raw!==live.raw||!opened.anchors.size||!live.anchors.size)return null;
     let matches=0;
     for(const id of opened.anchors)if(live.anchors.has(id))matches++;
     // A second independent anchor allows a rerender. A single message also needs the original row.
     return matches>=2||(matches===1&&opened.selected===live.selected)?live.el:null;
   };
 }
 function decode(data){
   if(!data?.base64||data.base64.length>34952536)throw Error('文件无效或超过 25 MB');
   const parts=[];
   for(let offset=0;offset<data.base64.length;offset+=65536){
     const chunk=atob(data.base64.slice(offset,offset+65536)),bytes=new Uint8Array(chunk.length);
     for(let i=0;i<chunk.length;i++)bytes[i]=chunk.charCodeAt(i);
     parts.push(bytes);
   }
   return new Blob(parts,{type:data.contentType});
 }
 function nativeDraftEvidence(main,file) {
   const regions=[main,...document.querySelectorAll('[role="dialog"],[data-testid="drawer-middle"]')];
   const evidence=new Set();
   for(const region of regions){
     if(!region || region.closest('#ct-ui,[data-tr-owned]'))continue;
     const visible=n=>n.getClientRects().length&&!n.closest('#ct-ui,[data-tr-owned],[hidden],[aria-hidden="true"],.message-in,.message-out,[data-testid^="conv-msg-"]');
     const send=[...region.querySelectorAll('[role="button"][aria-label^="Send "],button[aria-label^="Send "],button[aria-label^="发送"],button[aria-label="Send"],button[aria-label="发送"],[role="button"][aria-label="Send"],[data-icon="send"],[data-icon="wds-ic-send-filled"],[data-testid="send"]')].find(n=>visible(n)&&!n.closest('footer'));
     if(!send)continue;
     if(file.type==='image/gif'){
       for(const n of region.querySelectorAll('span,div[title],p'))if(visible(n)&&n.childElementCount===0&&(n.textContent.trim()===file.name||n.title===file.name))evidence.add(n);
     }else{
       for(const n of region.querySelectorAll('video'))if(visible(n)&&/^(blob:|data:video\/)/.test(n.currentSrc||n.src||n.querySelector('source')?.src||''))evidence.add(n);
     }
   }
   return evidence;
 }
 async function attachWhatsApp(file,options){
   const {current,resolveEditor}=options;
   const editor=resolveEditor(),main=editor?.closest('#main,[role="main"]'),footer=editor?.closest('footer');
   if(!main||!footer||!current())throw Error('原聊天输入框或发送保护尚未就绪，请重新打开媒体栏。');
   const documentFile=file.type==='image/gif', before=nativeDraftEvidence(main,file);
   if(before.size)throw Error('请先处理当前的 WhatsApp 附件草稿。');
   const transfer=new DataTransfer();transfer.items.add(file);
   const buttonLabel=n=>[n.getAttribute('aria-label'),n.getAttribute('title'),n.getAttribute('data-testid'),n.getAttribute('data-icon'),n.textContent].filter(Boolean).join(' ').trim();
   // 中文版 WhatsApp 的“+”标签是“附加”，图标名也会换（plus-rounded / wds-ic-plus…），只要沾边就算
   const isAttach=n=>{const label=buttonLabel(n);return /(attach|attachment|clip|paperclip|media|photo|file|plus|附件|附加|添加|加号|媒体|照片|文件|相片|파일|adjuntar|pièce jointe)/i.test(label)||!!n.querySelector?.('[data-icon*="clip" i],[data-icon*="plus" i],[data-icon*="attach" i],[data-testid*="attach" i],[data-testid*="media" i]');};
   const notAttach=n=>/(emoji|sticker|gif|voice|ptt|mic|send|表情|贴纸|语音|发送|录音)/i.test(buttonLabel(n)+' '+[...(n.querySelectorAll?.('[data-icon]')||[])].map(x=>x.getAttribute('data-icon')).join(' '));
   const visibleNode=n=>typeof n.getClientRects==='function'&&n.getClientRects().length;
   const findAttach=()=>{
     const roots=[footer,main,...document.querySelectorAll('[role="dialog"],[data-testid*="drawer" i]')].filter(Boolean);
     for(const root of roots){if(typeof root.querySelectorAll!=='function')continue;const found=[...root.querySelectorAll('button,[role="button"],[data-icon],[data-testid]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&isAttach(n));if(found)return found;}
     const any=[...document.querySelectorAll('button,[role="button"],[data-icon],[data-testid]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&isAttach(n));
     if(any)return any;
     // 认不出标签：取输入栏里第一个不是表情 / 贴纸 / 语音 / 发送的按钮（WhatsApp 的“+”排第一）。点错也只会打不开下面要核对的菜单
     return [...footer.querySelectorAll('button,[role="button"]')].find(n=>visibleNode(n)&&!n.disabled&&!n.closest?.('[data-tr-owned]')&&!notAttach(n));
   };
   let attachButton=findAttach();
   for(let n=0;!attachButton&&n<20;n++){await new Promise(r=>setTimeout(r,100));attachButton=findAttach();}
   if(!attachButton)throw Error('未找到 WhatsApp 的附件菜单，请确认当前聊天已加载后重试。');
   const menuItem=()=>[...document.querySelectorAll('[role="menuitem"]')].find(n=>{
     const label=(n.getAttribute('aria-label')||n.textContent).trim();
     return !n.closest('#ct-ui')&&n.getClientRects().length&&(documentFile?/^(Document|文档|文件)$/i:/^(Photos? (?:&|and) videos?|照片和视频|相片和影片|照片和影片)$/i).test(label);
   });
   if(!menuItem())attachButton.click();
   for(let n=0;n<12&&!menuItem();n++)await new Promise(r=>setTimeout(r,70));
   const item=menuItem();
   if(!item||!current())throw Error('未能确认原聊天的附件菜单，请重新选择附件。');
   // WhatsApp creates its file input in a portal when the menu item is clicked.
   // Capture only that synchronous chooser, then let its own change handler build the draft.
   let target=null;
   function capture(e){
     const field=e.target;
     if(!(field instanceof HTMLInputElement)||field.type!=='file')return;
     e.preventDefault();
     const accepts=field.accept.toLowerCase().split(',').map(s=>s.trim());
     if(!field.disabled&&!field.hasAttribute('capture')&&(documentFile?accepts.some(v=>['*','*/*',''].includes(v)):accepts.some(v=>v==='video/*'||v===file.type)))target=field;
   }
   document.addEventListener('click',capture,true);
   try{item.click();}finally{document.removeEventListener('click',capture,true);}
   if(!target||!current())throw Error('网页未打开所选类型的附件入口。');
   target.files=transfer.files;target.dispatchEvent(new Event('change',{bubbles:true}));
   const deadline=Date.now()+6000;
   while(Date.now()<deadline){
     if(options.cancelled?.())throw Error('附件预览已关闭');
     if(main.isConnected&&[...nativeDraftEvidence(main,file)].some(el=>!before.has(el)))return documentFile?'GIF 原文件已加入 WhatsApp 文档草稿':'视频已加入 WhatsApp 附件草稿';
     await new Promise(r=>setTimeout(r,150));
   }
   throw Error('未检测到 WhatsApp 的附件预览。请核对当前草稿后再试。');
 }
 // 所有接入的网站（WhatsApp 另有专门流程）：把文件交给网页自己的附件入口，像手动选了文件一样出现在输入框上方的附件预览里。
 // 依次试：输入框附近的文件选择框 → 粘贴进输入框 → 拖放到聊天区；每一步都确认附件预览真的出现了才算成功。
 const blobMedia=()=>new Set(document.querySelectorAll('img[src^="blob:"],video[src^="blob:"],video source[src^="blob:"],[style*="blob:"]'));
 const ownUi=n=>!!n.closest?.('#ct-ui,[data-tr-owned],.bt-file-chip');
 async function previewAppeared(before,cancelled,ms=3500){
   for(let t=0;t<ms;t+=150){
     if(cancelled?.())throw Error('附件预览已关闭');
     await new Promise(r=>setTimeout(r,150));
     for(const n of blobMedia())if(!before.has(n)&&!ownUi(n)&&n.getClientRects().length)return true;
   }
   return false;
 }
 const uploadScope='form,footer,[data-conversation-id],[data-chat-id],[data-thread-id],dialog,[role=dialog],main,[role=main]';
 const uploadOwner=editor=>editor.closest(uploadScope)||editor.parentElement;
 function nearbyFileInputs(editor,file){
   const kind=file.type.split('/')[0]+'/*',ok=n=>{const acc=(n.accept||'').split(',').map(a=>a.trim().toLowerCase()).filter(Boolean);return !acc.length||acc.includes(file.type)||acc.includes(kind)||acc.includes('*/*');};
   // 文件选择框可能属于同页的其他聊天或头像设置。仅使用原输入区内空闲的入口。
   const owner=uploadOwner(editor);
   for(let root=editor.parentElement,d=0;root&&d<12;root=root.parentElement,d++){
     const list=[...root.querySelectorAll('input[type=file]:not([disabled]):not([capture])')].filter(n=>
       !ownUi(n)&&ok(n)&&!n.files.length&&uploadOwner(n)===owner);
     if(list.length)return list;
     if(root===owner)break;
   }
   return [];
 }
 async function attach(file,{editor,current,resolveEditor,cancelled}){
   if(resolveEditor)editor=resolveEditor();
   // 等待预览、聚焦和网页事件都可能切走聊天。每次把文件交给网页前重新确认。
   const check=()=>{
     if(!editor||cancelled?.()||!current())throw Error('请在原聊天输入框就绪后重新打开媒体栏。');
   };
   check();
   clearAttachment?.();
   {
     const transfer=()=>{const t=new DataTransfer();t.items.add(file);return t;};
     // 1. 文件选择框
     for(const input of nearbyFileInputs(editor,file).slice(0,3)){
       const before=blobMedia();
       check();
       if(!input.isConnected || input.files.length || uploadOwner(input)!==uploadOwner(editor))continue;
       try{input.files=transfer().files;input.dispatchEvent(new Event('input',{bubbles:true}));}catch{continue;}
       check();
       if(!input.isConnected || uploadOwner(input)!==uploadOwner(editor))throw Error('附件入口已变化，请核对原聊天。');
       try{input.dispatchEvent(new Event('change',{bubbles:true}));}catch{continue;}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
       // 网页读完文件会把选择框清空：预览没认出来也算交上去了，别再粘贴一份造成重复
       if(!input.files?.length)return '已交给网页，请核对附件预览后发送';
     }
     // 2. 粘贴进输入框
     {
       const before=blobMedia();
       check();
       editor.focus();
       check();
       try{const data=transfer();editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));}catch{}
       if(await previewAppeared(before,cancelled))return '已加入聊天附件，请核对预览后发送';
     }
     // 3. 拖放到聊天区
     {
       const before=blobMedia(),target=editor.closest(uploadScope)||editor;
       check();
       const data=transfer();
       for(const type of ['dragenter','dragover','drop']){
         check();
         try{target.dispatchEvent(new DragEvent(type,{dataTransfer:data,bubbles:true,cancelable:true}));}catch{break;}
       }
       if(await previewAppeared(before,cancelled,4500))return '已加入聊天附件，请核对预览后发送';
     }
   }
   // 都不行：留一个附件草稿，手动拖进去或保存后再添加
   check();
   const chip=node('aside',null,document.getElementById('ct-ui')||document.body);chip.className='bt-file-chip';chip.dataset.trOwned='1';
   const link=node('a','附件草稿 · '+file.name,chip),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.draggable=true;
   link.onclick=e=>{if(!current())e.preventDefault();};
   link.title='拖到附件区，或点此保存';
   link.ondragstart=e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);};
   const timer=setInterval(()=>{if(!current())clearAttachment?.();},600);
   clearAttachment=()=>{clearInterval(timer);URL.revokeObjectURL(url);chip.remove();clearAttachment=null;};
   button(chip,'移除',()=>clearAttachment?.());return '网页没有接收附件：可把“附件草稿”拖进聊天，或点它保存后从聊天添加';
 }
 globalThis.openBeyondMediaDraft=function(options){
   if(dismiss){dismiss();return;}
   if(location.hostname==='web.whatsapp.com'){
     const resolveEditor=bindWhatsAppDraft();
     options={...options,resolveEditor,current:()=>!!resolveEditor()&&options.guardReady()};
   }
   const {ui,onClose}=options,root=node('section',null,ui);root.id='bt-media-drawer';root.dataset.trOwned='1';root.ariaLabel='18禁媒体';
   const header=node('header',null,root);node('strong','18禁',header);const close=button(header,'关闭',()=>dismiss?.());close.ariaLabel='关闭媒体栏';
   const form=node('form',null,root),input=node('input',null,form);input.type='search';input.placeholder='搜索视频或 GIF';input.ariaLabel='搜索媒体';const search=button(form,'搜索',()=>list());form.onsubmit=e=>{e.preventDefault();void list();};
   const sources=node('div',null,root);sources.className='bt-media-sources';
   const pick=node('select',null,root);pick.ariaLabel='媒体库账号';pick.hidden=true;
   const info=node('p','正在连接媒体库…',root);info.setAttribute('role','status');
   const grid=node('div',null,root);grid.className='bt-media-grid';
   const preview=node('div',null,root);preview.className='bt-media-preview';preview.hidden=true;
   const more=button(root,'加载更多',()=>list(true));more.hidden=true;
   let account=0,src='rg',offset=0,revision=0,view=0,closed=false,loading=false,connected=false,formatBusy=false;
   const urls=[],buttons=new Map();let playerUrl=null;
   let port=null,seq=0,useMessages=false,relay=null,relayName='',cancelRelayLoad=null;
   const waiting=new Map();
   function disconnect(){
     const old=port;port=null;
     for(const task of waiting.values())task.reject(Error('媒体连接已断开，请点重新连接。'));
     waiting.clear();
     if(old){try{old.disconnect();}catch{}}
     cancelRelayLoad?.();cancelRelayLoad=null;
     relay?.remove();relay=null;relayName='';
   }
   function openPort(){
     if(port)return port;
     const channel=chrome.runtime.connect({name:relayName||'beyond-media-drawer'});
     port=channel;
     channel.onMessage.addListener(msg=>{
       const task=waiting.get(msg.seq);
       if(task){waiting.delete(msg.seq);task.resolve(msg.result);}
     });
     channel.onDisconnect.addListener(()=>{
       void chrome.runtime.lastError;
       if(port!==channel)return;
       const wasConnected=connected;connected=false;disconnect();
       if(wasConnected&&!closed){
         revision++;loading=false;pick.disabled=true;resetPreview();releaseGrid();more.hidden=true;
         info.textContent='媒体连接已断开。';button(info,'重新连接',connect);
       }
     });
     return channel;
   }
   async function call(action,values={}){
     const request={channel:'bt-drawer-v2',action,account,...values};
     const channel=useMessages?null:openPort(),id=++seq;
     const result=await new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>{waiting.delete(id);reject(Error('本机媒体服务响应超时，请重试。'));},action==='connect'?20000:action==='file'?120000:35000);
       waiting.set(id,{resolve:r=>{clearTimeout(timer);resolve(r);},reject:e=>{clearTimeout(timer);reject(e);}});
       try {if(channel)channel.postMessage({seq:id,request});else chrome.runtime.sendMessage(request).then(r=>{const task=waiting.get(id);waiting.delete(id);task?.resolve(r);},e=>{const task=waiting.get(id);waiting.delete(id);task?.reject(e);});}
       catch(e){waiting.delete(id);clearTimeout(timer);reject(e);}
     });
     if(result?.ok===false)throw Object.assign(Error(result.error||'媒体服务未完成请求'),{serviceReply:true});
     if(result?.ok!==true)throw Error('媒体服务没有响应，请刷新网页后再试');
     return result.value;
   }
   function resetPreview(){view++;formatBusy=false;preview.querySelector('video')?.pause();preview.replaceChildren();preview.hidden=true;if(playerUrl){URL.revokeObjectURL(playerUrl);playerUrl=null;}grid.hidden=false;}
   function releaseGrid(){for(const u of urls.splice(0))URL.revokeObjectURL(u);grid.replaceChildren();}
   function cleanup(){if(closed)return;closed=true;revision++;disconnect();resetPreview();releaseGrid();document.removeEventListener('keydown',escape,true);root.remove();dismiss=null;onClose();}
   function escape(e){if(e.key==='Escape'&&root.contains(document.activeElement)){e.preventDefault();e.stopPropagation();if(!preview.hidden)back();else cleanup();}}
   dismiss=cleanup;document.addEventListener('keydown',escape,true);
   function back(){resetPreview();info.textContent=grid.children.length?'选择素材预览':'';more.hidden=!more.dataset.next;}
   async function select(item){
     resetPreview();const token=view;grid.hidden=true;more.hidden=true;preview.hidden=false;info.textContent='正在加载预览…';
     button(preview,'‹ 返回结果',back);
     try{const data=await call('preview',{url:item.full});if(closed||view!==token)return;
       const blob=decode(data);playerUrl=URL.createObjectURL(blob);const video=blob.type.startsWith('video/');const media=node(video?'video':'img',null,preview);
       media.src=playerUrl;if(video){media.playsInline=true;media.muted=true;media.loop=false;media.addEventListener('click',()=>{media.paused?media.play().catch(()=>{}):media.pause();});}else media.alt=item.title;
       const trim=video?mediaTrimmer(media,{gif:15,video:60}):null;if(trim){preview.append(trim.node);media.play?.().catch?.(()=>{});}
       info.textContent=item.title||'';
       const actions=node('div',null,preview);actions.className='bt-media-actions';
       // 只有上传 .gif 后对方看到的还是动图的网站才给 GIF：Messenger / Facebook 私信、Google Voice 彩信。
       // WhatsApp 网页版会把 .gif 变成静态图，Instagram 私信、Snapchat 网页版也不保证动图，TextNow 未实测，这些只发视频。
       const gifOk=['www.messenger.com','www.facebook.com','voice.google.com'].includes(location.hostname);
       for(const [format,label] of (gifOk?[['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']]:[['video','作为视频加入草稿']]))button(actions,label,async()=>{
         if(formatBusy||closed||view!==token)return;
         if(!options.current()){info.textContent='请先打开并确认原聊天输入框，再重新选择附件。';return;}
         formatBusy=true;for(const b of actions.children)b.disabled=true;
         try{info.textContent=format==='gif'?'正在准备 GIF 原文件…':'正在准备视频…';const clip=trim?trim.clip(format):null;const data=await call('file',{id:item.id,format,...(clip?{clip}:{})});if(closed||view!==token)return;
           const ext={'image/gif':'gif','video/mp4':'mp4','video/webm':'webm'}[data.contentType];
           if(!ext||(ext==='gif')!==(format==='gif'))throw Error('返回的文件格式与选择不一致');
           const file=new File([decode(data)],'clip.'+ext,{type:data.contentType});
           const message=location.hostname==='web.whatsapp.com'?await attachWhatsApp(file,{...options,cancelled:()=>closed||view!==token,current:()=>!closed&&view===token&&options.current()}):await attach(file,{...options,cancelled:()=>closed||view!==token});
           if(!closed&&view===token){cleanup();options.notify(message);}}
         catch(e){if(!closed&&view===token)info.textContent=e.message;}
         finally{formatBusy=false;for(const b of actions.children)b.disabled=false;}
       });
     }catch(e){if(!closed&&view===token)info.textContent=e.message;}
   }
   async function list(next=false){
     if(!connected){if(!loading)await connect();return;}
     if(account<0)return;
     if(next&&loading)return;const token=++revision;resetPreview();
     if(!next){offset=0;releaseGrid();grid.scrollTop=0;}more.hidden=true;delete more.dataset.next;loading=true;info.textContent='正在搜索…';
     try{const data=await call('list',{src,q:input.value.trim(),offset});if(closed||revision!==token)return;
       const thumbs=[];
       for(const item of data.items){const tile=button(grid,'',()=>select(item));tile.className='bt-media-tile';tile.ariaLabel=item.title||'预览素材';
         const frame=node('div','▷',tile);frame.className='bt-media-thumb';if(item.title){tile.title=item.title;node('span',item.title,tile);}
         if(item.thumb)thumbs.push([frame,item.thumb]);}
       offset+=12;more.hidden=!data.more;if(data.more)more.dataset.next='1';
       info.textContent=data.warning==='translation-unavailable'?'中文关键词翻译暂不可用，可用英文重试。':data.warning==='giphy-key-missing'?'请先在 Signal 的 GIPHY 设置中填写密钥。':grid.children.length?'选择素材预览':'没有匹配的素材';
       async function thumbnails(){while(thumbs.length&&!closed&&revision===token){const [frame,url]=thumbs.shift();try{
         const data=await call('preview',{url,small:true});if(closed||revision!==token)break;
         const blob=decode(data);if(!blob.type.startsWith('image/'))continue;const src=URL.createObjectURL(blob);urls.push(src);const img=node('img',null);img.alt='';img.src=src;frame.replaceChildren(img);
       }catch{}}}
       for(let i=0;i<3;i++)void thumbnails();
     }catch(e){if(!closed&&revision===token){info.textContent=e.message;button(info,'重试',()=>list());}}
     finally{if(revision===token)loading=false;}
   }
   async function connectService(){
     // Existing browser profiles can run an older cached worker after an unpacked extension update.
     // An acknowledged reply proves the worker implements discovery. Only replay this read.
     useMessages=true;
     try{return await call('connect');}
     catch(first){
       if(closed||first.serviceReply)throw first;
       disconnect();useMessages=false;
       const token=crypto.randomUUID();
       relayName='bt-drawer-relay:'+token;
       relay=document.createElement('iframe');
       relay.hidden=true;relay.setAttribute('aria-hidden','true');relay.tabIndex=-1;
       relay.src=chrome.runtime.getURL('drawer-relay.html')+'#'+token;
       try{
         await new Promise((resolve,reject)=>{
           const finish=error=>{clearTimeout(timer);cancelRelayLoad=null;error?reject(error):resolve();};
           const timer=setTimeout(()=>finish(Error('媒体组件加载超时')),3000);
           cancelRelayLoad=()=>finish(Error('媒体栏已关闭'));
           relay.onload=()=>finish();relay.onerror=()=>finish(Error('浏览器未能加载媒体组件'));
           root.append(relay);
         });
         if(closed)throw Error('媒体栏已关闭');
         return await call('connect');
       }catch(error){disconnect();throw error;}
     }
   }
   async function connect(){if(closed||loading)return;disconnect();connected=false;useMessages=false;loading=true;info.textContent='正在连接媒体库…';
     try{const result=await connectService();const {accounts}=result;if(closed)return;
       // Bridge indices are scoped to one connection. A stale query must not follow a different account.
       const previous=pick.selectedOptions[0]?.textContent;
       const unique=pick.value!==''&&Array.from(pick.options).filter(o=>o.textContent===previous).length===1;
       account=!pick.options.length?0:unique&&accounts.filter(name=>name===previous).length===1?accounts.indexOf(previous):-1;
       connected=true;pick.disabled=false;pick.replaceChildren();
       if(account<0){const prompt=node('option','请选择媒体库账号',pick);prompt.value='';prompt.disabled=true;}
       for(const [i,name] of accounts.entries()){const opt=node('option',name,pick);opt.value=String(i);}
       pick.value=account<0?'':String(account);pick.hidden=account>=0&&accounts.length<2;
       if(account<0){info.textContent='媒体库账号已变化，请重新选择。';return;}
       await list();}
     catch(e){if(!closed){info.textContent=e.message;button(info,'重新连接',connect);}}
     finally{loading=false;}}
   for(const [id,label] of [['rg','RedGIFs'],['ph','Pornhub'],['gp','GIPHY'],['recent','常用']]){
     const b=button(sources,label,()=>{src=id;for(const [k,tab] of buttons)tab.setAttribute('aria-pressed',String(k===src));input.disabled=src==='recent';search.disabled=input.disabled;void list();});
     b.setAttribute('aria-pressed',String(id===src));buttons.set(id,b);}
   pick.onchange=()=>{if(pick.value==='')return;account=Number(pick.value);void list();};
   input.focus();void connect();
 };
})();
