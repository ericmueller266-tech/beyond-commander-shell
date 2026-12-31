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

const trimmer = require('./media-trimmer.cjs');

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
     'function adultClipTrimmer' + trimmer.toString().slice('function mediaTrimmer'.length) + "\n\nfunction mediaNodeForGif(g, className = 'gif-preview-img') {"],
  ]);
};
module.exports.trimmer = trimmer;
