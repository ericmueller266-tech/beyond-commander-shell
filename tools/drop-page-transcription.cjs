const fs = require('node:fs');
const path = require('node:path');

// 去掉聊天页里原来的语音 / 视频转写（气泡下面的「转写英文 / 重新转写 / 复制英文」）。
// 它要在网页里读语音：WhatsApp 是改写网页自己的播放函数（网站能察觉），其他网站是在网页里读语音文件。
// 现在语音都用翻译侧栏的「录音」转写：录电脑放出来的声音，不碰网页（tools/prepare-listen.cjs、src/Core/Core.W6_Listen.cs）。
const CONTENT = ['contentscript/bt-wa-transcription.js', 'contentscript/bt-web-transcription.js'];
const BACKGROUND = ['background/bt-wa-audio.js', 'background/bt-web-audio.js'];
module.exports = function dropPageTranscription(patch) {
  const read = f => fs.readFileSync(path.join(patch, f), 'utf8').replace(/\r\n/g, '\n');
  // 1. 内容脚本清单（manifest.json、wbx-scripts.json）里拿掉
  for (const f of ['manifest.json', 'contentscript/wbx-scripts.json']) {
    const doc = JSON.parse(read(f));
    const groups = Array.isArray(doc) ? doc : doc.content_scripts || doc.scripts || [];
    for (const g of groups) if (Array.isArray(g.js)) g.js = g.js.filter(js => !CONTENT.includes(js));
    fs.writeFileSync(path.join(patch, f), JSON.stringify(doc, null, 2) + '\n');
  }
  // 2. 后台：不再加载读语音的两个模块；按网站分组的脚本表里也拿掉
  const worker = 'background/worker.js';
  let w = read(worker);
  const imports = "importScripts('bt-log.js', 'bt-wa-audio.js', 'bt-web-audio.js', ";
  if (w.includes(imports)) w = w.replace(imports, "importScripts('bt-log.js', ");
  else if (/bt-wa-audio\.js|bt-web-audio\.js/.test(w.split('\n').find(l => l.startsWith('importScripts(\'bt-log.js\'')) || '')) throw Error('worker.js changed shape; update tools/drop-page-transcription.cjs');
  for (const js of CONTENT) w = w.split(",'" + js + "'").join('');
  fs.writeFileSync(path.join(patch, worker), w);
  // 3. 文件本身删掉
  for (const f of [...CONTENT, ...BACKGROUND]) fs.rmSync(path.join(patch, f), { force: true });
};
