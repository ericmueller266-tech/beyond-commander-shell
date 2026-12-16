const fs = require('node:fs');
const path = require('node:path');

// 18 禁动图：预览时拖动起点和终点，只发选中的片段（GIF 最长 15 秒，视频最长 60 秒）。
// Signal 网页端直接发送、网页聊天（WhatsApp 等）的媒体栏加入草稿，用的是同一个选择器，两边都有。
// 转换失败时把真正的原因（比如“GIF 最长 15 秒”“正在准备另一份媒体”）显示出来，不再一律显示“素材下载失败”。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-media-clip.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

function trimmer(video, limits) {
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

module.exports = function signalMediaClip(app) {
  // 转换失败时把 FFmpeg 自己说的原因带出来（以前只有“退出码 4294967274”，看不出哪里不对）
  edit(path.join(app, 'src/transcription-runtime.js'), [
    ["const script = path.join(stage, 'extract.ps1');",
     `const native = process.env.BEYOND_SPEECH_HOST;
        const expected = this.bundledRoot && path.resolve(this.bundledRoot, '../../..', '出海指挥舱.exe');
        if (native && expected && path.resolve(native).toLowerCase() === expected.toLowerCase() &&
            await fs.stat(expected).then(s => s.isFile(), () => false)) {
          await runProcess(expected, ['--extract-speech',archive], {cwd:stage,signal,timeout:240000,onChild:pid=>lock.child(pid)});
          continue;
        }
        const script = path.join(stage, 'extract.ps1');`],
    ["catch (e) { throw new Error((name === 'whisper' ?",
     `catch (e) {
            if (name === 'whisper' && /0xC0000135|0xC000007B/i.test(e.message)) {
              for (const file of ['whisper.dll','ggml.dll','ggml-base.dll']) {
                const stat = await fs.stat(path.join(path.dirname(tools.whisper), file)).catch(() => null);
                if (!stat?.isFile() || !stat.size) throw new Error('语音运行库缺少组件 ' + file + '，请修复转写组件');
              }
            }
            throw new Error((name === 'whisper' ?`],
    ["let ready = null; try { ready = await this.tools(); } catch {}",
     `let ready = null; try { ready = await this.tools(); } catch (e) {
      if (/0xC0000135|0xC000007B/i.test(e.message)) throw e;
    }`],
    ["const current = path.join(this.root, 'runtime-v1');",
     `let current = path.join(this.root, 'runtime-v1');
    if (!await fs.stat(current).catch(e => { if (e.code !== 'ENOENT') throw e; }))
      current += '.previous';`],
    ["await fs.rm(destination, { recursive: true, force: true });\n      await fs.rename(runtime, destination);",
     "await this.replaceRuntime(runtime, destination);"],
    ["  cancelInstall() {",`  async replaceRuntime(runtime, destination) {
      let backup = path.join(this.root, 'runtime-v1.previous');
      let moved = false;
      if (await fs.stat(destination).catch(e => { if (e.code !== 'ENOENT') throw e; })) {
        if (await fs.stat(backup).catch(e => { if (e.code !== 'ENOENT') throw e; }))
          backup += '-' + randomUUID();
        await fs.rename(destination, backup);
        moved = true;
      }
      let placed = false;
      try {
        await fs.rename(runtime, destination);
        placed = true;
        this.probedKey = '';
        if (!await this.installedTools()) throw new Error('转写组件安装记录缺失');
      } catch (e) {
        if (placed) await fs.rename(destination, runtime);
        if (moved) await fs.rename(backup, destination);
        throw e;
      }
      if (moved) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
  }
  cancelInstall() {`],
    ["[0xc0000135, 0xc000007b].includes(unsigned)", "unsigned === 0xc0000135"],
    ["'本地组件缺少运行库或位数不兼容，请运行整合包中的“安装语音运行库.bat”，然后重启面板'",
     "'语音运行库缺少依赖（0xC0000135），请安装或修复微软 VC++ x64 运行库' : unsigned === 0xc000007b ? '组件或依赖格式不兼容（0xC000007B），请检查 x64 组件和系统位数'"],
    ["        reject(new Error(message));\n      }\n      else resolve({ code, diagnostic: tail });",
     "        reject(Object.assign(new Error(message), { diagnostic: tail }));\n      }\n      else resolve({ code, diagnostic: tail });"],
  ]);
  edit(path.join(app, 'src/server.js'), [
    ["import {formatMedia} from './media-format.js';",
     "import {formatMedia} from './media-format.js';\nconst clipFromQuery = p => p.has('start') ? {start: p.get('start'), end: p.get('end')} : null;"],
    ['try { return sendJson(res,200,await formatMedia(source,format,transcription.runtime)); }',
     'try { return sendJson(res,200,await formatMedia(source,format,transcription.runtime,clipFromQuery(url.searchParams))); }'],
    ["return sendJson(res,status,{error:['busy','size','not-animated'].includes(code)?code:'media-conversion'});",
     "return sendJson(res,status,{error:['busy','size','not-animated','bad-clip','clip-too-long','no-encoder'].includes(code)?code:'media-conversion',message:error.message});"],
    ['if (body.format !== undefined) file = await formatMedia(file,body.format,transcription.runtime);',
     'if (body.format !== undefined) file = await formatMedia(file,body.format,transcription.runtime,body.clip);'],
    ["return sendJson(res, /too-large/.test(e.code) ? 413 : 502, {ok:false,error:e.code || 'adult-media-fetch-failed'});",
     "if (e.mediaError) return sendJson(res, e.mediaError === 'busy' ? 409 : 422, {ok:false,error:e.message || '媒体转换失败'});\n        return sendJson(res, /too-large/.test(e.code) ? 413 : 502, {ok:false,error:e.code || 'adult-media-fetch-failed'});"],
  ]);
  edit(path.join(app, 'public/media-picker-page.js'), [
    ["async function mediaFile(item,format){\n const result=await fetch('/api/picker/file?'+new URLSearchParams({id:item.id,format}),",
     "async function mediaFile(item,format,clip){\n const result=await fetch('/api/picker/file?'+new URLSearchParams({id:item.id,format,...(clip?{start:clip.start,end:clip.end}:{})}),"],
    [" if(result.status!==404)throw Error('媒体转换失败（'+result.status+'），请检查网页桥和 FFmpeg');",
     " if(result.status!==404){let message='';try{message=(await result.json()).message||'';}catch{}throw Error(message||'媒体转换失败（'+result.status+'），请检查网页桥和 FFmpeg');}"],
    ["async function choose(item,format){\n const file=await mediaFile(item,format);",
     "async function choose(item,format,caption,clip){\n const file=await mediaFile(item,format,clip);"],
  ]);
  edit(path.join(app, 'public/app.js'), [
    ['    async choose(item,format,caption){', '    async choose(item,format,caption,clip){'],
    ['      await sendAdultGif(item,format);\n    }', '      await sendAdultGif(item,format,clip);\n    }'],
    ['async function sendAdultGif(g, format) {', 'async function sendAdultGif(g, format, clip = null) {'],
    ['        id: g.id, format, text, bodyRanges,\n', '        id: g.id, format, ...(clip ? { clip } : {}), text, bodyRanges,\n'],
  ]);
  edit(path.join(app, 'public/adult-media-picker.js'), [
    ["    const loaded = () => previewLoading.remove();",
     "    const loaded = () => previewLoading.remove();\n    const trim = big.tagName === 'VIDEO' ? adultClipTrimmer(big, { gif: 15, video: 60 }) : null;"],
    ['        await choose(g,format,caption.value);', '        await choose(g,format,caption.value,trim ? trim.clip(format) : null);'],
    ["      el('div', { class: 'gif-preview-stage adult-gif-stage' }, [big, previewLoading, previewError]),\n      el('div', { class: 'gif-preview-title', text: g.title || '' }),",
     "      el('div', { class: 'gif-preview-stage adult-gif-stage' }, [big, previewLoading, previewError]),\n      ...(trim ? [trim.node] : []),\n      el('div', { class: 'gif-preview-title', text: g.title || '' }),"],
    ["function mediaNodeForGif(g, className = 'gif-preview-img') {",
     'function adultClipTrimmer' + trimmer.toString().slice('function trimmer'.length) + "\n\nfunction mediaNodeForGif(g, className = 'gif-preview-img') {"],
  ]);
};
module.exports.trimmer = trimmer;
