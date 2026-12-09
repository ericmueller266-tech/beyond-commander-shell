const fs = require('node:fs');
const path = require('node:path');

// WhatsApp 语音转写：新版不再把 <audio> 放进页面，改由网页环境脚本 bt-wa-voice-main.js 记下播放时的语音
// （见那个文件开头的说明）；转写读取时先查它。另外：转写块放进气泡后，WhatsApp 把时间固定在气泡右下角，
// 提示文字会和时间重叠，给转写块底部留出时间那一行的位置。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/wa-voice-capture.cjs: ' + from.slice(0, 80));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function waVoiceCapture(patch) {
  fs.copyFileSync(path.join(__dirname, 'assets', 'patch-js', 'bt-wa-voice-main.js'), path.join(patch, 'contentscript', 'bt-wa-voice-main.js'));
  const mf = path.join(patch, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (!m.content_scripts.some(g => (g.js || []).includes('contentscript/bt-wa-voice-main.js'))) {
    m.content_scripts.push({ matches: ['https://web.whatsapp.com/*'], js: ['contentscript/bt-wa-voice-main.js'], run_at: 'document_start', world: 'MAIN', all_frames: false });
    fs.writeFileSync(mf, JSON.stringify(m, null, 2) + '\n');
  }
  edit(path.join(patch, 'background', 'bt-wa-audio.js'), [
    ["   if(!blob&&url){const response=await fetch(url,",
     "   if(!blob&&!isVideo){try{const v=window.__btWaVoice&&window.__btWaVoice.get(messageId);if(v&&v.size&&v.size<=MAX)blob=v;}catch{}}\n   if(!blob&&url){const response=await fetch(url,"],
  ]);
  edit(path.join(patch, 'contentscript', 'bt-wa-transcription.js'), [
    ["(bubble||row).append(root);", "(bubble||row).append(root);if(bubble&&bubble.querySelector('[data-testid=\"msg-meta\"]'))root.style.paddingBottom='20px';"],
  ]);
};
