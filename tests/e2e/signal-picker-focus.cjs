const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {buildSync}=require('esbuild');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'signal-picker-'));
// 编译编辑器、启动浏览器之前也可能失败，临时目录归当前测试进程所有。
process.once('exit',()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
fs.copyFileSync(path.resolve(process.argv[2],'signal-desktop.js'),path.join(dir,'bundle-isolated.js'));
fs.writeFileSync(path.join(dir,'bundle-main.js'),'');
process.argv[2]=dir;
const {attach,hooks,store}=require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:file://']={
  livePreview:true,draft:'google',reverse:'google',bubble:'google',
  btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
};
const drafts=[];
let delayed;
let translationFailure;
hooks.fetch=async d=>{
  const request=new URL(d.url);
  const draft=request.searchParams.get('sl')==='zh-CN';
  if(draft){
    drafts.push(request.searchParams.get('q'));
    if(delayed){
      delayed.started.resolve();
      await delayed.finish.promise;
    }
  }
  if(draft && translationFailure instanceof Error)throw translationFailure;
  const body=JSON.stringify(draft?[[[translationFailure??'What is this? 😎',request.searchParams.get('q')]]]:[[['测试','Test']]]);
  return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(body).toString('base64')};
};

// A modal Radix popover restores its own trigger after the composer requests
// focus. Closing by removing a div and focusing Quill misses that handoff.
buildSync({
  nodePaths:process.env.NODE_PATH?.split(path.delimiter),
  stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import * as Popover from '@radix-ui/react-popover';
    window.sent=[];
    const q=new Quill('.ql-container',{modules:{keyboard:{bindings:{Enter:{
      key:'Enter',handler(){sent.push(q.getText().trim());return false;}
    }}}}});
    q.scroll.isEnabled=()=>['true','plaintext-only'].includes(q.root.contentEditable);
    q.root.contentEditable='plaintext-only';
    q.root.setAttribute('role','textbox');
    window.opens=window.closes=0;
    function Picker(){
      const [open,setOpen]=React.useState(false);
      return <Popover.Root modal open={open} onOpenChange={value=>{
        setOpen(value);
        if(value)opens++;
        else q.focus();
      }}>
        <Popover.Trigger id="faces" className="FunButton" aria-label="表情符号">☺</Popover.Trigger>
        <Popover.Portal>
          <Popover.Content aria-labelledby="faces" className="FunPopover"
            onCloseAutoFocus={()=>closes++} onEscapeKeyDown={e=>e.stopPropagation()}>
            <div className="FunPopover__Dialog">
              <div className="FunTabs__TabList" role="tablist">表情符号 贴纸 GIF</div>
              <div className="FunPanel">
                <input placeholder="搜索表情符号"/>
                <div role="gridcell">
                  <button type="button" className="FunItem__Button" onClick={()=>q.insertText(0,'😎','user')}>
                    <span className="FunStaticEmoji" data-emoji="😎">😎</span>
                  </button>
                </div>
              </div>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>;
    }
    createRoot(document.querySelector('#picker')).render(<Picker/>);
  `},
  bundle:true,define:{'process.env.NODE_ENV':'"production"'},outfile:path.join(dir,'picker.js')
});
fs.copyFileSync(require.resolve('quill/dist/quill.js'),path.join(dir,'quill.js'));
const html=path.join(dir,'background.html');
fs.writeFileSync(html,`<!doctype html><meta charset="utf-8"><style>
  .CompositionArea{display:flex;margin-top:300px}.ql-editor{width:460px;min-height:38px}
  .FunPopover{background:white;padding:10px}
</style>
<div data-id="A" class="module-conversation-list__item--contact-or-conversation--is-selected"></div>
<div class="CompositionArea"><div id="picker"></div><div data-testid="CompositionInput"><div class="ql-container"></div></div></div>
<script src="quill.js"></script><script src="picker.js"></script>`);

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  try{
    async function openSignal(){
      const page=await browser.newPage();
      page.setDefaultTimeout(5000);
      const session=await page.context().newCDPSession(page);
      await attach(session,[]);
      await page.goto(pathToFileURL(html).href);
      await page.locator('#ct-ui').waitFor({state:'attached'});
      const frameId=(await session.send('Page.getFrameTree')).frameTree.frame.id;
      const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId,worldName:'bt_patch'});
      assert.equal((await session.send('Runtime.evaluate',{contextId,expression:'__sdGate.beat()'})).result.value,true);
      const panel=await require('../fixtures/safe-panel.cjs')(page,session);
      return {page,panel};
    }
    const {page,panel}=await openSignal();
    await page.evaluate(()=>Quill.find(document.querySelector('.ql-container')).setText('😝','silent'));
    await panel.checkNativeResidue(hooks,'.ql-editor','😝');
    const faces=page.locator('#faces'),emoji=page.locator('.FunStaticEmoji');
    async function closeAndPressEnter(outside,expected){
      if(outside)await page.mouse.click(790,370);
      else await page.keyboard.press('Escape');
      // Let Radix finish its own unmount event. Never focus either editor here.
      await page.waitForFunction(n=>closes===n,expected);
      await page.keyboard.press('Enter');
      await page.waitForFunction(n=>opens>n || document.activeElement.id==='bt-safe-composer',expected);
      assert.equal(await page.evaluate(()=>opens),expected,'Enter reopened the emoji picker');
    }
    await panel.fill('field','这是什么 ');
    await panel.checkActionMenu();
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    await faces.click();
    await emoji.click();
    await panel.until(s=>s.field.value==='这是什么 😎');
    // Stay open past the idle preview interval. A modal hides its owner,
    // which must not be reported as a changed reply or a missing chat.
    await page.waitForTimeout(750);
    assert.equal(drafts.includes('这是什么 😎'),false);
    assert.equal((await panel.snapshot()).field.visible,true);
    const readReview=await panel.watchReview();
    await closeAndPressEnter(false,1);
    // 按钮一旦可以确认，绿盾就要同时标明目标语言，不能依赖下一帧补齐。
    const reviewed=await panel.until(s=>s.field.focused && s.field.value==='What is this? 😎' &&
      !s.field.busy && s.send.label==='确认发送');
    assert.equal(await readReview(),'核对 · 英语','first confirmation must already identify the reviewed language');
    assert.equal(reviewed.shield.value,'');
    assert.match(reviewed.shield.label,/核对.*英语/);
    assert.doesNotMatch(reviewed.status.value,/输入区或引用已变化/);
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    assert.equal((await page.locator('.ql-editor').innerText()).trim(),'');
    assert.equal(drafts.filter(text=>text==='这是什么 😎').length,1);
    await faces.click();
    await page.locator('.FunPanel input').fill('微笑');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    await emoji.click();
    await panel.until(s=>s.field.value==='What is this? 😎😎');
    await closeAndPressEnter(true,2);
    await page.waitForFunction(()=>sent.length);
    assert.deepEqual(await page.evaluate(()=>sent),['What is this? 😎😎']);
    await panel.until(s=>!s.field.busy && !s.field.value);
    await panel.fill('field','Next');
    await faces.click();
    await page.locator('.FunPanel input').waitFor();
    await closeAndPressEnter(false,3);
    await page.waitForFunction(()=>sent.length===2);
    assert.deepEqual(await page.evaluate(()=>sent),['What is this? 😎😎','Next']);
    await panel.until(s=>!s.field.busy && !s.field.value);
    await page.evaluate(()=>Quill.find(document.querySelector('.ql-container')).setText('','silent'));
    for(const manual of [false,true]){
      const source=manual?'手动翻译':'慢速翻译';
      delayed={started:Promise.withResolvers(),finish:Promise.withResolvers()};
      await panel.fill('field',source);
      if(manual)await page.keyboard.press('Enter');
      await Promise.race([delayed.started.promise,page.waitForTimeout(5000)]);
      assert.equal(drafts.at(-1),source);
      await faces.click();
      await page.locator('.FunPanel input').waitFor();
      delayed.finish.resolve();
      delayed=null;
      await page.waitForTimeout(450);
      await page.keyboard.press('Escape');
      await page.waitForFunction(n=>closes===n,manual?5:4);
      await panel.until(s=>s.field.focused && s.field.value===source);
      assert.doesNotMatch((await panel.snapshot()).status.value,/输入区或引用已变化/);
    }
    await panel.fill('field','Draft A');
    await faces.click();
    await page.locator('.FunItem__Button').press('Enter');
    await panel.until(s=>s.field.value==='Draft A😎');
    assert.equal(await page.locator('.FunPopover').count(),1);
    const selected=page.locator('[data-id]');
    await selected.evaluate(row=>row.dataset.id='B');
    await panel.until(s=>!s.field.value);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>closes===6);
    await panel.fill('field','Draft B');
    await selected.evaluate(row=>row.dataset.id='A');
    await panel.until(s=>s.field.value==='Draft A😎');
    assert.equal((await page.locator('.ql-editor').innerText()).trim(),'');
    assert.deepEqual(await page.evaluate(()=>sent),['What is this? 😎😎','Next']);
    const viewport=page.locator('.ql-container');
    await page.addStyleTag({content:`
      html,body{height:100%;margin:0}
      .CompositionArea{position:fixed;bottom:8px;margin:0;align-items:flex-end}
      .ql-clipboard,.ql-tooltip{position:absolute;left:-10000px}
      .ql-container{max-height:72px;overflow-y:auto;width:275px}
      .ql-editor{box-sizing:border-box;width:100%}
    `});
    await page.waitForFunction(()=>document.querySelector('#bt-safe-composer').getBoundingClientRect().width===275);
    const multiline=Array.from({length:12},(_,i)=>'Message '+i).join('\n');
    await panel.fill('field',multiline);
    await panel.until(s=>s.field.height>40);
    const {field,shield,send}=await panel.snapshot();
    const box=await viewport.boundingBox();
    for(const item of [field,shield,send]){
      assert(item.clickable && item.y-item.height/2>=box.y-1 && item.y+item.height/2<=box.y+box.height+1,
        'input and controls should stay in the visible Signal editor');
    }
    assert(field.scrollHeight>field.height);
    assert.equal(await viewport.evaluate(n=>n.scrollHeight>n.clientHeight),false,'no second scrollbar');
    await page.keyboard.press('Control+End');
    await panel.until(s=>s.field.scrollTop>0);
    await panel.fill('field','Short');
    await panel.until(s=>s.field.height===21 && s.field.scrollHeight<=21);
    assert.equal((await page.locator('.ql-editor').innerText()).trim(),'');
    console.log('PASS Signal modal picker focus, translation, reviewed send and narrow multiline editor');
    // Keep Quill, the native Enter binding and the packaged Signal adapter in
    // the loop. Hold only the host response where a real race can occur.
    const history=()=>page.evaluate(()=>sent.slice(2));
    const native=()=>page.evaluate(()=>Quill.find(document.querySelector('.ql-container')).getText().trim());
    delayed={started:Promise.withResolvers(),finish:Promise.withResolvers()};
    await panel.fill('field','前一条尚在翻译');
    await page.keyboard.press('Enter');
    await Promise.race([delayed.started.promise,page.waitForTimeout(5000)]);
    assert.equal(drafts.at(-1),'前一条尚在翻译');
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('The next message');
    delayed.finish.resolve();
    delayed=null;
    await panel.until(s=>s.field.value==='The next message' && !s.field.busy);
    await panel.click('send',true);
    await page.waitForFunction(()=>sent.length===3);
    await panel.until(s=>!s.field.busy && !s.field.value);
    await panel.fill('field','Another message');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>sent.length===4);
    await panel.until(s=>!s.field.busy && !s.field.value);
    assert.deepEqual(await history(),['The next message','Another message']);
    console.log('PASS Signal pending translation cannot replace new input, double-click and repeated Enter submit once each');
    await page.evaluate(()=>Quill.find(document.querySelector('.ql-container')).setText('','silent'));
    // A second isolated renderer starts with the same selected row ID. No
    // draft or approval from this renderer may be reused by the other one.
    const {page:other,panel:separate}=await openSignal();
    await separate.until(s=>s.field.clickable && !s.field.value);
    await page.bringToFront();
    const blocked=Promise.withResolvers(),resume=Promise.withResolvers();
    hooks.verifyDraft=async d=>{
      if(d.stage==='send'){blocked.resolve();await resume.promise;}
      return 'ok';
    };
    await panel.fill('field','Pending A');
    await page.keyboard.press('Enter');
    await Promise.race([blocked.promise,page.waitForTimeout(5000).then(()=>assert.fail('Signal send verification never started'))]);
    await other.bringToFront();
    assert.equal((await separate.snapshot()).field.value,'');
    await separate.fill('field','Another profile');
    await page.bringToFront();
    // A reused editor now belongs to B. The late result for A must neither
    // press Enter there nor erase text the site has restored for B.
    await selected.evaluate(row=>{
      row.dataset.id='B';
      Quill.find(document.querySelector('.ql-container')).setText('Native B','silent');
    });
    await panel.until(s=>s.field.value==='Draft B');
    await panel.fill('field','会话乙 😃');
    resume.resolve();
    delete hooks.verifyDraft;
    await panel.until(s=>s.field.value==='会话乙 😃' && !s.field.busy);
    await selected.evaluate(row=>row.dataset.id='A');
    await panel.until(s=>s.field.value==='Pending A');
    await selected.evaluate(row=>row.dataset.id='B');
    await panel.until(s=>s.field.value==='会话乙 😃');
    assert.deepEqual(await history(),['The next message','Another message']);
    assert.equal(await native(),'Native B');
    assert.deepEqual(await other.evaluate(()=>sent),[]);
    assert.equal((await separate.snapshot()).field.value,'Another profile');
    await other.close();
    console.log('PASS Signal isolated renderers and chat switch during final verification retain drafts and cancel stale send');
    await page.evaluate(()=>Quill.find(document.querySelector('.ql-container')).setText('','silent'));
    for(const [text,failure] of [
      ['通道错误',new Error('network failed')],['通道超时',new Error('timeout')],['没有结果',''],['语言不对','原文没有翻译']
    ]){
      translationFailure=failure;
      await panel.fill('field',text);
      await page.keyboard.press('Enter');
      await panel.until(s=>drafts.at(-1)===text && s.field.value===text && /翻译失败|重译后仍/.test(s.status.value));
      assert.equal(await native(),'');
      assert.deepEqual(await history(),['The next message','Another message']);
    }
    translationFailure=undefined;
    console.log('PASS Signal transport failure, timeout response, empty and wrong-language translation retain draft');
    await page.evaluate(()=>{
      const dialog=document.createElement('div');
      dialog.role='dialog';
      dialog.innerHTML='<form><input type="search"><input autocomplete="username"><input type="tel"><input autocomplete="one-time-code"><input aria-label="修改联系人姓名"><button>确定</button></form>';
      window.formCount=0;
      dialog.firstChild.onsubmit=e=>{e.preventDefault();formCount++;};
      document.body.append(dialog);
    });
    const fields=page.locator('[role=dialog] form input');
    const values=['搜索关键词','test@example.org','+12025550123','123456','新名字'];
    for(const [i,value] of values.entries()){
      const field=fields.nth(i);
      await field.fill(value);
      await field.press('Enter');
      assert.equal(await field.inputValue(),value);
      assert.equal(await page.evaluate(()=>formCount),i+1);
    }
    await fields.evaluateAll(nodes=>nodes.forEach(n=>n.remove()));
    await page.locator('[role=dialog] form button').click();
    assert.equal(await page.evaluate(()=>formCount),values.length+1);
    assert.deepEqual(await history(),['The next message','Another message']);
    assert.equal(await native(),'');
    console.log('PASS Signal search, login, phone, verification, rename and button-only dialog are independent of chat');

    const {page:sample,panel:composer}=await openSignal();
    const icons='🥹😁😄';
    await composer.fill('field','Hi ');
    await sample.locator('#faces').click();
    const item=sample.locator('.FunStaticEmoji');
    for(const glyph of icons){
      await item.evaluate((span,c)=>{span.dataset.emoji=span.textContent=c;},glyph);
      await item.click();
    }
    await composer.until(s=>s.field.value==='Hi '+icons);
    assert.equal(await sample.locator('.ql-editor').innerText().then(s=>s.trim()),'');
    await sample.keyboard.press('Escape');
    await sample.waitForFunction(()=>closes===1);
    await sample.waitForFunction(()=>[...document.fonts].some(f=>f.family.includes('Commander Pictographs') && f.status==='loaded'));
    const family=(await composer.snapshot()).field.fontFamily;
    assert.match(family,/Segoe UI Emoji.*Commander Pictographs/);
    // The runner's system font can already cover these. Also draw the packaged
    // face alone and distinguish each glyph from the missing-character box.
    for(const fonts of [family,'"Commander Pictographs"']){
      const distinct=await sample.evaluate(async ({fonts,icons})=>{
        await document.fonts.ready;
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=64;
        const ctx=canvas.getContext('2d');
        ctx.font='32px '+fonts;
        return new Set([...'\u{10ffff}'+icons].map(icon=>{
          ctx.clearRect(0,0,64,64);
          ctx.fillText(icon,2,44);
          return canvas.toDataURL();
        })).size;
      },{fonts,icons});
      assert.equal(distinct,4,'each picker glyph must render distinctly');
    }
    await composer.click('field');
    await sample.keyboard.press('Enter');
    await sample.waitForFunction(()=>sent.length===1);
    assert.deepEqual(await sample.evaluate(()=>sent),['Hi '+icons]);
    console.log('PASS Signal native emoji use offline fallback and submit original text once');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
