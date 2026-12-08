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
  // 片段选择：两个拖动条（起点 / 终点），只循环播放选中的部分
  const wrap = document.createElement('div'); wrap.className = 'adult-clip';
  const label = document.createElement('div'); label.className = 'adult-clip-label';
  const mk = name => { const r = document.createElement('input'); r.type = 'range'; r.min = '0'; r.step = '0.1'; r.setAttribute('aria-label', name); return r; };
  const startR = mk('片段起点'), endR = mk('片段终点');
  const row = (text, r) => { const l = document.createElement('label'); l.className = 'adult-clip-row'; const s = document.createElement('span'); s.textContent = text; l.append(s, r); return l; };
  wrap.append(label, row('起点', startR), row('终点', endR));
  wrap.hidden = true;
  let duration = 0;
  const fmt = v => (Math.round(v * 10) / 10).toFixed(1) + ' 秒';
  const paint = () => {
    const a = +startR.value, b = +endR.value, len = b - a;
    label.textContent = '片段：' + fmt(a) + ' – ' + fmt(b) + '（共 ' + fmt(len) + '）' + (len > limits.gif + 0.01 ? '  · GIF 最长 ' + limits.gif + ' 秒' : '');
    label.classList.toggle('adult-clip-over', len > limits.gif + 0.01);
  };
  const ready = () => {
    duration = video.duration;
    if (!Number.isFinite(duration) || duration < 1) return;
    for (const r of [startR, endR]) r.max = String(Math.round(duration * 10) / 10);
    startR.value = '0'; endR.value = String(Math.min(duration, limits.gif));
    wrap.hidden = false; paint();
  };
  startR.addEventListener('input', () => { if (+startR.value > +endR.value - 0.5) startR.value = String(Math.max(0, +endR.value - 0.5)); video.currentTime = +startR.value; paint(); });
  endR.addEventListener('input', () => { if (+endR.value < +startR.value + 0.5) endR.value = String(Math.min(duration, +startR.value + 0.5)); video.currentTime = Math.max(+startR.value, +endR.value - 1); paint(); });
  video.addEventListener('timeupdate', () => { if (!wrap.hidden && (video.currentTime >= +endR.value || video.currentTime < +startR.value - 0.3)) video.currentTime = +startR.value; });
  if (video.readyState >= 1) ready(); else video.addEventListener('loadedmetadata', ready, { once: true });
  return {
    node: wrap,
    clip(format) {
      if (wrap.hidden) return null;
      const start = +startR.value, end = +endR.value, limit = format === 'gif' ? limits.gif : limits.video;
      if (end - start > limit + 0.01) throw Error(format === 'gif' ? 'GIF 最长 ' + limits.gif + ' 秒，请把片段缩短一些' : '视频片段最长 ' + limits.video + ' 秒');
      if (start <= 0.05 && end >= duration - 0.05) return null;   // 整段：不裁
      return { start, end };
    },
  };
}

const CSS = `
/* 18 禁动图：片段选择 */
.adult-clip { display: grid; gap: 6px; padding: 8px 2px 2px; }
.adult-clip[hidden] { display: none; }
.adult-clip-label { font-size: 12px; color: var(--text-muted, #667085); }
.adult-clip-label.adult-clip-over { color: var(--danger, #c23b3b); }
.adult-clip-row { display: grid; grid-template-columns: 34px 1fr; align-items: center; gap: 8px; font-size: 12px; color: var(--text-muted, #667085); }
.adult-clip-row input[type=range] { width: 100%; accent-color: var(--accent, #2f6fed); }
`;

module.exports = function signalMediaClip(app) {
  // 转换失败时把 FFmpeg 自己说的原因带出来（以前只有“退出码 4294967274”，看不出哪里不对）
  edit(path.join(app, 'src/transcription-runtime.js'), [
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
  const css = path.join(app, 'public/adult-gif.css');
  const current = fs.readFileSync(css, 'utf8');
  if (!current.includes('.adult-clip ')) fs.appendFileSync(css, CSS);
};
module.exports.trimmer = trimmer;
