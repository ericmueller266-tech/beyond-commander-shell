// 桌宠包（pet.json）自带的动作和右键菜单：导入、在个性化里改、保存后交给桌宠窗口
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const ui=path.resolve(process.argv[2]);
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:900}});page.setDefaultTimeout(8000);
    const failures=[];page.on('pageerror',e=>failures.push(String(e)));
    await page.addInitScript(()=>{window.petCalls=[];window.bt=new Proxy({},{get:(o,k)=>k==='configurePet'?async(...a)=>{window.petCalls.push(a);return true;}:k==='on'?()=>{}:()=>Promise.resolve(null)});});
    await page.route('https://beyond.ui/**',async r=>{const f=path.basename(new URL(r.request().url()).pathname)||'index.html',src=path.join(ui,f);if(fs.existsSync(src))await r.fulfill({path:src});else await r.abort();});
    await page.goto('https://beyond.ui/index.html');
    await page.evaluate(()=>document.querySelector('.splash')?.remove());
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    await page.getByLabel('显示桌宠').check();
    // 12 行的图集：第 10～12 行放自定义动作
    const zip=Buffer.from(await page.evaluate(()=>{
      const atlas=document.createElement('canvas');atlas.width=1536;atlas.height=208*12;
      const ctx=atlas.getContext('2d');
      for(let row=0;row<12;row++)for(let col=0;col<8;col++){ctx.fillStyle=`hsl(${row*30},70%,50%)`;ctx.fillRect(192*col+40,208*row+40,100,120);}
      const png=Uint8Array.from(atob(atlas.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0));
      const meta={displayName:'小黑',spritesheetPath:'sheet.png',
        actions:[{id:'dance',label:'跳个舞',row:10,say:['看我转圈！'],seconds:2,energy:-5},{id:'pat',label:'揉揉脸'},{id:'bad id!',label:'x'},{id:'ghost',row:99}],
        menu:['pat','dance','-','rest','nope']};
      return [...fflate.zipSync({'p/pet.json':fflate.strToU8(JSON.stringify(meta)),'p/sheet.png':png})];
    }));
    await page.getByLabel('导入宠物包',{exact:true}).setInputFiles({name:'pet.zip',mimeType:'application/zip',buffer:zip});
    await page.locator('.pet-menu-row').first().waitFor();
    const rows=await page.locator('.pet-menu-row').evaluateAll(list=>list.map(r=>[r.querySelector('input').value,r.querySelector('select').value,r.querySelectorAll('select option').length]));
    assert.deepEqual(rows.map(r=>r[0]),['揉揉脸','跳个舞','打个盹'],'menu from the pack (bad and unknown entries dropped)');
    if(process.env.PET_SHOT){await page.locator('.pet-menu').scrollIntoViewIfNeeded();const b=await page.locator('.pet-menu').boundingBox();await page.screenshot({path:process.env.PET_SHOT,clip:{x:b.x-20,y:b.y-150,width:b.width+40,height:b.height+260}});}
    assert.equal(rows[1][1],'10');assert.equal(rows[0][2],12,'all 12 rows can be picked');
    // 在个性化里改：改名字、加一个动作、上移
    await page.locator('.pet-menu-row').nth(2).locator('input').first().fill('睡一觉');
    await page.getByRole('button',{name:'添加动作'}).click();
    await page.locator('.pet-menu-row').nth(3).locator('input').first().fill('转个圈');
    await page.locator('.pet-menu-row').nth(3).locator('input').nth(1).fill('晕了晕了');
    await page.locator('.pet-menu-row').nth(3).getByRole('button',{name:'↑'}).click();
    await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
    const deadline=Date.now()+6000;let call;
    while(Date.now()<deadline){call=await page.evaluate(()=>window.petCalls.at(-1));if(call?.[6]?.includes('转个圈'))break;await page.waitForTimeout(50);}
    const behavior=JSON.parse(call[6]);
    const label=id=>behavior.actions.find(a=>a.id===id)?.label;
    assert.deepEqual(behavior.menu.map(id=>label(id)||id),['揉揉脸','跳个舞','转个圈','睡一觉'],'edited menu order and names reach the pet window');
    const spin=behavior.actions.find(a=>a.label==='转个圈');assert.deepEqual(spin.say,['晕了晕了']);
    assert.equal(behavior.actions.find(a=>a.id==='dance').row,10);
    assert.ok(await page.evaluate(()=>window.petCalls.some(c=>c[4]?.startsWith('data:image/png;base64,'))),'atlas sent with the pet');
    // 重新打开个性化：保存过的菜单还在
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    await page.locator('.pet-menu-row').first().waitFor();
    assert.equal(await page.locator('.pet-menu-row').count(),4);
    assert.deepEqual(failures,[]);
    console.log('pet-actions: ok');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
