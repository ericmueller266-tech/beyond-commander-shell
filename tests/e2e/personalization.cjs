const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const ui=path.resolve(process.argv[2]);
async function run(){
 const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER || undefined,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:850}});page.setDefaultTimeout(6000);
  await page.addInitScript(()=>{window.bt=new Proxy({}, {get:(o,k)=>k==='on'?()=>{}:()=>Promise.resolve(null)});localStorage.setItem('cmd:theme','light');});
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
  await enter();
  const image={name:'palette.png',mimeType:'image/png',buffer:fs.readFileSync(path.join(ui,'brand-light.png'))};
  async function upload(index,flag){
    await page.locator('.appearance-fields input[type=file]').nth(index).setInputFiles(image);
    if(flag)await page.waitForFunction(flag);
    await page.getByText('已预览，保存后下次打开仍会使用。').waitFor();
  }
  await upload(0,()=>document.documentElement.hasAttribute('data-wallpaper'));
  await upload(1,()=>document.documentElement.hasAttribute('data-custom-logo'));
  await page.getByLabel('显示桌宠').check();await upload(2,()=>document.querySelector('.pet-face img'));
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
  await page.getByRole('button',{name:'保存',exact:true}).click();
  assert(await page.locator('.pet-face').getAttribute('title')==='栗子');
  assert((await page.locator('.aurora').evaluate(n=>getComputedStyle(n).backgroundImage)).includes('data:image/webp'));
  await page.reload();await page.locator('.pet-face[title="栗子"]').waitFor({state:'attached'});
  assert.equal(await page.locator('.overview.scene-hidden').count(),1);
  assert.equal(await page.locator('#secAll.card-half').count(),1);
  await page.getByLabel('切换工作场景').selectOption('默认');assert.equal(await page.locator('.overview.scene-hidden').count(),0);
  await page.evaluate(()=>{document.querySelector('.splash')?.remove();document.querySelector('#dkUnread b').textContent='7';});
  await page.locator('.pet-face.attention').waitFor();await page.locator('.pet-face').click();
  await page.getByText('有 7 条未读消息。').waitFor();
  await enter();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await page.getByRole('button',{name:'取消',exact:true}).click();
  assert(await page.locator('html[data-wallpaper]').count()===1);
  await enter();await page.getByRole('button',{name:'恢复默认',exact:true}).click();await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.reload();assert.equal(await page.locator('html[data-wallpaper],html[data-custom-logo],.pet-face').count(),0);
  await page.evaluate(()=>document.querySelector('.splash')?.remove());await enter();
  const importer=page.locator('input[accept*="application/json"]');
  await importer.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await page.getByText(/导入失败/).waitFor();
  await importer.setInputFiles({name:'theme.json',mimeType:'application/json',buffer:pack});
  await page.getByText('已预览导入的主题包，保存后生效。').waitFor();
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.reload();assert.equal(await page.locator('html[data-wallpaper]').count(),1);
  assert.equal(await page.locator('.overview.scene-hidden').count(),1);
  assert.deepEqual(failures,[]);console.log('PASS: settings entry, wallpaper and derived color, logo, pet, unread, reload, cancellation and reset.');
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
