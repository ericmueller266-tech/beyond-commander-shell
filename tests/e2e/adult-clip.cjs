// 18 禁动图 / 视频片段选择（照片式）：缩略图时间轴、拖柄改起点终点、拖中间平移、点时间轴跳转、键盘微调、
// 只循环选中的部分、GIF 超过 15 秒提示并拒绝、整段不裁。
// 用的是 tools/signal-media-clip.cjs 里真正装进 Signal 网页桥和其他网站抽屉的那段代码；视频用一个假的（只有时长和播放位置）。
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { trimmer } = require('../../tools/signal-media-clip.cjs');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
    await page.setContent('<body style="margin:20px;width:500px"></body>');
    await page.evaluate(src => {
      window.trimmer = eval('(' + src + ')');
      const video = new EventTarget(); video.duration = 40; video.readyState = 1; video.currentTime = 0; video.paused = true;
      video.play = () => { video.paused = false; video.dispatchEvent(new Event('play')); return Promise.resolve(); };
      video.pause = () => { video.paused = true; video.dispatchEvent(new Event('pause')); };
      window.video = video;
      window.t = window.trimmer(video, { gif: 15, video: 60 });
      document.body.append(window.t.node);
    }, trimmer.toString());
    const start = page.getByRole('slider', { name: '片段起点' }), end = page.getByRole('slider', { name: '片段终点' });
    assert.equal(await end.getAttribute('aria-valuenow'), '15', '长视频默认选前 15 秒');
    assert.deepEqual(await page.evaluate(() => t.clip('gif')), { start: 0, end: 15 });
    assert.match(await page.locator('.adult-clip-info').textContent(), /起点 0:00\.0.*已选 15\.0 秒.*终点 0:15\.0/);

    // 拖终点拖柄：时间轴 500-36-10=454px 宽对应 40 秒，往右拖 ~113px ≈ +10 秒
    const track = await page.locator('.adult-clip-track').boundingBox();
    const hb = await end.boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + track.width / 4, hb.y + hb.height / 2, { steps: 5 }); await page.mouse.up();
    const e1 = +(await end.getAttribute('aria-valuenow'));
    assert.ok(e1 > 24 && e1 < 26, '拖终点拖柄到约 25 秒，实际 ' + e1);
    assert.match(await page.locator('.adult-clip-label').textContent(), /GIF 最长 15 秒/);
    await assert.rejects(page.evaluate(() => t.clip('gif')), /GIF 最长 15 秒/);
    assert.ok(await page.evaluate(() => t.clip('video')), '视频可以超过 15 秒');

    // 键盘：起点 Shift+→ 十次 = +10 秒
    await start.focus(); for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await start.getAttribute('aria-valuenow'), '10');
    assert.equal(await page.evaluate(() => video.currentTime), 10, '改起点时预览跳到起点');

    // 拖中间平移整段，长度不变
    const before = await page.evaluate(() => t.clip('video'));
    const sel = await page.locator('.adult-clip-sel').boundingBox();
    await page.mouse.move(sel.x + sel.width / 2, sel.y + sel.height / 2); await page.mouse.down();
    await page.mouse.move(sel.x + sel.width / 2 + track.width / 8, sel.y + sel.height / 2, { steps: 5 }); await page.mouse.up();
    const after = await page.evaluate(() => t.clip('video'));
    assert.ok(after.start > before.start + 4, '整段往后平移');
    assert.ok(Math.abs((after.end - after.start) - (before.end - before.start)) < 0.11, '平移时长度不变');

    // 播放到终点就回到起点；点时间轴选区外 → 落回选区里
    await page.evaluate(() => { video.currentTime = t.clip('video').end + 0.2; video.dispatchEvent(new Event('timeupdate')); });
    assert.equal(await page.evaluate(() => video.currentTime), after.start);
    await page.mouse.click(track.x + 3, track.y + track.height / 2);
    assert.equal(await page.evaluate(() => video.currentTime), after.start, '点到选区左边：跳到起点');
    // 播放按钮
    await page.getByRole('button', { name: '播放' }).click();
    assert.equal(await page.evaluate(() => video.paused), false);
    assert.equal(await page.getByRole('button', { name: '暂停' }).count(), 1);

    // 起点不能越过终点（最少 0.5 秒）
    await page.evaluate(() => t.set(30, 20));
    const c = await page.evaluate(() => t.clip('video'));
    assert.ok(c.end - c.start >= 0.49, '最少 0.5 秒');
    // 整段（短视频）不裁
    await page.evaluate(() => { const v = new EventTarget(); v.duration = 6; v.readyState = 1; v.currentTime = 0; window.t2 = trimmer(v, { gif: 15, video: 60 }); });
    assert.equal(await page.evaluate(() => t2.clip('gif')), null);
    await page.screenshot({ path: process.env.CLIP_SHOT || '/tmp/adult-clip.png' });
    console.log('PASS 照片式裁剪：拖柄 / 平移 / 点击跳转 / 键盘 / 循环 / 播放按钮 / GIF 限长 / 整段不裁');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
