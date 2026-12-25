const assert = require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const host=require('./inject-host.cjs');
// Observe the closed shadow via DevTools. Keep the production bundles intact;
// all actions go through real mouse/keyboard input, never element.click().
async function panel(page, session) {
  await page.locator('#bt-safe-composer').waitFor({state: 'attached'});
  const {root} = await session.send('DOM.getDocument');
  const {nodeId} = await session.send('DOM.querySelector', {nodeId: root.nodeId, selector: '#bt-safe-composer'});
  const {node} = await session.send('DOM.describeNode', {nodeId, pierce: true});
  const {object} = await session.send('DOM.resolveNode', {backendNodeId: node.shadowRoots[0].backendNodeId});
  async function snapshot() {
    const {result, exceptionDetails} = await session.send('Runtime.callFunctionOn', {
      objectId: object.objectId, returnByValue: true,
      functionDeclaration: `function(){
        if(!this.host.isConnected)throw Error('panel detached');
        return Object.fromEntries([...this.querySelectorAll('[data-safe]')].map(el=>{
          const b=el.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2;
          return [el.dataset.safe, {value:el.value??el.textContent, disabled:el.disabled, x, y,
            visible:b.width>0&&b.height>0&&getComputedStyle(el).visibility==='visible',
            clickable:el.contains(this.elementFromPoint(x,y))}];
        }));
      }`
    });
    assert(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  async function until(predicate) {
    const deadline = Date.now() + 10000;
    let state;
    do {
      state = await snapshot();
      if (predicate(state)) return state;
      await page.waitForTimeout(40);
    } while (Date.now() < deadline);
    assert.fail(`Panel condition ${predicate} not reached: ${JSON.stringify(state)}`);
  }
  async function click(key, twice = false) {
    const state = await until(s => s[key]?.clickable && !s[key].disabled);
    const {x,y} = state[key];
    if (twice) await page.mouse.dblclick(x,y);
    else await page.mouse.click(x,y);
  }
  async function fill(key, value) {
    await click(key);
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(value);
    await until(s => s[key].value === value);
  }
  return {snapshot, until, click, fill};
}


(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  const page=await browser.newPage({viewport:{width:1280,height:820}});
  page.setDefaultTimeout(6500);
  const errors=[],log=[];
  page.on('pageerror', e=>errors.push(e.message));
  const url='https://web.whatsapp.com/',key='gm:translate:chat-tr-all-v3:https://web.whatsapp.com';
  host.hooks.sharedReplies=async()=>({revision:1,phrases:[],terms:[]});
  let output='Hello',hold;
  host.hooks.fetch=async d=>{
    if(hold)await hold;
    return {status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:output,to:'en'}]}])).toString('base64')};
  };
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html; charset=utf-8',body:html}):r.abort());
  const session=await page.context().newCDPSession(page);
  const native=()=>page.evaluate(()=>bodyText());
  const sent=()=>page.evaluate(()=>sent);
  let ui;
  const load=async(mode='quick',lang='en',livePreview=false)=>{
    host.store[key]={draft:'edge',lang,sendMode:mode,livePreview,reverse:'off',bubble:'off',
       btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    await page.goto(url);
    await mount(page);
    ui=await panel(page,session);
    await ui.until(s=>s.toggle.visible || s.restore.visible);
  };
  const fill=text=>ui.fill('field',text);
  const enter=()=>page.keyboard.press('Enter');
  const wait=text=>ui.until(s=>s.field.value===text);
  const expectSent=async text=>{
    await page.waitForFunction(()=>window.sent.length>0);
    await wait('');
    assert.deepEqual(await sent(),[text]);
  };
  const change=()=>page.evaluate(()=>{
    document.querySelector('#message').dataset.id='false_987654321@c.us_DEF';
    const title=document.querySelector('header span');
    title.title=title.textContent='Bob';
  });
  try {
    await host.attach(session,log);
    await load();
    await ui.until(s=>s.field.visible);
    const align=async()=>{
      await page.waitForFunction(()=>{
        const a=document.querySelector('#entry').getBoundingClientRect(),b=document.querySelector('#bt-safe-composer').getBoundingClientRect();
        return ['left','top','width','height'].every(k=>Math.abs(a[k]-b[k])<1);
      });
    };
    await align();
    await page.setViewportSize({width:970,height:670});
    await page.locator('main').evaluate(n=>{n.style.left='121px';n.style.right='170px';});
    await align();
    await page.locator('main').evaluate(n=>{n.style.left='140px';n.style.right='151px';});
    await align();
    await page.locator('#main footer').evaluate(n=>n.insertAdjacentHTML('afterbegin','<div data-testid="reply-context">Quoted<br>message</div>'));
    await fill('你好');
    const button=await ui.until(s=>s.send.clickable);
    const mic=await page.locator('#mic').boundingBox();
    assert(Math.abs(button.send.x-mic.x-mic.width/2)<1 && Math.abs(button.send.y-mic.y-mic.height/2)<1);
    await page.keyboard.press('Shift+Enter');await page.keyboard.insertText('再见');
    await wait('你好\n再见');
    await page.waitForFunction(()=>document.querySelector('#entry').offsetHeight>42);
    await align();
    assert.equal(await native(),'');
    await enter();await wait('Hello');
    assert.equal(await native(),'');
    await page.evaluate(()=>document.addEventListener('keydown',e=>{if(e.key==='Escape')window.siteEscape=true;}));
    await page.keyboard.press('Escape');await wait('Hello');
    assert(await page.evaluate(()=>window.siteEscape));
    await page.keyboard.press('Control+z');await wait('你好\n再见');
    await enter();await wait('Hello');
    await page.keyboard.press('End');await page.keyboard.type(' again');
    await wait('Hello again');
    await page.keyboard.press('Home');await page.keyboard.insertText('😊');
    await wait('😊Hello again');
    await page.keyboard.press('Control+z');await wait('Hello again');
    // Chromium may keep the space and the word in separate undo groups.
    // Each undo must shorten the suffix, never jump straight to the source.
    for(let previous='Hello again';previous!=='Hello';){
      await page.keyboard.press('Control+z');
      const now=(await ui.snapshot()).field.value;
      assert(now.startsWith('Hello') && previous.startsWith(now) && now.length<previous.length,now);
      previous=now;
    }
    await page.keyboard.press('Control+z');await wait('你好\n再见');
    await enter();await wait('Hello');
    await fill('Hello 中文');await enter();
    await ui.until(s=>s.status.value.includes('中文'));
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await page.keyboard.press('Control+z');await wait('Hello');
    await page.keyboard.press('Control+z');await wait('你好\n再见');
    await enter();await wait('Hello');
    await fill('Hello 😊');await ui.click('send',true);
    await expectSent('Hello 😊');
    assert(!(await page.evaluate(()=>edits.some(t=>/\p{Script=Han}/u.test(t)))));
    assert(log.filter(m=>m==='verifyDraft').length>=3);
    console.log('PASS inline layout, multiline, quote, review, native Escape, Ctrl+Z, Han rejection, one shot');
    const lines="One, let's go\nTwo\n\nFour 😊";
    const rootText=lines.split('\n').join('\n\n');
    for(const retry of [false,true]){
      await load();
      await page.evaluate(()=>useParagraphs());
      output=lines;
      await fill('一\n二\n\n四');await enter();await wait(lines);
      if(retry)host.hooks.verifyDraft=async()=> 'block';
      await ui.click('send');
      if(retry){
        await ui.until(s=>s.import.visible && s.status.value.includes('未发送'));
        assert.deepEqual(await sent(),[]);
        assert.equal(await native(),rootText);
        delete host.hooks.verifyDraft;
        await page.locator('#entry').click();await enter();
      }
      await expectSent(rootText);
    }
    await load();await page.evaluate(()=>useParagraphs());
    output='One\nTwo\nThree\nFour';
    host.hooks.verifyDraft=async()=> 'block';
    await fill('一\n二\n三\n四');await enter();await wait(output);await enter();
    await ui.until(s=>s.import.visible);
    delete host.hooks.verifyDraft;
    await page.evaluate(()=>{
      const el=document.querySelector('#entry');
      const root=el.__lexicalEditor.getEditorState()._nodeMap.get('root');
      const read=root.getTextContent.bind(root);
      root.constructor.prototype.getTextContent=()=>read()+'中文';
    });
    const failure=new Promise(resolve=>{host.hooks.readFailure=resolve;});
    await page.locator('#entry').click();await enter();
    assert.equal(await Promise.race([failure,page.waitForTimeout(3000)]),'mismatch');
    delete host.hooks.readFailure;
    assert.deepEqual(await sent(),[]);
    output='Hello';
    console.log('PASS Lexical paragraph fallback, blank line, native retry and stale root');
    await load();
    await page.evaluate(()=>{
      window.pulses=[];window.activeChat='123456789@c.us';
      window.require=name=>name==='WAWebChatCollection'?{ChatCollection:{getActive:()=>({id:{_serialized:activeChat}})}}:
        name==='WAWebChatStateBridge'?{sendChatStateComposing:id=>pulses.push(['on',id._serialized]),
          sendChatStatePaused:id=>pulses.push(['off',id._serialized])}:{};
    });
    await page.addStyleTag({content:'#entry{background:transparent}.line{background:rgb(36,38,38)}'});
    await fill('测试');await page.keyboard.press('Control+a');await page.keyboard.press('Backspace');
    await wait('');
    await fill('Hello');await enter();await expectSent('Hello');
    await fill('再来');
    await page.evaluate(()=>{window.activeChat='987654321@c.us';});
    await change();await wait('');
    assert.deepEqual(await page.evaluate(()=>pulses),Array.from({length:3},()=>[['on','123456789@c.us'],['off','123456789@c.us']]).flat());
    assert.equal(await page.locator('#bt-safe-composer').evaluate(el=>el.style.getPropertyValue('--composer-bg')),'rgb(36, 38, 38)');
    console.log('PASS inline typing on clear, dispatch and switch, native surface');
    await load();await fill('Plain text');await enter();await expectSent('Plain text');
    await load('quick','zh-CN');await fill('Merci 😊');await enter();await expectSent('Merci 😊');
    await load('quick','en',true);await fill('实时预览');
    await ui.until(s=>s.status.value==='Hello');
    assert.equal(await native(),'');
    await enter();await wait('Hello');
    await fill('Thanks, that works 😊');
    await page.evaluate(()=>{
      document.querySelector('#main footer').insertAdjacentHTML('afterbegin','<div data-testid="reply-context">新引用</div>');
      document.body.insertAdjacentHTML('beforeend','<div data-testid="emoji-picker" role="dialog"><button>😊</button></div>');
    });
    await page.waitForTimeout(600);
    await wait('Thanks, that works 😊');
    await enter();await expectSent('Thanks, that works 😊');
    await load();await fill('Hi');await page.locator('#face').click();
    await page.locator('[data-testid=emoji-picker] button').click();await wait('Hi😂');
    await ui.click('send');await expectSent('Hi😂');
    await load();await page.evaluate(()=>draft('原生草稿'));await ui.click('import');await ui.until(s=>s.field.visible && s.field.value==='原生草稿');
    await enter();await wait('Hello');assert.equal(await native(),'原生草稿');
    await page.evaluate(()=>draft('new text'));await ui.until(s=>s.import.visible);
    assert.equal(await native(),'new text');assert.deepEqual(await sent(),[]);
    await ui.click('native');await load();await ui.until(s=>s.restore.visible && !s.field.visible);
    await ui.click('restore');await ui.until(s=>s.field.visible);
    console.log('PASS foreign direct, emoji, restored draft conflict, remembered native mode');
    await load();
    await ui.click('field');
    await page.keyboard.press('@');
    await ui.until(s=>s.restore.visible);
    assert.equal(await native(),'@');
    await page.evaluate(()=>draft(''));
    await ui.click('restore');
    await ui.until(s=>s.field.visible);
    await ui.click('field');
    await session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
    await enter();
    await session.send('Input.insertText',{text:'你好'});
    await enter();
    assert.equal(await native(),'');
    assert.deepEqual(await sent(),[]);
    // Use generated files and a synthetic DataTransfer, never the OS clipboard.
    const filesOnly=await page.evaluate(code=>{
      const mixed=new DataTransfer();
      mixed.items.add(new File(['sample'],'shot.png',{type:'image/png'}));
      mixed.items.add(new File(['test'],'doc.txt',{type:'text/plain'}));
      mixed.setData('text/plain','中文原文');
      mixed.setData('text/html','<b>中文</b>');
      const event=eval('('+code+')')(mixed.files);
      const el=document.querySelector('#entry');
      let result;
      el.addEventListener('paste',e=>{
        e.preventDefault();e.stopImmediatePropagation();
        result=[...e.clipboardData.files].map(f=>f.name).concat(e.clipboardData.getData('text/plain'),e.clipboardData.getData('text/html'));
      },{once:true,capture:true});
      el.dispatchEvent(event);
      return result;
    },require('fs').readFileSync(path.join(process.argv[2],'bundle-isolated.js'),'utf8')
        .match(/function attachmentPaste\(files\)\{[\s\S]*?\n\}/)[0]);
    assert.deepEqual(filesOnly,['shot.png','doc.txt','','']);
    console.log('PASS temporary mention, IME selection and file-only paste payload');
    await load();
    await page.evaluate(()=>draft('原生中文草稿'));
    await ui.until(s=>s.import.visible);
    for(const kind of ['file','photo','video','voice']){
      await page.evaluate(kind=>{
        const container=document.createElement('div');
        container.id='media';
        if(kind==='voice')container.dataset.testid='ptt-recording';
        else container.setAttribute('role','dialog');
        const item=document.createElement(({file:'input',voice:'audio',photo:'img',video:'video'})[kind]);
        if(kind==='file'){
          item.type='file';
          const data=new DataTransfer();
          data.items.add(new File(['test'],'中文报价单.pdf',{type:'application/pdf'}));
          item.files=data.files;
        }
        const button=document.createElement('button');
        button.type='button';button.style.width='140px';
        button.ariaLabel=button.textContent='Send '+(kind==='voice'?'voice message':kind);
        button.onclick=()=>sent.push(kind);
        container.append(item,'中文文件名',button);
        (kind==='voice'?document.querySelector('#main footer'):document.body).append(container);
      },kind);
      await page.locator('#media button').click();
      await page.waitForFunction(()=>window.sent.length>0);
      assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[kind]);
      assert.equal(await native(),'原生中文草稿');
      await page.locator('#media').evaluate(n=>n.remove());
    }
    console.log('PASS independent pure file, picture, video and voice with unrelated Chinese draft');
    await load('strict');await fill('你好');await enter();await wait('Hello');
    let prompts=0;
    page.once('dialog',async d=>{prompts++;await d.dismiss();});
    await enter();assert.equal(prompts,1);assert.equal(await native(),'');
    page.once('dialog',async d=>{prompts++;await d.accept();});
    await enter();await expectSent('Hello');assert.equal(prompts,2);
    await load('direct');await fill('你好');await enter();await enter();await expectSent('Hello');
    await load('shortcut');await fill('你好');await enter();
    await ui.until(s=>s.status.value.includes('F8'));await page.keyboard.press('F8');await wait('Hello');
    assert.equal(await native(),'');
    await load();await fill('你好');
    let release;
    hold=new Promise(resolve=>{release=resolve;});
    await enter();await ui.until(s=>s.status.value.includes('正在翻译'));
    await change();release();hold=null;
    await wait('');assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await load();await fill('你好');await enter();await wait('Hello');
    let verified=false;
    host.hooks.verifyDraft=async ({stage})=>{if(stage==='send'){verified=true;await change();}return 'ok';};
    await enter();await wait('');delete host.hooks.verifyDraft;
    assert(verified);assert.deepEqual(await sent(),[]);
    await load();await fill('你好');await enter();await wait('Hello');
    host.hooks.verifyDraft=async()=> 'block';
    await enter();await ui.until(s=>s.import.visible);
    assert.deepEqual(await sent(),[]);await wait('Hello');delete host.hooks.verifyDraft;
    await load();
    await page.evaluate(()=>draft('原稿'));
    await ui.click('import');await ui.until(s=>s.field.visible);
    await enter();await wait('Hello');await enter();await expectSent('Hello');
    await load('direct');
    output='含中文的译文';
    await fill('不要发送');await enter();
    await ui.until(s=>s.status.value.includes('未写入'));
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    assert.deepEqual(await page.evaluate(()=>edits.filter(Boolean)),[]);
    output='Hello';
    await load();
    await page.evaluate(()=>{
      document.querySelector('#entry').addEventListener('paste',e=>{
        e.stopImmediatePropagation();e.preventDefault();draft('unexpected');
      },true);
    });
    await fill('写入测试');await enter();await wait('Hello');await enter();
    await ui.until(s=>s.import.visible);
    assert.equal(await native(),'unexpected');
    assert.deepEqual(await sent(),[]);await wait('Hello');
    console.log('PASS strict, direct, shortcut, late chat isolation, failed verification');
    assert.deepEqual(errors,[]);
  } catch(e){
    console.error(errors,log.slice(-9),await ui?.snapshot().catch(()=>null),await native(),await sent());
    throw e;
  } finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
