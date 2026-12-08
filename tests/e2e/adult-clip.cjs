// 18 禁动图片段选择：拖起点 / 终点、只循环选中的部分、GIF 超过 15 秒提示并拒绝、整段不裁。
// 用的是 tools/signal-media-clip.cjs 里真正装进 Signal 网页桥的那段代码；视频用一个假的（只有时长和播放位置）。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { trimmer } = require('../../tools/signal-media-clip.cjs');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.evaluate(src => {
      window.trimmer = eval('(' + src + ')');
      const video = new EventTarget(); video.duration = 40; video.readyState = 1; video.currentTime = 0;
      window.video = video;
      window.t = window.trimmer(video, { gif: 15, video: 60 });
      document.body.append(window.t.node);
    }, trimmer.toString());
    const start = page.getByLabel('片段起点'), end = page.getByLabel('片段终点');
    assert.equal(await end.inputValue(), '15', 'defaults to the first 15 s for long videos');
    assert.deepEqual(await page.evaluate(() => t.clip('gif')), { start: 0, end: 15 });
    await start.fill('10'); await end.fill('20');
    assert.match(await page.locator('.adult-clip-label').textContent(), /10\.0 秒 – 20\.0 秒（共 10\.0 秒）/);
    assert.deepEqual(await page.evaluate(() => t.clip('video')), { start: 10, end: 20 });
    // 播放到终点就回到起点
    await page.evaluate(() => { video.currentTime = 20.2; video.dispatchEvent(new Event('timeupdate')); });
    assert.equal(await page.evaluate(() => video.currentTime), 10);
    // GIF 超过 15 秒：提示并拒绝；视频可以
    await start.fill('0'); await end.fill('30');
    assert.match(await page.locator('.adult-clip-label').textContent(), /GIF 最长 15 秒/);
    await assert.rejects(page.evaluate(() => t.clip('gif')), /GIF 最长 15 秒/);
    assert.deepEqual(await page.evaluate(() => t.clip('video')), { start: 0, end: 30 });
    // 起点不能越过终点
    await start.fill('35');
    assert.ok(+(await start.inputValue()) <= 29.5);
    // 整段（短视频）不裁
    await page.evaluate(() => { const v = new EventTarget(); v.duration = 6; v.readyState = 1; v.currentTime = 0; window.t2 = trimmer(v, { gif: 15, video: 60 }); });
    assert.equal(await page.evaluate(() => t2.clip('gif')), null);
    console.log('PASS clip trimming: drag start / end, loop within the clip, GIF limit, whole clip not trimmed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
