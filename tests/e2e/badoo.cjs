const {attach,store,hooks}=require('./inject-host.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const origin='https://usc1.badoo.com';
store['gm:translate:chat-tr-all-v3:'+origin]={bubble:'google',draft:'google',reverse:'google',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,livePreview:false};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([[['测试译文','Hello']]])).toString('base64')});
function row(side,text){
 return '<div class="chat-message"><div class="csms-chat-message-item csms-chat-message-item--'+side+'"><div class="csms-chat-bubble csms-chat-bubble--'+side+'"><div class="csms-chat-bubble-simple__content"><div class="csms-chat-message-content-text"><div class="quote">Quoted sample</div><div class="csms-chat-message-content-text__message"><span class="csms-text-break-words">'+text+'</span></div></div></div></div><button class="csms-chat-message-item-status">Status</button></div></div>';
}
(async()=>{
 const b=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 const page=await b.newPage();
 page.setDefaultTimeout(6000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
 '<meta charset="utf-8"><style>body{padding:100px}.chat-message{margin-bottom:30px}textarea{width:400px;height:40px}button{min-width:40px;height:30px}</style><div class="page chat"><div class="csms-chat-messages">'+row('in','Hello there')+row('out','See you soon')+'</div><div class="chat-footer"><form class="csms-chat-composer-frame"><div class="csms-chat-composer-frame__action"><button type="button" id="camera" class="csms-chat-composer-action csms-chat-composer-action--base"></button></div><div class="csms-chat-composer-frame__content"><textarea class="csms-chat-controls-base-input-message__field"></textarea></div><div class="csms-chat-composer-frame__action"><div><button id="send" type="button" class="csms-chat-composer-action csms-chat-composer-action--active"></button></div></div></form></div></div><script>window.sent=0;window.cam=0;document.querySelector("#send").onclick=()=>window.sent++;document.querySelector("#camera").onclick=()=>window.cam++</script>'}):r.abort());
 await attach(await page.context().newCDPSession(page),[]);
 await page.goto(origin+'/pt/messages/test-thread');
 await page.waitForFunction(()=>document.querySelectorAll('.ct-row').length===2,null,{timeout:6000});
 assert.equal(await page.locator('.quote .ct-row,.csms-chat-message-item-status .ct-row').count(),0);
 await page.locator('#bt-rail [data-bt-action="replyClock"]').waitFor({state:'attached'});
 for(const id of ['phoneShot','media','crm'])assert.equal(await page.locator('#bt-rail [data-bt-action="'+id+'"]').count(),0);
 assert.equal(await page.locator('#bt-more-tools [aria-label="固定截屏"]').count(),0);
 const input=page.locator('.csms-chat-controls-base-input-message__field');
 await input.fill('Hello friend');
 await page.locator('#ct-reverse').filter({hasText:'测试译文'}).waitFor();
 await input.fill('你好');
 await page.locator('#camera').click();
 await page.locator('#send').click();
 assert.equal(await page.evaluate(()=>window.cam),1);
 assert.equal(await page.evaluate(()=>window.sent),0);
 for(const path of ['/login','/profile/123','/messages/']){
   await page.goto(origin+path);
   await input.fill('你好');
   await page.locator('#send').click();
   assert.equal(await page.evaluate(()=>window.sent),1,path);
   assert.equal(await page.locator('.ct-row').count(),0,path);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS Badoo chat rows, reverse, send protection, attachment controls');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});