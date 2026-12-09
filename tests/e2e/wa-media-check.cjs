// WhatsApp 新版消息结构：转写前「这条消息还有没有语音 / 视频」的检查要认得出来。
// 以前视频消息（video-content，没点开时页面里还没有 <video>）被当成「原语音消息已删除或不可用，已隐藏转写结果」。
// 直接拿 bt-wa-audio.js 里注入网页的那个函数，在真实形状的消息结构上跑（只查有没有，不读内容）。
// 用法：node tests/e2e/wa-media-check.cjs <补丁 background 文件夹>
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(process.argv[2], 'bt-wa-audio.js'), 'utf8');
const start = src.indexOf('async function readAudioInPage492(');
let depth = 0, end = src.indexOf('{', start);
for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}' && --depth === 0) break; }
const fn = src.slice(start, end + 1);
const row = (id, inner) => `<div role="row"><div data-id="${id}"><div><div data-testid="msg-container"><span data-testid="tail-out"></span><div class="bubble">${inner}</div><div class="side"></div></div></div></div></div>`;
const VIDEO = `<div role="button" data-testid="video-content"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><button aria-label="播放视频"><svg></svg></button><span>0:07</span></div>`;
const VOICE = `<div data-testid="ptt_audio_body"><button type="button" aria-label="播放语音消息"><svg></svg></button><div role="slider" aria-valuemax="2"><canvas></canvas></div></div>`;
const TEXT = `<div class="copyable-text"><span data-testid="selectable-text"><span>hello</span></span></div>`;
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  const page = await browser.newPage();
  await page.setContent(row('3EB0VIDEO01', VIDEO) + row('3EB0VOICE01', VOICE) + row('3EB0TEXT001', TEXT));
  const run = id => page.evaluate(([code, id]) => (0, eval)('(' + code + ')')(id, true), [fn, id]);
  const v = await run('3EB0VIDEO01');
  check(v.ok === true, '新版视频消息（没点开播放）认得出来，不会说已删除' + (v.ok ? '' : '：' + v.error));
  const a = await run('3EB0VOICE01');
  check(a.ok === true, '新版语音消息认得出来' + (a.ok ? '' : '：' + a.error));
  const t = await run('3EB0TEXT001');
  check(t.ok === false, '文字消息不当成语音 / 视频');
  await browser.close();
  if (failures.length) { console.error(failures.length + ' 项失败'); process.exit(1); }
})().catch(e => { console.error(e); process.exit(1); });
