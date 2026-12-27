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
  const body=JSON.stringify(draft?[[['What is this? 😎','这是什么 😎']]]:[[['测试','Test']]]);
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
    await faces.click();
    await emoji.click();
    await panel.until(s=>s.field.value==='这是什么 😎');
    // Stay open past the idle preview interval. A modal hides its owner,
    // which must not be reported as a changed reply or a missing chat.
    await page.waitForTimeout(750);
    assert.equal(drafts.includes('这是什么 😎'),false);
    assert.equal((await panel.snapshot()).field.visible,true);
    await closeAndPressEnter(false,1);
    // 译文先写进文本框，下一帧才绘制确认按钮和绿盾。用同一帧核对三者。
    const reviewed=await panel.until(s=>s.field.focused && s.field.value==='What is this? 😎' &&
      !s.field.busy && s.send.label==='确认发送');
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
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
