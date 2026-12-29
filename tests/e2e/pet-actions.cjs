// 桌宠包（pet.json）自带的动作和右键菜单：导入、在个性化里改、保存后交给桌宠窗口
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
// Poll from Node so the settings page keeps script-src 'self' even on older Playwright.
async function until(page, predicate, arg){
  const end=Date.now()+8000;
  while(!await page.evaluate(predicate,arg)){
    if(Date.now()>end)throw Error('Timed out: '+predicate.toString());
    await new Promise(resolve=>setTimeout(resolve,50));
  }
}
const ui=path.resolve(process.argv[2]);
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:900}});page.setDefaultTimeout(8000);
    const failures=[];page.on('pageerror',e=>failures.push(String(e)));
    await page.addInitScript(()=>{window.petCalls=[];window.aiCalls=[];
      // 假的 AI：画一张 4×2 的 8 帧图（每格一个彩色角色，背景透明）
      const fakeAi=async(key,png,action,model)=>{window.aiCalls.push([key,png.slice(0,22),action,model]);
        const c=document.createElement('canvas');c.width=1536;c.height=1024;const g=c.getContext('2d');
        for(let i=0;i<8;i++){g.fillStyle=`hsl(${i*45},80%,50%)`;g.beginPath();g.ellipse((i%4)*384+192,Math.floor(i/4)*512+300,90,140,0,0,7);g.fill();}
        return {png:c.toDataURL('image/png')};};
      // 指挥舱首页「AI 密钥」：一开始没有 OpenAI 密钥
      window.savedKeys=[];
      const aiKeys=async()=>[{id:'commander-v',name:'绘图',provider:'venice',model:'text-only'},...window.savedKeys.map(k=>({id:k.id,provider:k.provider,mask:'•••• '+k.key.slice(-4)}))];
      window.modelQueries=[];
      const petModels=async service=>{window.modelQueries.push(service);return {models:['fixture-edit-'+window.modelQueries.length]};};
      const aiKeySave=async r=>{
        if(window.holdSave){window.pendingSaves++;await window.holdSave;}
        if(window.failSave)return {ok:false,error:'fixture unavailable'};
        const id='commander-'+(window.savedKeys.length+1);
        window.savedKeys.push({...r,id});return {ok:true,id};
      };
      window.localCalls=[];window.bt=new Proxy({},{get:(o,k)=>k==='healthSnapshot'?async()=>({checks:[{id:'patch',name:'补丁状态',level:'ok',text:'正常'}],focus:[],issues:[],embedded:1,disconnected:0}):k==='healthFix'?async v=>{window.localCalls.push(v);return true;}:k==='configurePet'?async(...a)=>{window.petCalls.push(a);return true;}:k==='generatePetAction'||k==='generatePetPortrait'?fakeAi:k==='petModels'?petModels:k==='aiKeys'?aiKeys:k==='aiKeySave'?aiKeySave:k==='on'?()=>{}:()=>Promise.resolve(null)});});
    await page.route('https://beyond.ui/**',async r=>{const f=path.basename(new URL(r.request().url()).pathname)||'index.html',src=path.join(ui,f);if(fs.existsSync(src))await r.fulfill({path:src});else await r.abort();});
    await page.goto('https://beyond.ui/index.html');
    await page.evaluate(()=>document.querySelector('.splash')?.remove());
    await page.locator('#btnHealth').evaluate(n=>n.click());
    await page.getByRole('button',{name:'故障修复中心'}).click();
    const modes=page.getByLabel('性能模式',{exact:true});
    assert.deepEqual(await modes.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),['auto','balanced','eco','smooth']);
    await modes.selectOption('eco');
    assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-smooth')),true);
    await page.getByLabel('性能模式',{exact:true}).selectOption('balanced');
    await page.getByRole('button',{name:'修复布局并复检'}).click();
    await until(page,()=>window.localCalls.includes('repairLocal'));
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    const loaded=()=>page.evaluate(()=>[...document.scripts].map(n=>n.src.split('/').pop()).filter(n=>['pet-library.js','fflate.js','pet-editor.js'].includes(n)).sort());
    assert.deepEqual(await loaded(),[]);
    assert.deepEqual(await page.evaluate(()=>window.modelQueries),[]);
    await page.getByLabel('显示桌宠').check();
    await page.getByLabel('我的桌宠',{exact:true}).waitFor();
    assert.deepEqual(await loaded(),['fflate.js','pet-editor.js','pet-library.js']);
    await page.getByLabel('显示桌宠').uncheck();
    assert.equal(await page.locator('.pet-choices').count(),0);
    await page.getByLabel('显示桌宠').check();
    await page.getByLabel('我的桌宠',{exact:true}).waitFor();
    assert.deepEqual(await loaded(),['fflate.js','pet-editor.js','pet-library.js']);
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
    for(const [width,theme] of [[900,'light'],[560,'dark']]){
      await page.setViewportSize({width,height:620});
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await page.locator('.pet-menu').evaluate(e=>e.scrollIntoView({block:'start'}));
      const layout=await page.evaluate(()=>{
        const area=document.querySelector('#modalBody'), feedback=document.querySelector('#modalActions .feedback');
        const boxes=[...document.querySelectorAll('.pet-menu > .setrow select')].map(s=>s.getBoundingClientRect());
        const roam=document.querySelector('.pet-menu > .setrow input[type=checkbox]');
        return [boxes.length,boxes.every(b=>b.height>=30&&Math.abs(b.right-boxes[0].right)<2),
          !!roam&&roam.offsetWidth>=30,area.scrollWidth<=area.clientWidth+1,
          !!feedback&&feedback.getBoundingClientRect().top>=area.getBoundingClientRect().bottom];
      });
      assert.deepEqual(layout,[3,true,true,true,true],theme+' pet controls and status');
    }
    const stock=await page.evaluate(()=>[...document.querySelectorAll('#modalBody select,#modalBody input:not([type=file])')]
      .filter(n=>n.offsetWidth&&getComputedStyle(n).appearance==='auto').map(n=>n.type));
    assert.deepEqual(stock,[],'no unstyled controls in personalization');
    if(await page.evaluate(()=>CSS.supports('appearance','base-select')&&CSS.supports('selector(select:open)'))){
      const idle=page.getByLabel('待机',{exact:true});
      assert.equal(await idle.evaluate(n=>getComputedStyle(n).appearance),'base-select');
      await idle.click();
      await page.locator('#modalBody select:open').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('#modalBody select:open').waitFor({state:'hidden'});
      assert.ok(await idle.isVisible(),'closing a picker must keep the settings open');
    }
    await page.setViewportSize({width:1100,height:900});
    await page.evaluate(()=>delete document.documentElement.dataset.theme);
    const rows=await page.locator('.pet-menu-row').evaluateAll(list=>list.map(r=>[r.querySelector('input').value,r.querySelector('select').value,r.querySelectorAll('select option').length]));
    assert.deepEqual(rows.map(r=>r[0]),['揉揉脸','跳个舞','打个盹'],'menu from the pack (bad and unknown entries dropped)');
    if(process.env.PET_SHOT){await page.locator('.pet-menu').scrollIntoViewIfNeeded();const b=await page.locator('.pet-menu').boundingBox();await page.screenshot({path:process.env.PET_SHOT,clip:{x:b.x-20,y:b.y-150,width:b.width+40,height:b.height+260}});}
    assert.equal(rows[1][1],'10');assert.equal(rows[0][2],12,'all 12 rows can be picked');
    // 在个性化里改：改名字、加一个动作、上移
    await page.locator('.pet-menu-row').nth(2).locator('input').first().fill('睡一觉');
    // 用模板做一个新动作、再让 AI 画一个：图集多两行，菜单多两项
    await page.getByLabel('动作模板').selectOption('spin');
    await page.getByRole('button',{name:'用模板做新动作'}).click();
    await page.getByText('新动作「转圈」已加进右键菜单').waitFor();
    const models=page.getByLabel('桌宠图像模型',{exact:true});
    const services=page.getByLabel('桌宠图像服务',{exact:true});
    await services.selectOption('@saved:commander-v');
    await models.locator('option[value="fixture-edit-1"]').waitFor({state:'attached',timeout:4000});
    assert.equal(await models.locator('option[value="text-only"]').count(),0);
    await page.locator('[data-pet-refresh]').click();
    await models.locator('option[value="fixture-edit-2"]').waitFor({state:'attached',timeout:4000});
    assert.deepEqual(await page.evaluate(()=>window.modelQueries),['@saved:commander-v','@saved:commander-v']);
    await services.selectOption('');
    await models.selectOption('@manual');
    await page.getByLabel('自定义图像模型 ID').fill('example-image-v1');
    await page.getByLabel('AI 动作描述').fill('抱着爱心转圈');
    await page.getByLabel('AI 动作密钥').fill('sk-test');
    await page.evaluate(()=>{
      window.pendingSaves=0;
      window.holdSave=new Promise(resolve=>window.finishSave=resolve);
    });
    await page.getByRole('button',{name:'AI 画动作'}).dblclick();
    assert.equal(await page.evaluate(()=>{window.finishSave();window.holdSave=null;return window.pendingSaves;}),1);
    await page.getByText('新动作「抱着爱心转圈」已加进右键菜单').waitFor();
    // 填的密钥存进指挥舱；画图时界面不带密钥，主程序用存好的
    assert.deepEqual(await page.evaluate(()=>window.aiCalls.map(c=>[c[0],c[1],c[2]])),[['@saved:commander-1','data:image/png;base64,','抱着爱心转圈']]);
    assert.equal(await page.evaluate(()=>window.aiCalls[0][3]),'example-image-v1');
    assert.equal(await page.getByLabel('自定义图像模型 ID').inputValue(),'example-image-v1');
    assert.deepEqual(await page.evaluate(()=>window.savedKeys.map(k=>[k.provider,k.key])),[['openai','sk-test']]);
    assert.equal(await page.getByLabel('AI 动作密钥').count(),0,'saved key: no key field any more');
    await page.getByText('使用指挥舱里保存的 OpenAI 密钥（•••• test）').waitFor();
    await page.getByLabel('空闲时全屏漫游').check();
    await page.getByLabel('待机',{exact:true}).selectOption('12');
    await page.getByLabel('拖动',{exact:true}).selectOption('13');
    await page.locator('.pet-growth > summary').click();
    await page.getByRole('button',{name:'添加进化阶段'}).click();
    await page.getByRole('button',{name:'预览进化'}).first().click();
    await page.locator('.pet-growth canvas').first().waitFor({state:'visible'});
    assert.equal(await page.getByRole('button',{name:'AI 生成形象'}).count(),0,'advanced actions stay collapsed');
    await page.getByLabel('第 2 阶段 名称').fill('幼龙');
    await page.getByLabel('第 2 阶段 字数').fill('25');
    await page.getByLabel('第 2 阶段 动画').selectOption('ring');
    await page.locator('.pet-growth').getByText('更多设置',{exact:true}).first().click();
    await page.getByLabel('第 2 阶段 待机').selectOption('1');
    await page.getByLabel('第 2 阶段 拖动').selectOption('2');
    await page.getByLabel('第 2 阶段 点击').selectOption('dance');
    await page.getByLabel('第 2 阶段 活跃分钟').fill('30');
    await page.getByLabel('第 2 阶段 活跃分钟').blur();
    const img=await page.evaluate(()=>{const c=document.createElement('canvas');c.getContext('2d').fillRect(0,0,150,150);return c.toDataURL().split(',')[1];});
    for(const n of [2,3]){
      await page.getByLabel('第 '+n+' 阶段 图片').setInputFiles({name:'look.png',mimeType:'image/png',buffer:Buffer.from(img,'base64')});
      await until(page,i=>!document.querySelectorAll('.pet-growth canvas')[i].hidden&&Array.from(document.querySelectorAll('.pet-growth button')).filter(b=>b.textContent==='删除形象')[i].hidden===false,n-2);
    }
    // 上传的图片要经过图像服务做成桌宠形象，不是原图直接贴上去
    assert.equal(await page.evaluate(()=>window.aiCalls.length),3);
    assert(await page.evaluate(()=>window.aiCalls.slice(1).every(c=>c[2].includes('把参考图片里的角色做成桌面宠物形象'))));
    await page.getByText('AI 生成整条进化路线',{exact:true}).click();
    await page.getByLabel('整条进化路线描述').fill('逐步长出羽毛');
    await page.getByRole('button',{name:'生成缺少的形象'}).click();
    assert.equal(await page.evaluate(()=>window.aiCalls.length),3);
    await page.getByRole('button',{name:'确认生成 2 个形象'}).click();
    await page.getByText('路线生成完毕，保存后生效。').waitFor();
    assert.equal(await page.evaluate(()=>window.aiCalls.length),5);
    const [download]=await Promise.all([
      page.waitForEvent('download'),page.getByRole('button',{name:'导出桌宠和动作'}).click()
    ]);
    const packed=fs.readFileSync(await download.path());
    assert(!packed.includes(Buffer.from('sk-test')));
    const imported=await page.evaluate(async base64=>{
      const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
      const asset=await PetLibrary.pack(new File([bytes],'pet.zip'));
      return asset.behavior;
    },packed.toString('base64'));
    assert.equal(imported.stages.length,4);
    assert.equal(imported.stages[0].name,'幼龙');
    assert.equal(imported.stages[0].at,25);
    assert.deepEqual(['idle','drag','click','minutes'].map(k=>imported.stages[0][k]),[1,2,'dance',30]);
    assert.equal(imported.stages[0].fx,'ring');
    assert.equal(imported.stages[1].rgba.length,53248);
    assert.equal(imported.stages[2].rgba.length,53248);
    assert.equal(imported.stages[3].rgba.length,53248);
    assert.equal(imported.roam,true);
    assert.equal(imported.idle,12);
    assert.equal(imported.drag,13);
    assert(imported.actions.some(a=>a.label==='抱着爱心转圈' && a.row===13));
    const made=await page.locator('.pet-menu-row').evaluateAll(list=>list.slice(-2).map(r=>[r.querySelector('input').value,r.querySelector('select').value,r.querySelectorAll('select option').length]));
    assert.deepEqual(made,[['转圈','12',14],['抱着爱心转圈','13',14]],'new rows 13 and 14 picked for the new actions');
    const target=page.getByLabel('图集动作位置'),create=page.getByRole('button',{name:'用模板做新动作'});
    for(const value of ['14','15']){
      await create.click();await target.locator('option[value="'+value+'"]').waitFor({state:'attached'});
    }
    assert(await create.isDisabled());
    await target.selectOption('14');
    await page.getByLabel('动作模板').selectOption('spin');
    await page.getByRole('button',{name:'用模板替换'}).click();await page.getByText(/已替换第 15 行动作/).waitFor();
    assert.equal(await target.locator('option').count(),8);
    await page.getByLabel('待机',{exact:true}).selectOption('15');
    for(const expected of ['14','']){
      await target.selectOption('14');
      await page.getByRole('button',{name:'删除动作',exact:true}).click();
      await page.getByRole('button',{name:'确认删除第 15 行'}).click();
      await until(page,()=>document.querySelector('[aria-label="图集动作位置"]').value==='');
      assert.equal(await page.getByLabel('待机',{exact:true}).inputValue(),expected);
    }
    assert(await create.isEnabled());
    for(let i=0;i<2;i++)await page.locator('.pet-menu-row').last().getByRole('button',{name:'删除'}).click();
    await page.getByRole('button',{name:'添加菜单项'}).click();
    await page.locator('.pet-menu-row').nth(3).locator('input').first().fill('转个圈');
    await page.locator('.pet-menu-row').nth(3).locator('input').nth(1).fill('晕了晕了');
    await page.locator('.pet-menu-row').nth(3).getByRole('button',{name:'↑'}).click();
    await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('cmd:pet-image-models:v1')).models['']),'example-image-v1');
    const deadline=Date.now()+6000;let call;
    while(Date.now()<deadline){call=await page.evaluate(()=>window.petCalls.at(-1));if(call?.[6]?.includes('转个圈'))break;await page.waitForTimeout(50);}
    const behavior=JSON.parse(call[6]);
    assert.equal(behavior.stages[0].at,25);
    const label=id=>behavior.actions.find(a=>a.id===id)?.label;
    assert.deepEqual(behavior.menu.map(id=>label(id)||id),['揉揉脸','跳个舞','转个圈','睡一觉'],'edited menu order and names reach the pet window');
    const spin=behavior.actions.find(a=>a.label==='转个圈');assert.deepEqual(spin.say,['晕了晕了']);
    assert.equal(behavior.actions.find(a=>a.id==='dance').row,10);
    assert.ok(await page.evaluate(()=>window.petCalls.some(c=>c[4]?.startsWith('data:image/png;base64,'))),'atlas sent with the pet');
    // 保存后的图集是 14 行（原来 12 行 + 两个新动作），桌宠窗口收到的就是它
    const height=await page.evaluate(async()=>{const c=window.petCalls.filter(c=>c[4]?.startsWith('data:')).at(-1);const i=new Image();i.src=c[4];await i.decode();return [i.width,i.height];});
    assert.deepEqual(height,[768,104*14]);
    // 重新打开个性化：保存过的菜单还在
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    await page.locator('.pet-menu-row').first().waitFor();
    assert.equal(await page.locator('.pet-menu-row').count(),4);
    // 编辑后切换再选回同一只桌宠会把暂存版本带入预览，取消必须恢复已保存的菜单。
    const pets=page.getByLabel('我的桌宠',{exact:true}),savedPet=await pets.inputValue();
    const firstAction=page.locator('.pet-menu-row').first().locator('input').first();
    const originalName=await firstAction.inputValue();
    await firstAction.fill('仅预览');
    await page.locator('.pet-choices button').filter({hasText:'柯基'}).click();
    await until(page,()=>document.querySelector('[aria-label="我的桌宠"]').value==='');
    await pets.selectOption(savedPet);
    await until(page,()=>document.querySelector('.pet-menu-row input')?.value==='仅预览');
    const copies=await pets.locator('option').evaluateAll((options,id)=>options.filter(o=>o.value===id).length,savedPet);
    await page.getByRole('button',{name:'取消',exact:true}).click();
    await page.locator('#modalRoot').waitFor({state:'hidden'});
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    assert.equal(await firstAction.inputValue(),originalName,'cancel discards the preview even for the same skin id');
    assert.equal(copies,1,'one option per saved pet while editing');
    // 左键点它：改成「跳个舞」，保存后交给桌宠窗口
    await page.getByLabel('左键点它').selectOption('dance');
    await page.getByRole('button',{name:'保存',exact:true}).click();await page.locator('#modalRoot').waitFor({state:'hidden'});
    for(let t=Date.now();!await page.evaluate(()=>window.petCalls.some(c=>c[6]&&JSON.parse(c[6]).click==='dance'));){
      if(Date.now()-t>6000)throw Error('left-click choice did not reach the pet');await page.waitForTimeout(50);}
    // 内置桌宠：复制成自己的就能加动作
    await page.locator('#btnSettings').evaluate(n=>n.click());
    await page.getByRole('button',{name:'壁纸、标志与桌宠'}).click();
    await page.locator('.pet-choices button').filter({hasText:'柯基'}).click();
    await page.getByRole('button',{name:'复制成我的桌宠，自由加动作'}).click();
    await page.locator('.pet-menu-row').first().waitFor();
    await page.getByRole('button',{name:'用模板做新动作'}).click();
    await page.getByText(/已加进右键菜单/).waitFor();
    assert.equal(await page.locator('.pet-menu-row').count(),5);
    await page.getByText('AI 定制形象与风格',{exact:true}).click();
    const secret=page.getByLabel('图像 API 密钥',{exact:true});
    const upload=page.getByRole('button',{name:'上传并生成',exact:true});
    await page.getByLabel('AI 参考照片').setInputFiles({name:'copy.png',mimeType:'image/png',buffer:Buffer.from(img,'base64')});
    await secret.fill('second-fixture');
    const start=await page.evaluate(()=>{window.failSave=true;return window.aiCalls.length;});
    await upload.click();
    await page.getByText(/密钥没有保存.*fixture unavailable/).waitFor();
    assert.equal(await upload.isEnabled(),true);
    assert.equal(await secret.inputValue(),'second-fixture');
    assert.equal(await page.evaluate(()=>window.aiCalls.length),start);
    await page.evaluate(()=>{
      window.failSave=false;window.pendingSaves=0;
      window.holdSave=new Promise(resolve=>window.finishSave=resolve);
    });
    await upload.dblclick();
    const pending=await page.evaluate(()=>{window.finishSave();return window.pendingSaves;});
    await page.getByText('已生成，保存即可使用。',{exact:true}).waitFor();
    const result=await page.evaluate(n=>[window.savedKeys.length,window.aiCalls.slice(n).map(c=>c[0])],start);
    console.log('Pet receipt',JSON.stringify({pending,saved:result[0],generated:result[1].length,selected:result[1][0]==='@saved:commander-2'}));
    assert.deepEqual(result[1].slice(0,1),['@saved:commander-2'],'portrait uses newly saved account');
    assert.deepEqual([pending,...result],[1,2,['@saved:commander-2']],'one key save and one portrait per selection');
    await page.getByText('使用指挥舱里保存的 OpenAI 密钥（•••• ture）').waitFor();
    await page.locator('[data-pet-refresh]').click();
    await until(page,()=>window.modelQueries.at(-1)==='@saved:commander-2');
    assert.deepEqual(failures,[]);
    console.log('pet-actions: ok');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
