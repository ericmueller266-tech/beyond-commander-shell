const assert=require('node:assert/strict');

module.exports=async function checkEscape(browser){
 const page=await browser.newPage();
 try{
   await page.setContent(`<!doctype html>
     <div class="module-conversation-list__item--contact-or-conversation--is-selected" data-id="A"></div>
     <div class="ConversationPanel"><div class="CompositionArea">
       <div class="ql-editor" contenteditable="true"><br></div>
     </div></div>`);
   await page.addScriptTag({content:require('../../tools/frontend-source.cjs').staticSource('inject/signal-desktop-guard.js')});
   await page.evaluate(()=>{
     window.keys=[];
     window.__sdPending=()=>true;
     function listen(e){
       if(this===window&&e.key==='Escape')keys.push('native');
       if(e.ctrlKey&&e.shiftKey&&e.key==='C'&&e.code==='KeyC'){
         keys.push(this===window?'window':'document');
         e.preventDefault();
         e.stopPropagation();
       }
     }
     window.addEventListener('keydown',listen);
     window.useDocument=()=>document.addEventListener('keydown',listen);
   });
   const editor=page.locator('.ql-editor');
   async function press(expected,label){
     await editor.press('Escape');
     assert.deepEqual(await page.evaluate(()=>keys.splice(0)),[expected],label);
   }
   assert.equal(await page.evaluate(()=>__sdGate.ready()),false);
   await press('window','heartbeat absent and translation pending');
   await page.evaluate(()=>{
     document.body.insertAdjacentHTML('beforeend','<div id="ct-ui"><div id="bt-rail"></div></div>');
     window.__sdBoot=true;
     __sdGate.beat();
     document.querySelector('.CompositionArea').insertAdjacentHTML('beforeend',
       '<button class="AttachmentButton">+</button><button class="RecordingButton">Mic</button>');
   });
   await press('window','persistent tools');
   await editor.fill('\u200b\u200c\u200d\ufeff  ');
   await press('window','invisible draft');
   for(const attr of ['role="dialog"','role="menu"','class="module-emoji-picker"','class="FunPopover"','class="module-quote"','id="lightbox"']){
     await page.evaluate(attr=>document.querySelector('.CompositionArea').insertAdjacentHTML('beforeend','<div data-overlay '+attr+'>open</div>'),attr);
     await press('native',attr);
     await page.locator('[data-overlay]').evaluate(n=>n.remove());
   }
   await page.evaluate(()=>{
     document.body.insertAdjacentHTML('beforeend','<div role="dialog" style="visibility:hidden">hidden</div><div role="menu"></div>');
     window.__sdSending=()=>true;
   });
   await press('native','outgoing send');
   await page.evaluate(()=>{window.__sdSending=()=>false;useDocument();});
   await press('document','legacy shortcut and hidden overlays');
   await editor.fill('draft');
   await press('native','real draft');
   await editor.fill('');
   await page.locator('[data-id]').evaluate(n=>n.remove());
   await press('native','no active conversation');
   console.log('PASS Signal Escape shortcuts, pending translation, blank drafts, overlays and outgoing send');
 }finally{await page.close();}
};
