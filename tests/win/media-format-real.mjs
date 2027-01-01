// Windows 构建机上：用安装包自带的精简版 FFmpeg，真的把 MP4 / WebM / GIF 转成 GIF 和 MP4（和 Signal 网页桥发 18 禁动图走同一段代码）。
// 用法：node tests/win/media-format-real.mjs <解开的 signalwebapp-main 目录> <ffmpeg.exe 所在的 bundled\media 目录> <样本目录>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [app, media, samples] = process.argv.slice(2).map(p => path.resolve(p));
const { formatMedia } = await import(pathToFileURL(path.join(app, 'src/media-format.js')).href);
const runtime = { bundledRoot: path.join(media, '..', 'transcription'), tools: async () => null };
const types = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif' };
const frames = b => { let n = 0; for (let i = 0; i < b.length - 1; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9) n++; return n; };
let failed = 0, videoFailed = 0;
const files = fs.readdirSync(samples).filter(f => /\.(mp4|webm|gif)$/.test(f));
const missing = Object.keys(types).filter(ext => !files.some(name => name.endsWith('.' + ext)));
if (missing.length) throw Error('missing media sample: ' + missing.join(', '));
for (const name of files) {
  const src = fs.readFileSync(path.join(samples, name)), ext = name.split('.').pop();
  for (const [format, clip] of [['gif', null], ['gif', { start: 0.5, end: 2.5 }], ['video', null], ['video', { start: 1, end: 3 }]]) {
    const label = `${name} → ${format}${clip ? ' (片段 ' + clip.start + '–' + clip.end + ' 秒)' : ''}`;
    try {
      const out = await formatMedia({ fileName: name, contentType: types[ext], base64: src.toString('base64') }, format, runtime, clip);
      const b = Buffer.from(out.base64, 'base64');
      if (format === 'gif') { if (b.toString('ascii', 0, 6) !== 'GIF89a' || frames(b) < 2) throw Error('不是动图（' + frames(b) + ' 帧）'); }
      else if (b.toString('ascii', 4, 8) !== 'ftyp' && !(ext === 'mp4' && !clip)) throw Error('不是 MP4');
      console.log('ok   ' + label + '  ' + b.length + ' 字节');
    } catch (e) {
      console.log('FAIL ' + label + '  ' + e.message + (e.diagnostic ? '\n' + String(e.diagnostic).slice(-1200) : ''));
      if (format === 'gif') failed++; else videoFailed++;
    }
  }
}
// GIF 必须全部成功（只靠精简版 FFmpeg 自己）；MP4 要用 Windows 自带的 H.264 编码器，构建机（Windows Server）可能没装，只提示
if (videoFailed) console.log(`::warning::${videoFailed} 个转 MP4 没成功（需核对构建机和目标电脑的 Windows 媒体组件与编码器）`);
if (failed) { console.error(failed + ' 个转 GIF 失败'); process.exit(1); }
console.log('PASS bundled FFmpeg converts real MP4 / WebM / GIF to animated GIF');
