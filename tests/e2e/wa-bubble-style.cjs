const {attach,store,hooks}=require('./inject-host.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const prefs={mode:1,0:{fill:2,a:'#4643c4',b:'#8845c9'},1:{fill:2,a:'#fffaff',b:'#e8d9ff'}};
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com']={bubble:'google',draft:'google',reverse:'google',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,bubbleDesign:prefs};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([[['好的','Okay']]])).toString('base64')});
function message(side,original){
 const body='<div data-pre-plain-text="Alex"><span class="selectable-text copyable-text" dir="auto">'+original+'</span></div>';
 return '<div class="message-'+side+'"><div class="native"><div>'+'<div>'.repeat(7)+body+'</div>'.repeat(7)+'</div><div data-testid="msg-meta">9:27</div></div></div>';
}
(async()=>{
 const b=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 const page=await b.newPage({viewport:{width:820,height:410}});
 await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
 '<meta charset="utf-8"><style>body{background:#efeae2;font:16px Arial;padding:32px 94px 32px 32px} .native{width:fit-content;background:white;padding:10px;margin:20px;border-radius:4px}.message-out .native{background:#d9fdd3;margin-left:auto;margin-right:74px}[data-testid=msg-meta]{float:right;font:12px/14px Arial;margin-top:-19px}.selectable-text{color:#111}</style><div id="app"><div id="side"><div id="pane-side"></div></div><div id="main"><header><span title="Alex">Alex</span></header><div data-id="false_123456789@c.us_ABC"></div>'+message('in','Okay')+message('out','Sounds good')+'<footer><div style="height:44px;width:420px" contenteditable="true" role="textbox" data-testid="conversation-compose-box-input"></div></footer></div></div>'}):r.abort());
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));await attach(await page.context().newCDPSession(page),[]);
 await page.goto('https://web.whatsapp.com/');
 await page.waitForFunction(()=>document.querySelectorAll('.native .ct-row').length===2,null,{timeout:7000});
 await page.waitForTimeout(350);
 for(const side of ['in','out']){
   const bubble=page.locator('.message-'+side+' .native');
   const state=await bubble.evaluate(n=>{
     const row=n.querySelector('.ct-row'),time=n.querySelector('[data-testid=msg-meta]').getBoundingClientRect();
     const last=row.querySelector('.bt-ops button:last-child').getBoundingClientRect();
     return [n.dataset.btPaint,getComputedStyle(n).backgroundImage.includes('linear-gradient'),getComputedStyle(row).backgroundImage,
       getComputedStyle(n.querySelector('.selectable-text')).color===getComputedStyle(n).color,last.right<time.left&&last.bottom>time.top&&last.top<time.bottom];
   });
   assert.deepEqual(state,[side,true,'none',true,true]);
 }
 if(process.env.WA_SHOT)await page.screenshot({path:process.env.WA_SHOT});
 await require('./google-mini.cjs')(page,hooks);
 const tab=page.locator('#bt-rail [data-bt-action="appearance"]');
 if(await tab.isVisible())await tab.click();
 else{await page.locator('#bt-rail [data-bt-action="more"]').click();await page.locator('#bt-more-tools').getByText('外观',{exact:true}).click()}
 const panel=page.locator('#ct-appearance');
 const click=name=>panel.getByRole('button',{name,exact:true}).click({timeout:3000});
 await click('对方气泡');await click('图片');
 const png=await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
 await panel.locator('input[type=file]').setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
 await panel.getByText('更换图片').waitFor({timeout:3500});
 const bg=(side,pseudo=null)=>page.locator('.message-'+side+' .native').evaluate((n,p)=>getComputedStyle(n,p).backgroundImage,pseudo);
 assert.match(await bg('in','::before'),/data:image\/webp/);
 assert.match(await bg('out'),/gradient/);
 await click('恢复默认');
 assert.equal(await bg('in','::before'),'none');assert.equal(await bg('out'),'none');
 assert.equal(await page.locator('.message-out .native').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(217, 253, 211)');
 const openTool=id=>page.locator('#bt-rail [data-bt-action="'+id+'"]').evaluate(b=>b.click());
 await openTool('settings');
 assert.equal(await panel.count(),0);
 await openTool('appearance');
 assert.equal(await page.locator('#ct-settings').count(),0);
 await openTool('appearance');
 const input=page.locator('#bt-safe-composer');
 await input.click();
 await page.keyboard.insertText('مرحبا بكم');
 await page.locator('#ct-reverse').filter({hasText:'好的'}).waitFor({timeout:5000});
 await page.evaluate(()=>document.querySelector('footer').insertAdjacentHTML('beforeend','<button data-testid="emoji-picker">😀</button>'));
 await page.locator('#bt-strip').waitFor({state:'hidden',timeout:3000});
 await page.locator('[data-testid=emoji-picker]').click();
 await page.locator('[data-testid=emoji-picker]').evaluate(b=>b.remove());
 await page.locator('#ct-reverse').waitFor({timeout:3000});
 await input.click();await page.keyboard.press('Control+a');await page.keyboard.insertText('123 😀');
 await page.waitForTimeout(950);
 assert.equal(await page.locator('#ct-reverse').isVisible(),false);
 await openTool('tools');
 await page.getByRole('button',{name:'当前聊天',exact:true}).click({timeout:4000});
 await page.getByLabel('译文气泡颜色').selectOption('mint',{timeout:4000});
 await page.getByRole('button',{name:'保存当前聊天设置'}).click();
 const tint=async expected=>page.waitForFunction(color=>{
   const n=document.querySelector('.ct-row[data-bt-side]>span');
   return n&&getComputedStyle(n).backgroundColor===color;
 },expected,{timeout:4500});
 await tint('rgb(220, 252, 231)');
 await page.reload();
 await tint('rgb(220, 252, 231)');
 const switchTo=id=>page.locator('#main>[data-id]').evaluate((n,id)=>n.dataset.id='false_'+id+'@c.us_ABC',id);
 await switchTo('987654321');await tint('rgba(0, 0, 0, 0)');
 await switchTo('123456789');await tint('rgb(220, 252, 231)');
 assert.deepEqual(errors,[],'bubble rendering and reload must preserve page execution');
 console.log('PASS WhatsApp deep wrappers, native whole message background, foreground and time');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
