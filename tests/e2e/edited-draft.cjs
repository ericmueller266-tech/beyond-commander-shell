// Exercise the packaged isolated translator, CDP model check and final
// click against the existing WhatsApp and Signal Desktop browser fixtures.
const assert=require('node:assert/strict');
const {store,hooks}=require('./inject-host.cjs');
module.exports=async function editedDraft(page,{url,desktop=false,session}){
  const key='gm:translate:chat-tr-all-v3:'+(desktop?'file://':new URL(url).origin);
  const original=store[key], fetch=hooks.fetch;
  const editor=page.locator(desktop?'.ql-editor':'#box'),button=page.locator(desktop?'button[aria-label=Send]':'#send');
  const out='Very, very good.',short=out.slice(0,-1);
  try{
    for(const kind of ['period','emoji','word','rich-delete','han','han-removed','clear','switch','quote','late-quote','hidden','script','late',...(desktop?['opaque-quill','opaque-hidden']:[])]){
      let requests=0;
      const checks=[];
      store[key]={draft:'edge',sendMode:'quick',lang:'en',livePreview:false,reverse:'off',bubble:'off',
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
      hooks.fetch=async d=>{
        if(d.url.includes('/translate/translatetext'))requests++;
        return {status:200,url:d.url,headers:{'content-type':'application/json'},
          body:Buffer.from(JSON.stringify([{translations:[{text:out,to:'en'}]}])).toString('base64')};
      };
      hooks.verifyDraft=async d=>{
        checks.push([d.stage,d.text]);
        if(kind==='opaque-hidden' && d.stage==='send')await editor.evaluate(n=>{
          delete n.parentElement.__quill;
          n.insertAdjacentHTML('beforeend','<span hidden>旧中文</span>');
        });
        if(kind==='late' && d.stage==='send')await page.evaluate(()=>{window.staleDraft='保留中文';});
        if(kind==='late-quote' && d.stage==='send')await editor.evaluate(n=>{
          const q=document.createElement('div');q.className='module-quote';q.textContent='quote';
          n.closest('footer,.CompositionArea').prepend(q);q.remove();
        });
        return 'ok';
      };
      await page.goto(url);
      await page.locator('#bt-rail').waitFor({state:'attached'});
      let beat=async()=>{};
      if(desktop){
        const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
        const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'});
        beat=async()=>assert.ok((await session.send('Runtime.evaluate',{contextId:executionContextId,expression:'__sdGate.beat()'})).result.value);
      }
      await beat();
      await editor.fill('非常非常好');
      await editor.evaluate((n,desktop)=>{
        window.deliveries=[];
        window.model=n.innerText;
        if(!desktop){
          n.dataset.lexicalEditor='true';
          n.__lexicalEditor={getRootElement:()=>n,getEditorState:()=>({toJSON:()=>({root:{
            children:[{type:'paragraph',children:[{type:'text',text:window.staleDraft??window.model}]}]}})})};
          n.addEventListener('input',()=>window.model=n.innerText);
        }
        document.querySelector(desktop?'button[aria-label=Send]':'#send').addEventListener('click',()=>{
          deliveries.push(window.staleDraft??(desktop?n.innerText:window.model));
        });
      },desktop);
      if(desktop && (kind==='opaque-quill' || kind==='han'))await editor.evaluate(n=>{
        delete n.parentElement.__quill;
        if(n.__quill || window.Quill || !n.parentElement.__reactFiber$signal)throw Error('unexpected Quill fixture');
      });
      await editor.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor().catch(async e=>{
        console.error(kind,requests,checks,await page.locator('#ct-toast').allTextContents());throw e;
      });
      assert.deepEqual(checks,[['write',out]]);
      if(kind==='rich-delete')await editor.evaluate(n=>{
        n.addEventListener('keydown',e=>{
          if(e.key!=='Backspace')return;
          e.preventDefault();
          n.textContent=window.model=n.innerText.slice(0,-1);
        });
      });
      await editor.press('Control+End');
      await editor.press('Backspace');
      assert.equal(await editor.innerText(),short);
      if(kind==='word')await editor.pressSequentially(' indeed');
      if(kind==='han')await page.keyboard.insertText(' 很好');
      if(kind==='han-removed'){await page.keyboard.insertText('好');await editor.press('Backspace');}
      if(kind==='emoji')await page.keyboard.insertText(' 😊');
      if(kind==='clear'){
        await editor.press('Control+a');await editor.press('Backspace');await page.keyboard.insertText('New english');
      }
      if(kind==='switch')await page.evaluate(desktop=>{
        document.querySelector(desktop?'[data-id="demo-A"]':'#main [data-id]').dataset.id=desktop?'demo-B':'false_987654321@c.us_NEW';
      },desktop);
      if(kind==='quote')await editor.evaluate(n=>{
        const q=document.createElement('div');q.className='module-quote';q.textContent='quote';
        n.closest('footer,.CompositionArea').prepend(q);q.remove();
      });
      if(kind==='hidden')await page.evaluate(()=>{window.staleDraft='原文';});
      if(kind==='script')await editor.evaluate(n=>{
        n.textContent='Scripted';
        n.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
      });
      await beat();
      if(kind==='emoji')await button.click();else await editor.press('Enter');
      const success=['period','emoji','word','rich-delete','han-removed','clear','switch','quote'].includes(kind);
      if(success)await page.waitForFunction(()=>deliveries.length).catch(async e=>{
        console.error(kind,requests,checks,await page.locator('#ct-toast,#bt-main-guard-alert').allTextContents());throw e;
      });
      else if(kind==='han'){
        // 等第二次翻译确实完成，避免下一条用例接收到上一条的写入核验。
        await page.waitForFunction(({selector,out})=>document.querySelector(selector).innerText.trim()===out,
          {selector:desktop?'.ql-editor':'#box',out});
        await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
      }
      else await page.waitForTimeout(950);
      const expected=kind==='clear'?'New english':kind==='emoji'?short+' 😊':kind==='word'?short+' indeed':short;
      assert.equal(requests,kind==='han'?2:1,kind+' translation count');
      assert.deepEqual(await page.evaluate(()=>deliveries),success?[expected]:[],kind);
      if(success||kind==='late'||kind==='late-quote'||kind==='opaque-hidden')assert.deepEqual(checks,[['write',out],['send',expected]],kind);
      if(kind==='hidden'||kind==='opaque-quill')assert.deepEqual(checks,[['write',out]]);
      console.log('PASS edited draft',desktop?'Signal':'WA',kind);
    }
  }finally{store[key]=original;hooks.fetch=fetch;delete hooks.verifyDraft;}
};
