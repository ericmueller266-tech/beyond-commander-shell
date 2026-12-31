const assert=require('node:assert/strict');

module.exports=async function checkContactClicks(browser){
 const page=await browser.newPage({viewport:{width:320,height:420}});
 try{
   const row='module-conversation-list__item--contact-or-conversation';
   await page.setContent(`<!doctype html><div id="ct-ui"><div id="bt-rail"></div></div>
     <div role="button" class="${row}" data-id="A"><span>I'll send it</span></div>
     <div role="button" class="${row}" data-id="B"><span>发送了图片</span></div>
     <div role="button" id="other">Send feedback</div>`);
   await page.addScriptTag({content:require('../../tools/frontend-source.cjs').staticSource('inject/signal-desktop-guard.js')});
   await page.evaluate(()=>{
     window.__sdBoot=true;
     window.eventsSeen=[];
     for(const type of ['pointerdown','mousedown','click'])
       document.addEventListener(type,e=>eventsSeen.push([type,e.defaultPrevented]));
   });
   const received=[['pointerdown',false],['mousedown',false],['click',false]];
   async function check(selector,expected){
     await page.evaluate(()=>{__sdGate.beat();eventsSeen.length=0;});
     await page.locator(selector).click();
     assert.deepEqual(await page.evaluate(()=>eventsSeen),expected,selector);
   }
   for(const draft of [false,true]){
     if(draft)await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
       '<div class="CompositionArea"><div class="ql-editor" contenteditable="true">中文</div><button>Send</button></div>'));
     await check('[data-id=A] span',received);
     await check('[data-id=B] span',received);
     await check('#other',received);
   }
   await page.evaluate(()=>document.body.classList.add('module-left-pane'));
   await check('.CompositionArea button',[]);
   await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
     '<div role="dialog"><h2>添加消息</h2><canvas></canvas><textarea>中文</textarea><button>发送</button></div>'));
   await check('[role=dialog] button',[]);
   await page.evaluate(()=>document.querySelector('[role=dialog]').remove());
   await page.evaluate(row=>{
     const n=document.querySelector('[data-id=B]');
     n.style.cssText='position:fixed;left:0;top:175px;width:305px;height:60px';
     n.innerHTML='<span class="'+row+'__unread-indicator">1</span><div class="'+row+'__content__message__text">发送了图片</div>';
   },row);
   await page.locator('[data-id=B]').hover();
   const peek=page.locator('[data-sd-peek]');
   await peek.waitFor({timeout:4000});
   const a=await page.locator('[data-id=B]').boundingBox(),b=await peek.boundingBox();
   assert(b.x>=a.x+a.width||b.x+b.width<=a.x||b.y>=a.y+a.height||b.y+b.height<=a.y,'preview overlaps contact');
   await check('[data-id=B]',received);
   await page.evaluate(row=>{
     document.body.insertAdjacentHTML('beforeend','<div class="ConversationPanel"><div class="module-Timeline" style="overflow-y:auto;height:80px"></div></div>');
     document.addEventListener('click',e=>{
       const item=e.target.closest('.'+row);
       if(!item)return;
       document.querySelectorAll('.'+row).forEach(n=>n.classList.toggle(row+'--is-selected',n===item));
       const list=document.querySelector('.module-Timeline');
       list.closest('.ConversationPanel').dataset.conversationId=item.dataset.id;
       list.innerHTML='<div class="module-message__container" style="height:800px">hello</div>';
       list.scrollTop=45;
     });
   },row);
   await check('[data-id=A]',received);
   assert.equal(await page.locator('.module-Timeline').evaluate(n=>n.scrollTop),720);
   await page.locator('.module-Timeline').evaluate(n=>{n.scrollTop=60;n.firstChild.append('test')});
   assert.equal(await page.locator('.module-Timeline').evaluate(n=>n.scrollTop),60);
   await check('[data-id=B]',received);
   assert.equal(await page.locator('.module-Timeline').evaluate(n=>n.scrollTop),45);
   console.log('PASS Signal contact gestures, Chinese send guard and narrow preview');
 }finally{await page.close();}
};
