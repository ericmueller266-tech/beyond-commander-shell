// 动态壁纸：个性化里选视频 → 第一帧当静态画面、视频存在本机；切换工作区持续播放，兼容与流畅模式时暂停；保存后重开还在。
// 用法：node tests/e2e/video-wallpaper.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('node:path'), assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
// 界面的安全策略不允许 eval：不用 waitForFunction，自己轮询
async function until(page, fn, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await page.evaluate(fn)) return;
    if (Date.now() > end) {
      const state=await page.evaluate(()=>{
        const v=document.querySelector('.aurora .wall-video'),root=document.documentElement;
        return {hidden:document.hidden,smooth:root.hasAttribute('data-smooth'),compat:document.body.classList.contains('g-compat'),
          reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,hasVideo:!!v,blob:v?.src.startsWith('blob:'),
          paused:v?.paused,ready:v?.readyState,error:v?.error?.code,network:v?.networkState,events:window.wallEvents};
      });
      throw Error('timed out: '+fn+' '+JSON.stringify(state));
    }
    await page.waitForTimeout(100);
  }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.setDefaultTimeout(8000);
    const errors = []; page.on('pageerror', e => {errors.push(e.message);console.error(e.message)});
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      window.wallEvents=[];
      if(sessionStorage.abortWallRead){
        delete sessionStorage.abortWallRead;
        window.wallReads=[];
        // 把首次读取安排在加载完成后，避免初始化时的第二次 apply 掩盖中断。
        const open=IDBFactory.prototype.open;
        IDBFactory.prototype.open=function(name,...args){
          const request=open.call(this,name,...args);
          if(name==='cmd-wall-video')request.addEventListener('success',ev=>{
            if(document.readyState!=='loading')return;
            ev.stopImmediatePropagation();
            document.addEventListener('DOMContentLoaded',()=>request.onsuccess(ev),{once:true});
          });
          return request;
        };
        const get=IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get=function(id){
          const request=get.call(this,id);
          if(this.transaction.db.name==='cmd-wall-video'&&this.transaction.mode==='readonly'){
            window.wallReads.push(id);
            if(window.wallReads.length===1)this.transaction.abort();
          }
          return request;
        };
      }
      for(const type of ['error','playing','loadeddata','pause','stalled','abort'])addEventListener(type,e=>{
        if(e.target.tagName==='VIDEO')wallEvents.push(type);
      },true);
      const battery = new EventTarget();
      battery.charging = true;
      Object.defineProperty(navigator, 'getBattery', { value: async () => battery });
      const S = { engines: { chrome: true, hy: {} }, workspaces: ['chrome','ads','bit'].map((type,i)=>({type,key:type,name:type,state:'closed',id:i+1})), external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1, profilesRoot: 'D:\\p', activeId: null, embedding: true };
      localStorage.setItem('cmd:smooth', JSON.stringify('off'));   // 4 核的测试机上“自动”会打开流畅模式（视频本来就该暂停）
      const impl = { resizeBackdrop: image=>{window.poster=image;}, state: async () => S, signalWallpaper: async (...args) => {window.lastFrame=args;return true;} };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? (name,fn)=>{if(name==='resizing')window.resizeMode=fn;} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    assert.equal(await page.locator('.wall-video').count(),0);
    assert.equal(await page.evaluate(()=>typeof PetLibrary),'undefined');
    // Two seconds of changing colour, VP8 at 15 fps. Headless captureStream sometimes produced only a WebM header.
    const bytes = require('node:fs').readFileSync(path.join(__dirname,'../fixtures/wall.webm'));
    const edit = page.evaluate(() => CommanderAppearance.edit()).catch(() => {});
    const input = page.locator('#modalRoot input[type=file][accept*="video/mp4"]');
    await input.setInputFiles({ name: 'wave.webm', mimeType: 'video/webm', buffer: Buffer.from(bytes) });
    await until(page, () => /动态壁纸/.test(document.querySelector('#modalRoot .feedback')?.textContent || ''),18000).catch(async e=>{console.error(await page.locator('#modalRoot .feedback').allTextContents());throw e;});
    await page.getByText('全局壁纸',{exact:true}).click();
    await until(page,()=>document.documentElement.hasAttribute('data-shared-wall'));
    await until(page,()=>window.lastFrame?.[1]===true&&window.lastFrame[0]===''&&window.lastFrame[2]===82);
    await page.getByLabel('窗口不透明度',{exact:true}).press('ArrowLeft');
    await until(page,()=>window.lastFrame?.[2]===81);
    await page.getByText('全局壁纸',{exact:true}).click();
    await until(page,()=>window.lastFrame?.[1]===false&&window.lastFrame[0].startsWith('data:image/webp'));
    assert.equal(await page.locator('html[data-shared-wall]').count(),0);
    await page.getByText('全局壁纸',{exact:true}).click();
    await until(page,()=>window.lastFrame?.[1]===true&&window.lastFrame[0]===''&&window.lastFrame[2]===81);
        await page.getByRole('button', { name: '保存', exact: true }).click();
    await edit;
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cmd:appearance:v1')));
    assert.equal(saved.sharedWall,true);
    assert.equal(saved.windowOpacity,81);
    assert.equal(await page.evaluate(()=>{
      const host=document.getElementById('host');
      host.classList.add('busy','shown');
      const color=getComputedStyle(host).backgroundColor;
      host.classList.remove('busy','shown');
      return color;
    }),'rgba(0, 0, 0, 0)');
    assert.match(saved.wallVideo, /^v-/); assert.match(saved.wall, /^data:image\/webp/);
    await until(page, () => { const v = document.querySelector('.aurora .wall-video'); return v && !v.paused && v.readyState>=2 && document.documentElement.hasAttribute('data-wall-video'); });
    await until(page,()=>window.poster?.startsWith('/9j/'));
    await page.evaluate(()=>window.resizeMode(true));
    await until(page,()=>document.documentElement.matches('.bt-resizing') && document.querySelector('.wall-video')?.paused);
    await page.evaluate(()=>window.resizeMode(false));
    await until(page,()=>!document.documentElement.matches('.bt-resizing') && document.querySelector('.wall-video')?.paused===false);
    assert.ok(await page.evaluate(() => document.documentElement.hasAttribute('data-wall-video')));
    // 首页保持隐藏直至重载。跨过一次 1500ms 轮询，检查同一个视频仍在推进。
    await page.evaluate(() => {
      document.getElementById('home').hidden = true;
      window.wallBefore = document.querySelector('.aurora .wall-video');
    });
    await page.waitForTimeout(1800);
    await page.evaluate(() => { window.wallTime = window.wallBefore.currentTime; });
    await until(page, () => {
      const v = document.querySelector('.aurora .wall-video');
      return v === window.wallBefore && !v.paused && v.currentTime !== window.wallTime && v.getClientRects().length;
    }, 4000);
    await page.evaluate(() => document.body.classList.add('g-compat'));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => document.body.classList.remove('g-compat'));
    await until(page, () => !document.querySelector('.aurora .wall-video').paused, 4000);
    // 用电池：流畅模式是“自动”时暂停；手动选了“关闭”就照常播
    await page.evaluate(async () => { localStorage.setItem('cmd:smooth', JSON.stringify('auto')); (await navigator.getBattery()).charging = false; });
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(async () => { localStorage.setItem('cmd:smooth', JSON.stringify('off')); const b = await navigator.getBattery(); b.charging = true; b.charging = false; });
    await until(page, () => !document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(async () => { (await navigator.getBattery()).charging = true; });
    await until(page, () => !document.querySelector('.aurora .wall-video').paused, 4000);
    // 流畅模式 → 暂停
    await page.evaluate(() => document.documentElement.setAttribute('data-smooth', ''));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => document.documentElement.removeAttribute('data-smooth'));
    // 自动模式在配置低的电脑上打开流畅模式，视频不播
    assert.ok(await page.evaluate(() => { localStorage.setItem('cmd:smooth', JSON.stringify('on')); applySmooth(); return document.documentElement.hasAttribute('data-smooth'); }));
    await until(page, () => document.querySelector('.aurora .wall-video').paused, 4000);
    await page.evaluate(() => { localStorage.setItem('cmd:smooth', JSON.stringify('off')); applySmooth(); });
    // 升级时保留旧版已经选好的动态背景。
    await page.evaluate(()=>{const key='cmd:appearance:v1',p=JSON.parse(localStorage.getItem(key));delete p.playVideo;localStorage.setItem(key,JSON.stringify(p));});
    // 重开：视频从本机存储读回来接着播
    await page.reload(); await page.evaluate(() => document.querySelector('.splash')?.remove());
    const restored = () => { const v = document.querySelector('.aurora .wall-video'); return v && v.src.startsWith('blob:') && !v.paused && v.readyState>=2 && v.currentTime>0; };
    await until(page,restored);
    await until(page,()=>document.documentElement.hasAttribute('data-shared-wall')&&window.lastFrame?.[1]===true&&window.lastFrame[2]===81);
    await page.evaluate(()=>{sessionStorage.abortWallRead='once';});
    await page.reload();
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    await until(page,restored);
    assert.deepEqual(await page.evaluate(()=>window.wallReads),[saved.wallVideo,saved.wallVideo]);
    console.log('PASS interrupted wallpaper read recovers with one fresh transaction');
    await until(page,()=>document.documentElement.hasAttribute('data-shared-wall')&&window.lastFrame?.[1]===true&&window.lastFrame[2]===81);
    const turnOff=page.evaluate(()=>CommanderAppearance.edit());
    await page.getByLabel('播放动态壁纸').uncheck();
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await turnOff;
    await page.reload();
    await page.evaluate(()=>document.querySelector('.splash')?.remove());
    assert.equal(await page.locator('.wall-video').count(),0);
    assert.equal(await page.locator('html[data-wallpaper]:not([data-wall-video])').count(),1);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1')).wallVideo),saved.wallVideo);
    const turnOn=page.evaluate(()=>CommanderAppearance.edit());
    await page.getByLabel('播放动态壁纸').check();
    await until(page,()=>document.querySelector('.wall-video')?.paused===false);
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await turnOn;
    assert.equal(await page.locator('.wall-video').count(),0);
    // 预览期间的视频有独立编号。取消后只留下仍可重新开启的已存视频。
    const preview=page.evaluate(()=>CommanderAppearance.edit());
    await input.setInputFiles({name:'second.webm',mimeType:'video/webm',buffer:bytes});
    await until(page,()=>document.querySelector('.wall-video')?.readyState>=2);
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await preview;
    const keys=await page.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{
        const r=indexedDB.open('cmd-wall-video');
        r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
      });
      try{return await new Promise((resolve,reject)=>{
        const r=db.transaction('files').objectStore('files').getAllKeys();
        r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
      });}finally{db.close();}
    });
    assert.deepEqual(keys,[saved.wallVideo]);
    // Verify different wallpaper crops update the actual SVG stroke and glow.
    const colors = [];
    for (const fill of ['#de763c', '#329acf']) {
      await page.evaluate(fill => {
        const canvas = document.createElement('canvas');
        const g = canvas.getContext('2d');
        g.fillStyle = fill; g.fillRect(0,0,canvas.width,canvas.height);
        localStorage.setItem('cmd:appearance:v1',JSON.stringify({wall:canvas.toDataURL(),sample:'#202020'}));
      }, fill);
      await page.reload();
      await page.evaluate(() => document.querySelector('.splash')?.remove());
      await until(page, () => document.documentElement.style.getPropertyValue('--scope-hue') !== '');
      const info = await page.evaluate(() => {
        const scope = document.querySelector('.scope');
        const arc = document.querySelector('.scope .arc');
        const style = getComputedStyle(arc);
        return [style.stroke,style.opacity,getComputedStyle(scope,'::before').backgroundImage,getComputedStyle(scope,'::after').content];
      });
      assert.ok(+info[1] > 0 && info[2].includes('gradient') && info[3] === 'none', JSON.stringify(info));
      colors.push(info);
    }
    assert.notEqual(colors[0][0],colors[1][0]);
    assert.notEqual(colors[0][2],colors[1][2]);
    assert.deepEqual(errors, []);
    console.log('PASS video wallpaper: warm and cool radar colors, import, poster frame, keeps playing across workspaces, pauses in compatibility and smooth modes, survives restart');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
