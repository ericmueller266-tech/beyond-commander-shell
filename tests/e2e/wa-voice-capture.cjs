// 新版 WhatsApp：播放语音时页面里没有 <audio>（隐藏的播放器），转写要能拿到这条语音。
// 模拟：网页把语音做成 blob 地址、用不在页面里的 Audio 播放，按钮变成「暂停语音消息」；
// 然后跑 bt-wa-audio.js 里注入网页的读取函数，必须拿到同一份音频（以前会提示「请先播放或下载」）。
// 也检查：没播放过的语音仍然提示先播放；隔壁消息不会拿错；网页看到的函数 toString 没变。
// 用法：node tests/e2e/wa-voice-capture.cjs <补丁文件夹 patch>
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const patch = path.resolve(process.argv[2]);
const main = fs.readFileSync(path.join(patch, 'contentscript', 'bt-wa-voice-main.js'), 'utf8');
const src = fs.readFileSync(path.join(patch, 'background', 'bt-wa-audio.js'), 'utf8');
const start = src.indexOf('async function readAudioInPage492(');
let depth = 0, end = src.indexOf('{', start);
for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
const reader = src.slice(start, end + 1);
const row = (id, label) => `<div role="row"><div data-id="${id}"><div><div data-testid="msg-container"><span data-testid="tail-in"></span><div class="bubble"><div><div data-testid="ptt_audio_body"><button type="button" aria-label="${label}"><svg></svg></button><div role="slider" aria-valuemax="3"><canvas></canvas></div></div></div><div style="position:absolute" data-testid="msg-meta"><span>10:00</span></div></div></div></div></div></div>`;
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER });
  const page = await browser.newPage();
  await page.route('https://web.whatsapp.com/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' + row('3EB0VOICE01', '播放语音消息') + row('3EB0VOICE02', '播放语音消息') + '</body>' }));
  await page.addInitScript(main);
  await page.goto('https://web.whatsapp.com/');
  const read = id => page.evaluate(([code, id]) => (0, eval)('(' + code + ')')(id, false), [reader, id]);
  check(await page.evaluate(() => URL.createObjectURL.toString().includes('[native code]')), '网页看到的 URL.createObjectURL 仍是原生样子');
  const before = await read('3EB0VOICE01');
  check(!before.ok && /请先播放/.test(before.error), '没播放过：照旧提示先播放');
  // 模拟 WhatsApp 播放第一条：blob 地址 + 不在页面里的 Audio；按钮稍后变成「暂停」
  const bytes = await page.evaluate(async () => {
    const data = new Uint8Array(2048).map((_, i) => (i * 7) & 255); data.set([79, 103, 103, 83]);  // "OggS"
    const url = URL.createObjectURL(new Blob([data], { type: 'audio/ogg; codecs=opus' }));
    setTimeout(() => document.querySelector('[data-id="3EB0VOICE01"] button').setAttribute('aria-label', '暂停语音消息'), 150);
    const a = new Audio(); a.src = url; a.play().catch(() => {});
    await new Promise(r => setTimeout(r, 700));
    return btoa(String.fromCharCode(...data));
  });
  check(await page.evaluate(() => document.querySelectorAll('audio').length) === 0, '页面里没有 <audio>（和新版 WhatsApp 一样）');
  const got = await read('3EB0VOICE01');
  check(got.ok === true && got.audio === bytes, '播放后能拿到这条语音' + (got.ok ? '' : '：' + got.error));
  check(got.ok && /^audio\//.test(got.contentType), '类型是音频');
  const other = await read('3EB0VOICE02');
  check(!other.ok, '隔壁那条没播放过的语音不会拿错');
  await browser.close();
  if (failures.length) { console.error(failures.length + ' 项失败'); process.exit(1); }
  console.log('wa-voice-capture: ok');
})().catch(e => { console.error(e); process.exit(1); });
