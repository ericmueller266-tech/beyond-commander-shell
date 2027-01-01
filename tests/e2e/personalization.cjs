const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const ui=path.resolve(process.argv[2]);
async function run(){
 const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER || undefined,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:850}});page.setDefaultTimeout(6000);
  // Poll from the test process so the production CSP also stays active under older Chromium.
  async function until(predicate,arg){
    const deadline=Date.now()+6000;
    while(!await page.evaluate(predicate,arg)){
      if(Date.now()>deadline)throw Error('Timed out: '+String(predicate));
      await new Promise(resolve=>setTimeout(resolve,40));
    }
  }
  await page.addInitScript(()=>{
    window.wallFrame=null;
    window.retiredCalls=[];
    window.bt=new Proxy({}, {get:(o,k)=>{
      if(/pet/i.test(String(k)))window.retiredCalls.push(k);
      if(k==='signalWallpaper')return async(...a)=>{window.wallFrame=a;return true;};
      return k==='on'?()=>{}:()=>Promise.resolve(null);
    }});
    localStorage.setItem('cmd:theme','light');
    if(!localStorage.getItem('cmd:appearance:v1')){
      localStorage.setItem('cmd:appearance:v1',JSON.stringify({pet:true,name:'local',petImage:'legacy-image',petSkin:'old-id'}));
    }
    for(const key of ['open','deleteDatabase']){
      const original=indexedDB[key].bind(indexedDB);
      indexedDB[key]=(...args)=>{
        if(args[0]==='commander-pets')window.retiredCalls.push(key);
        return original(...args);
      };
    }
  });
  const failures=[];page.on('pageerror',e=>failures.push(String(e)));
  await page.route('https://beyond.ui/**',async route=>{
    const f=path.basename(new URL(route.request().url()).pathname)||'index.html';
    const src=path.join(ui,f);
    if(fs.existsSync(src))await route.fulfill({path:src});else await route.abort();
  });
  await page.goto('https://beyond.ui/index.html');
  await page.evaluate(()=>{document.querySelector('.splash')?.remove();});
  const enter=async()=>{
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与布局'}).click();
  };
  const image={name:'palette.png',mimeType:'image/png',buffer:fs.readFileSync(path.join(ui,'brand-light.png'))};
  await page.locator('#btnSettings').evaluate(n=>n.click());
  // 电脑安全已移除：设置页里不能再有这一段和它的按钮
  await page.locator('.setrow').filter({hasText:'壁纸主题'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'电脑安全'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'查看连接与例外'}).count(),0);
  const wallpaper=page.locator('.setrow').filter({hasText:'壁纸主题'}).locator('input[type=file]');
  // Hold a real decode across a settings rebuild. The older row can still
  // finish its promise after a different row or the appearance editor saved.
  const delayImage=async()=>{
    await wallpaper.evaluate(input=>{
      const decode=window.createImageBitmap,change=input.onchange;
      input.onchange=function(e){window.wallTask=change.call(this,e);};
      window.createImageBitmap=async(...args)=>{
        window.createImageBitmap=decode;
        const gate=Promise.withResolvers();
        window.resumeWall=gate.resolve;
        const bitmap=await decode(...args);
        await gate.promise;
        return bitmap;
      };
    });
    await wallpaper.setInputFiles({...image,name:'old.png'});
    await until(()=>typeof window.resumeWall==='function');
  };
  const finish=()=>page.evaluate(async()=>{
    window.resumeWall();delete window.resumeWall;
    await window.wallTask;
    return JSON.parse(localStorage.getItem('cmd:appearance:v1')).wall;
  });
  await delayImage();
  await page.evaluate(()=>closeModal(null));
  await page.locator('#btnSettings').evaluate(n=>n.click());
  const png=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=16;
    const ctx=c.getContext('2d');ctx.fillStyle='#138073';ctx.fillRect(0,0,16,16);
    return c.toDataURL().split(',')[1];
  });
  await wallpaper.setInputFiles({...image,name:'new.png',buffer:Buffer.from(png,'base64')});
  await until(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1'))?.wall);
  const recent=await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1')).wall);
  const fromSettings=await finish()===recent;
  await delayImage();
  await page.getByRole('button',{name:'壁纸、标志与布局'}).click();
  await page.getByRole('button',{name:'恢复默认',exact:true}).click();
  await page.getByRole('button',{name:'保存',exact:true}).click();
  assert.deepEqual([fromSettings,await finish()===''],[true,true],'late wallpaper import replaced a newer choice');
  await page.locator('#btnSettings').evaluate(n=>n.click());
  await wallpaper.setInputFiles(image);
  await until(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1'))?.wall);
  await page.evaluate(icon=>{
    const host=window.bt;
    window.resetCount=0;
    window.bt=new Proxy(host,{get:(target,key)=>key==='shortcutIcon'?async({op})=>{
      if(op==='get')return new Promise(resolve=>{window.finishGet=()=>resolve({icon:null});});
      if(op==='reset')return ++window.resetCount===1?null:{icon:null};
      return {icon};
    }:target[key]});
    window.restoreHost=()=>{window.bt=host;};
  },'data:image/x-icon;base64,'+image.buffer.toString('base64'));
  await page.getByRole('button',{name:'壁纸、标志与布局'}).click();
  const iconRow=page.locator('.sc-icon-row'),iconPreview=iconRow.locator('.sc-icon-prev');
  const fileDialog=page.waitForEvent('filechooser');
  await iconRow.getByRole('button',{name:'选择图片或 ICO'}).click();
  await (await fileDialog).setFiles(image);
  await until(()=>document.querySelector('.sc-icon-note').textContent.includes('已换成新图标'));
  const beforeReset=await iconPreview.getAttribute('src');
  assert.match(beforeReset,/^data:image\/x-icon/);
  const reset=iconRow.getByRole('button',{name:'恢复默认图标'});
  await reset.click();
  await until(()=>window.resetCount===1&&!document.querySelector('.sc-icon-row.busy'));
  assert.equal(await iconRow.locator('.sc-icon-note.warn').count(),1,'shortcut icon failure keeps last successful preview');
  assert.equal(await iconPreview.getAttribute('src'),beforeReset);
  await page.evaluate(()=>window.finishGet());
  assert.equal(await iconPreview.getAttribute('src'),beforeReset,'stale read cannot replace a recent selection');
  await reset.click();
  await until(()=>window.resetCount===2&&!document.querySelector('.sc-icon-row.busy'));
  assert.equal(await iconPreview.getAttribute('src'),'brand-light.png');
  assert.equal(await iconRow.locator('.sc-icon-note.warn').count(),0);
  await page.evaluate(()=>window.restoreHost());
  async function upload(index,flag){
    await page.locator('.appearance-fields input[type=file]').nth(index).setInputFiles(image);
    if(flag)await until(flag);
    await page.getByText('已预览，保存后下次打开仍会使用。').waitFor();
  }
  await page.getByRole('button',{name:'雪山湖面'}).click();
  await page.getByText('已预览雪山湖面，保存后生效。').waitFor();
  await upload(0,()=>document.documentElement.hasAttribute('data-wallpaper'));
  await upload(1,()=>document.documentElement.hasAttribute('data-custom-logo'));
  assert.equal(await page.getByText(/桌宠|AI 定制形象/).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.retiredCalls),[],'legacy selection never loads a companion');
  await until(()=>window.wallFrame?.[0]?.startsWith('data:image/webp;'));
  assert.equal(await page.evaluate(()=>window.wallFrame[1]),false);
  assert.equal(await page.getByLabel('壁纸虚化').count(),0);
  assert.equal(await page.locator('.aurora').first().evaluate(n=>getComputedStyle(n).filter),'none');
  await page.evaluate(()=>{
    const body=document.body, saved=body.className;
    try{
      body.classList.add('navmode','single-signal');
      if(getComputedStyle(document.querySelector('#host')).borderRadius!=='16px')throw Error('Signal outer corner');
    }finally{body.className=saved;}
  });
  assert.equal(await page.locator('.overview').evaluate(n=>getComputedStyle(n).filter),'none');
  await page.getByLabel('场景名称',{exact:true}).fill('夜班');
  await page.getByRole('button',{name:'复制为新场景'}).click();
  await page.getByLabel('显示工作区总览').uncheck();
  await page.getByLabel('上移全部窗口').click();
  await page.getByLabel('全部窗口宽度').selectOption('half');
  const downloading=page.waitForEvent('download');
  await page.getByRole('button',{name:'导出主题包'}).click();
  const pack=fs.readFileSync(await (await downloading).path());
  const serialized=JSON.parse(pack);assert.equal(serialized.appearance.scenes.active,'夜班');
  assert.deepEqual(Object.keys(serialized).sort(),['appearance','format','version']);
  await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
  assert.equal(Object.keys(serialized.appearance).some(k=>/^pet|^(breed|name|left|size)$/i.test(k)),false,'export omits legacy assets');
  assert((await page.locator('.aurora').evaluate(n=>getComputedStyle(n).backgroundImage)).includes('data:image/webp'));
  await page.reload();
  assert.equal(await page.locator('.overview.scene-hidden').count(),1);
  assert.equal(await page.locator('#secAll.card-half').count(),1);
  await page.getByLabel('切换工作场景').selectOption('默认');assert.equal(await page.locator('.overview.scene-hidden').count(),0);
  await page.evaluate(()=>{document.querySelector('.splash')?.remove();document.querySelector('#dkUnread b').textContent='7';});
  assert.equal(await page.locator('.commander-pet,.pet-face').count(),0);
  await enter();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await page.getByRole('button',{name:'取消',exact:true}).click();
  assert(await page.locator('html[data-wallpaper]').count()===1);
  await enter();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
  await page.reload();assert.equal(await page.locator('html[data-wallpaper],html[data-custom-logo],.pet-face').count(),0);
  await page.evaluate(()=>document.querySelector('.splash')?.remove());await enter();
  const importer=page.locator('input[accept*="application/json"]');
  await importer.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await page.getByText(/导入失败/).waitFor();
  Object.assign(serialized.appearance,{pet:true,petSkin:'foreign-id',petImage:'bogus',petAsset:{png:'invalid'},name:'foreign'});
  await importer.setInputFiles({name:'theme.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(serialized))});
  await page.getByText('已预览导入的主题包，保存后生效。').waitFor();
  await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
  await page.reload();assert.equal(await page.locator('html[data-wallpaper]').count(),1);
  assert.equal(await page.locator('.overview.scene-hidden').count(),1);
  await until(()=>window.wallFrame?.[0]?.startsWith('data:image/webp;'));
  const kept=await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:appearance:v1')));
  assert.deepEqual([kept.name,kept.petImage,kept.petSkin,kept.petAsset],['local','legacy-image','old-id',undefined],
    'old local assets survive reset and imported assets stay ignored');
  assert.deepEqual(await page.evaluate(()=>window.retiredCalls),[],'no legacy storage or account operations on reload');
  const native=fs.readFileSync(path.resolve(__dirname,'../../src/Core/Core.SignalWallpaper.cs'),'utf8');
  assert.doesNotMatch(native,/adoptedStyleSheets|ApplySignalWallpaper/);
  const apply=native.split('const string ApplyPageBrand = """')[1].split('""";')[0].trim();
  const previousFrame=await page.evaluate(()=>window.wallFrame[0]);
  const chat=await browser.newPage();
  // Load the packaged bridge HTML and styles, with no account scripts or network.
  const unpack=require('../fixtures/fflate.js');
  const bundle=fs.readFileSync(path.resolve(ui,'../../../Signal-web/signalwebapp-main.zip'));
  const files=unpack.unzipSync(bundle,{filter:entry=>entry.name.endsWith('/public/index.html')||entry.name.endsWith('.css')});
  const base='signalwebapp-main/public/';
  const markup=Buffer.from(files[base+'index.html']).toString().replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
  await chat.route('**/*',route=>{
    const file=new URL(route.request().url()).pathname.slice(1);
    if(file==='home.html')return route.fulfill({body:fs.readFileSync(path.join(ui,'../patch/home.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),contentType:'text/html'});
    if(!file)return route.fulfill({body:markup,contentType:'text/html'});
    const data=files[base+file];
    return data?route.fulfill({body:Buffer.from(data),contentType:'text/css'}):route.abort();
  });
  for(const url of ['http://127.0.0.1:7703/','https://example.test/']){
    await chat.goto(url);
    const update=async image=>chat.evaluate('('+apply+').apply(document,'+JSON.stringify(['test',image,''])+')');
    const state=()=>chat.evaluate(()=>[getComputedStyle(document.querySelector('#app')).backgroundImage,getComputedStyle(document.querySelector('.empty-logo')).backgroundImage,document.querySelector('link[rel=icon]').href]);
    const original=await state();
    await update(previousFrame);
    const after=await state();
    assert.equal(after[0],original[0]);
    assert.equal(after[1].includes('data:image/webp'),url.startsWith('http://127.'));
    assert.equal(after[2].startsWith('data:image/webp'),url.startsWith('http://127.'));
    await update('');
    assert.deepEqual(await state(),original);
  }
  await chat.goto('https://beyond-commander.invalid/home.html');
  const brand=async value=>chat.evaluate('('+apply+').apply(document,'+JSON.stringify(['home',value,value])+')');
  const logos=()=>chat.evaluate(()=>[document.querySelector('.brand img').src,document.querySelector('link[rel=icon]').href]);
  const defaults=await logos();
  await brand(previousFrame);
  assert.deepEqual(await logos(),[previousFrame,previousFrame]);
  await brand('');
  assert.deepEqual(await logos(),defaults);
  await chat.close();
  assert.deepEqual(failures,[]);console.log('PASS: settings entry, wallpaper and derived color, logo, legacy themes, unread, reload, cancellation and reset.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
