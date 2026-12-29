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
  await page.addInitScript(()=>{window.wallFrame=null;window.petCalls=[];window.bt=new Proxy({}, {get:(o,k)=>k==='signalWallpaper'?async(...a)=>{window.wallFrame=a;return true;}:k==='configurePet'?async(...args)=>{window.petCalls.push(args);return true;}:k==='on'?()=>{}:()=>Promise.resolve(null)});localStorage.setItem('cmd:theme','light');});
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
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
  };
  const image={name:'palette.png',mimeType:'image/png',buffer:fs.readFileSync(path.join(ui,'brand-light.png'))};
  await page.locator('#btnSettings').evaluate(n=>n.click());
  // 电脑安全已移除：设置页里不能再有这一段和它的按钮
  await page.locator('.setrow').filter({hasText:'壁纸主题'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'电脑安全'}).count(),0);
  assert.equal(await page.getByRole('button',{name:'查看连接与例外'}).count(),0);
  await page.locator('.setrow').filter({hasText:'壁纸主题'}).locator('input[type=file]').setInputFiles(image);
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
  await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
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
  await page.getByLabel('显示桌宠').check();await until(()=>window.petCalls.some(call=>call[0]&&call[4]?.startsWith('data:image/png;')));
  for(const name of ['柯基','蜜桃兔','奶橘']){
    await page.getByRole('button',{name,exact:true}).click();
    await until(name=>window.petCalls.at(-1)?.[1]===name,name);
  }
  await page.getByLabel('原图做动效',{exact:true}).setInputFiles(image);
  await until(()=>!!document.querySelector('[aria-label="我的桌宠"]').value);
  await until(()=>window.petCalls.some(call=>call[0]&&call[4]?.startsWith('data:image/png;')));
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
  const photoId=await page.getByLabel('我的桌宠').inputValue();
  await page.getByLabel('照片配色 · 奶橘',{exact:true}).setInputFiles(image);
  await until(id=>document.querySelector('[aria-label="我的桌宠"]').value!==id,photoId);
  const cartoonId=await page.getByLabel('我的桌宠').inputValue();
  const fixture=process.env.BEYOND_TEST_PET_PACK;
  const real=fixture?fs.readFileSync(fixture):Buffer.from(await page.evaluate(()=>{
    const atlas=document.createElement('canvas');atlas.width=1536;atlas.height=2288;
    const ctx=atlas.getContext('2d');
    for(let row=0;row<11;row++)for(let col=0;col<6;col++){ctx.fillStyle=col%2?'red':'green';ctx.fillRect(192*col+16,208*row+16,40,60);}
    const image=Uint8Array.from(atob(atlas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));
    return [...fflate.zipSync({'sample/pet.json':fflate.strToU8(JSON.stringify({displayName:'Sample',spritesheetPath:'spritesheet.png'})),'sample/spritesheet.png':image})];
  }));
  await page.getByLabel('导入宠物包',{exact:true}).setInputFiles({name:'sample.zip',mimeType:'application/zip',buffer:real});
  await until(id=>document.querySelector('[aria-label="我的桌宠"]').value!==id,cartoonId);
  const packId=await page.getByLabel('我的桌宠').inputValue();assert(packId&&packId!==photoId);
  await page.getByLabel('我的桌宠').selectOption(photoId);
  await page.getByLabel('名字',{exact:true}).evaluate(n=>n.blur());
  await until(()=>document.querySelector('.pet-preview')?.style.backgroundImage.includes('data:image/png'));
  await page.getByLabel('导入宠物包',{exact:true}).setInputFiles({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.from('broken')});
  await page.getByText(/桌宠导入失败/).waitFor();
  assert.equal(await page.getByLabel('我的桌宠').inputValue(),photoId);
  await page.getByLabel('名字',{exact:true}).fill('栗子');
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
  await until(()=>window.petCalls.at(-1)?.[1]==='栗子');
  assert((await page.locator('.aurora').evaluate(n=>getComputedStyle(n).backgroundImage)).includes('data:image/webp'));
  await page.reload();await until(()=>window.petCalls.some(a=>a[0]&&a[1]==='栗子'&&a[4]?.startsWith('data:image/png')));
  assert.equal(await page.evaluate(()=>PetLibrary.list().then(a=>a.length)),3);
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
  await importer.setInputFiles({name:'theme.json',mimeType:'application/json',buffer:pack});
  await page.getByText('已预览导入的主题包，保存后生效。').waitFor();
  await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
  await page.reload();assert.equal(await page.locator('html[data-wallpaper]').count(),1);
  assert.equal(await page.locator('.overview.scene-hidden').count(),1);
  // Exercise the AI flow without sending a picture or using a paid API.
  await page.evaluate(()=>document.querySelector('.splash')?.remove());await enter();
  await page.getByText('AI 定制形象与风格').click();
  await page.evaluate(()=>{
    const original=window.bt;
    // 填的密钥存进指挥舱首页「AI 密钥」，生成时界面不带密钥（主程序用存好的）
    window.savedKeys=[];
    window.bt=new Proxy({}, {get:(o,k)=>k==='aiKeySave'?async r=>{window.savedKeys.push(r);return {ok:true,id:'commander-1'};}:
      k==='aiKeys'?async()=>window.savedKeys.map(r=>({id:'commander-1',provider:r.provider,mask:'•••• '+r.key.slice(-4)})):
      k==='generatePetPortrait'?async(secret,png,style,model)=>{
      if(model!=='gpt-image-2.5-sunburst')throw Error('wrong model');
      if(secret!=='@saved:commander-1'||window.savedKeys[0]?.key!=='test-only'||!png.startsWith('data:image/png;'))throw Error('missing reference');
      const img=new Image();img.src='pet-dog.webp';await img.decode();
      const c=document.createElement('canvas');c.width=c.height=512;c.getContext('2d').drawImage(img,0,0);
      return {png:c.toDataURL()};
    }:original[k]});
  });
  await page.getByLabel('桌宠图像模型',{exact:true}).selectOption('gpt-image-2.5-sunburst');
  await page.getByLabel('图像 API 密钥').fill('test-only');
  await page.getByLabel('AI 参考照片').setInputFiles(image);
  await page.getByRole('button',{name:'上传并生成'}).click();
  await page.getByText('已生成，保存即可使用。').waitFor();
  assert.equal(await page.getByLabel('图像 API 密钥').inputValue(),'');
  assert.equal(await page.evaluate(()=>localStorage.getItem('cmd:appearance:v1').includes('test-only')),false);
  const firstGenerated=await page.getByLabel('我的桌宠').inputValue();
  await page.evaluate(()=>{
    const commit=PetLibrary.commit;
    PetLibrary.commit=([asset])=>new Promise((_,reject)=>{
      window.latePetId=asset.id;
      window.failPetStore=()=>{PetLibrary.commit=commit;reject(Error('quota'));};
    });
  });
  await page.getByText('AI 定制形象与风格').click();
  await page.getByLabel('AI 参考照片').setInputFiles(image);
  await page.getByRole('button',{name:'上传并生成'}).click();
  await until(()=>!!window.latePetId);
  await page.getByLabel('我的桌宠').selectOption(photoId);
  await until(()=>!document.querySelector('[aria-label="我的桌宠"]').closest('.appearance-fields').inert &&
    [...document.querySelectorAll('button')].some(b=>b.textContent==='保存'&&!b.disabled&&b.offsetWidth));
  await page.evaluate(()=>window.failPetStore());
  await page.getByText(/尚未入库|桌宠库写入失败/).waitFor();
  assert.equal(await page.getByLabel('我的桌宠').inputValue(),photoId,'late pet storage failure preserves newer selection');
  const stagedId=await page.evaluate(()=>window.latePetId);
  assert.notEqual(stagedId,firstGenerated);
  await page.getByLabel('我的桌宠').selectOption(stagedId);
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.locator('#modalRoot').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(async id=>(await PetLibrary.get(id))?.id,stagedId),stagedId);
  const native=fs.readFileSync(path.resolve(__dirname,'../../src/Core/Core.SignalWallpaper.cs'),'utf8');
  assert.doesNotMatch(native,/adoptedStyleSheets|ApplySignalWallpaper/);
  const apply=native.split('const string ApplyPageBrand = """')[1].split('""";')[0].trim();
  const previousFrame=await page.evaluate(()=>window.wallFrame[0]);
  const chat=await browser.newPage();
  // Load the packaged bridge HTML and styles, with no account scripts or network.
  const unpack=require(path.join(ui,'fflate.js'));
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
  assert.deepEqual(failures,[]);console.log('PASS: settings entry, wallpaper and derived color, logo, pet, unread, reload, cancellation and reset.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
