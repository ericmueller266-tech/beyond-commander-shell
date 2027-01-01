const assert = require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const host=require('./inject-host.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const portalContents=require('../fixtures/page-structure.cjs');
const capturedEdit=require('../fixtures/wa-edit-portal.json');
const nestedEdit=require('../fixtures/wa-edit-nested-portal.json');
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  const page=await browser.newPage({viewport:{width:1280,height:820}});
  page.setDefaultTimeout(6500);
  const errors=[],log=[];
  page.on('pageerror', e=>errors.push(e.message));
  const url='https://web.whatsapp.com/',key='gm:translate:chat-tr-all-v3:https://web.whatsapp.com';
  host.hooks.sharedReplies=async()=>({revision:1,phrases:[],terms:[]});
  let output='Hello',hold,attempts=0,firstOutput;
  host.hooks.fetch=async d=>{
    if(hold)await hold;
    const result=attempts++===0 && firstOutput ? firstOutput : output;
    return {status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:result,to:host.store[key].lang}]}])).toString('base64')};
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
    await ui.until(s=>s.shield.visible && s.field.visible);
  };
  const fill=text=>ui.fill('field',text);
  const enter=()=>page.keyboard.press('Enter');
  const wait=text=>ui.until(s=>s.field.value===text && (text!=='' || !s.field.busy));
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
  const returnToFirst=()=>page.evaluate(()=>{
    document.querySelector('#message').dataset.id='false_123456789@c.us_NEW';
    const title=document.querySelector('header span');
    title.title=title.textContent='Alice';
  });
  try {
    await host.attach(session,log);
    if(process.argv.includes('--platform-soak')){
      await load();
      await require('../fixtures/platform-soak.cjs')(page,session,ui,'WhatsApp',
        ()=>({count:sent.length,last:sent.at(-1),draft:bodyText()}));
      assert.deepEqual(errors,[]);
      return;
    }
    {
      // Deliver a host setting while the field still owns focus. Opening a
      // menu instead would let Chromium finish composition before the change.
      const applyLanguage=async lang=>{
        const {frameTree}=await session.send('Page.getFrameTree');
        const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
        const changes={'commander:apply':{newValue:{lang}}};
        const response=await session.send('Runtime.evaluate',{contextId:executionContextId,
          expression:'__btEvent("storage",'+JSON.stringify(changes)+')'});
        assert(!response.exceptionDetails,response.exceptionDetails?.exception?.description);
        assert.equal(response.result.value,true);
        await page.waitForFunction(lang=>document.querySelector('#bt-rail .bt-rail-brand')?.dataset.language===lang,lang);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      };
      const cases=[];
      for(const kind of ['unchanged','manual','ime','parked']){
        await load();
        if(kind==='manual')await require('../fixtures/translation-pane.cjs')(page);
        await fill('最初的原文');await enter();await wait('Hello');
        if(kind==='manual'||kind==='parked')await fill('Hello 新内容');
        if(kind==='parked'){await change();await wait('');}
        if(kind==='ime'){
          await page.keyboard.press('End');
          await session.send('Input.imeSetComposition',{text:'xin',selectionStart:3,selectionEnd:3});
          await wait('Helloxin');
        }
        if(kind==='manual')await page.locator('select[aria-label="发送语言"]').selectOption('de',{force:true});
        else await applyLanguage('de');
        if(kind==='parked'){
          assert.equal((await ui.snapshot()).field.value,'');
          await returnToFirst();await ui.until(s=>!!s.field.value);
        }
        if(kind==='ime'){
          const before=await ui.snapshot();
          cases.push([kind+' before commit',before.field.value,before.field.focused]);
          await page.keyboard.insertText('新内容');
        }
        const state=await ui.until(s=>s.shield.label==='安全输入');
        cases.push([kind,state.field.value,state.send.label]);
        assert.deepEqual(await sent(),[]);
        assert.equal(await native(),'');
      }
      assert.deepEqual(cases,[
        ['unchanged','最初的原文','翻译'],['manual','Hello 新内容','翻译'],
        ['ime before commit','Helloxin',true],['ime','Hello新内容','翻译'],['parked','Hello 新内容','翻译']
      ],'settings invalidate translation approval without erasing manual corrections');
      output='Guten Tag';attempts=0;
      await ui.click('field');await enter();await wait(output);
      assert.equal(attempts,1);
      assert.deepEqual(await sent(),[]);assert.equal(await native(),'');
      const checked=log.filter(op=>op==='verifyDraft').length;
      await enter();await expectSent(output);
      assert(log.filter(op=>op==='verifyDraft').length>checked);
      output='Hello';
      console.log('PASS changed send language preserves corrections and IME, parked drafts require fresh review');
    }
    {
      // Restoring a chat recreates its undo step programmatically. Undoing
      // a correction leaves the confirmation label unchanged and emits no input.
      await load();
      await fill('要翻译的内容');await enter();await wait('Hello');
      await fill('Hello corrected');
      await change();await wait('');
      await returnToFirst();await wait('Hello corrected');
      await ui.click('field');
      const start=await ui.until(s=>s.field.focused && s.send.clickable && s.send.label==='确认发送');
      const checked=log.filter(op=>op==='verifyDraft').length;
      await page.mouse.move(start.send.x,start.send.y);
      await page.mouse.down();
      try{
        await page.keyboard.press('Control+z');
        const next=await ui.until(s=>s.field.value==='Hello' && s.send.label==='确认发送');
        assert.equal(next.send.x,start.send.x);
        assert.equal(next.send.y,start.send.y);
      }finally{await page.mouse.up();}
      const settled=await ui.until(s=>!s.field.busy);
      assert.deepEqual(await sent(),[],'the held confirmation must not submit text changed by undo');
      assert.equal(settled.field.value,'Hello');assert.equal(await native(),'');
      assert.equal(log.filter(op=>op==='verifyDraft').length,checked);
      await enter();await expectSent('Hello');
      console.log('PASS a held confirmation does not authorize a restored undo step');
    }
    await load();
    await page.evaluate(()=>{
      pickImageEmoji();
      document.querySelector('#entry').addEventListener('keydown',e=>{
        if(e.key==='Enter')sent.push(bodyText());
      },true);
    });
    await ui.checkNativeResidue(host.hooks,'#entry','😍');
    let readerCalls=0;
    host.hooks.onReaderCall=()=>readerCalls++;
    await fill('Just this');await enter();await expectSent('Just this');
    delete host.hooks.onReaderCall;
    assert(readerCalls>=2,'independent editor checks use the registered browser reader');
    // Hold the site's accepted paste past every poll. Release it explicitly
    // after the operation, so no timer can make the failure disappear.
    for(const method of ['Enter','button']){
      await load();
      await page.evaluate(()=>{
        const box=document.querySelector('#entry');
        box.addEventListener('paste',event=>{
          const value=event.clipboardData.getData('text/plain');
          event.preventDefault();
          event.stopImmediatePropagation();
          window.completePaste=()=>draft(bodyText()+value);
        },{capture:true,once:true});
      });
      await fill('Delayed paste');
      if(method==='Enter')await enter();else await ui.click('send');
      await page.waitForFunction(()=>typeof window.completePaste==='function');
      const settled=await ui.until(s=>!s.field.busy);
      const before=await page.evaluate(()=>({submits:sent.length,writes:edits.filter(Boolean).length}));
      console.log('accepted paste before release',method,JSON.stringify(before));
      assert.deepEqual(before,{submits:0,writes:0},'an accepted, unresolved paste must not be retried or sent');
      assert.equal(settled.field.value,'Delayed paste');
      // deliver clears aria-busy synchronously. The status belongs to the
      // next paint, so require both the completed operation and visible notice.
      const painted=await ui.until(s=>!s.field.busy && s.status.visible && /未发送/.test(s.status.value));
      assert.match(painted.status.value,/未发送/);
      assert.equal(painted.field.value,'Delayed paste');
      assert.deepEqual(await page.evaluate(()=>({submits:sent.length,writes:edits.filter(Boolean).length})),before);
      await page.evaluate(()=>window.completePaste());
      assert.equal(await native(),'Delayed paste');
      assert.deepEqual(await sent(),[]);
      await ui.until(s=>s.field.value==='Delayed paste' && !s.field.busy);
      await ui.click('field');
      await enter();
      await expectSent('Delayed paste');
      assert.equal(await native(),'');
    }
    console.log('PASS accepted paste times out without a second write, explicit retry submits once');
    // The message menu owns the keyboard until it closes. Closing it may
    // focus Lexical before the portal has been removed from the document.
    await load();
    const {root}=await session.send('DOM.getDocument');
    const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#bt-safe-composer'});
    const {node}=await session.send('DOM.describeNode',{nodeId,pierce:true});
    const {object}=await session.send('DOM.resolveNode',{backendNodeId:node.shadowRoots[0].backendNodeId});
    const observe=async functionDeclaration=>{
      const {result,exceptionDetails}=await session.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration,returnByValue:true});
      assert(!exceptionDetails,exceptionDetails?.exception?.description);
      return result.value;
    };
    // An immediate reply action may start before the next animation frame.
    // Sample after the real input handler, not after a wait for the button.
    await observe('function(){const field=this.querySelector("textarea"),send=this.querySelector("[data-safe=send]");field.addEventListener("input",()=>{this.firstAction=[send.hidden,send.ariaLabel];},{once:true});}');
    await fill('草稿😎');
    assert.deepEqual(await observe('function(){return this.firstAction;}'),[false,'翻译'],'first input immediately exposes the correct action');
    await page.evaluate(()=>{
      const message=document.querySelector('#message');
      message.className='message-in';
      message.innerHTML='<button aria-label="消息菜单" aria-haspopup="menu"><span data-icon="down">⌄</span></button>';
      const trigger=message.firstElementChild;
      trigger.onclick=()=>{
        const menu=document.createElement('div');
        menu.role='menu';
        menu.innerHTML='<button role="menuitem"><span data-icon="reply"></span>回复</button><button role="menuitem">反应</button><button role="menuitem">复制</button>';
        const shell=document.createElement('div');
        const owner=document.querySelector('#app');
        if(trigger.dataset.mode==='modal'){
          shell.role='dialog';
          shell.ariaModal='true';
          owner.ariaHidden='true';
        }
        shell.append(menu);
        document.body.append(shell);
        const close=()=>{shell.remove();owner.removeAttribute('aria-hidden');};
        menu.firstElementChild.focus();
        menu.onkeydown=e=>{if(e.key==='Escape'){close();trigger.focus();}};
        menu.lastElementChild.onclick=close;
        menu.children[1].onclick=()=>{message.dataset.reaction='👍';close();};
        menu.firstElementChild.onclick=()=>{
          document.querySelector('[data-reply-to]')?.remove();
          const quote = document.createElement('div');
          quote.dataset.testid='reply-context';
          quote.dataset.replyTo=trigger.dataset.mode==='replace'?'q2':'q1';
          quote.innerHTML='引用文字<button aria-label="取消引用">×</button>';
          quote.lastElementChild.onclick=()=>quote.remove();
          document.querySelector('footer').prepend(quote);
          document.querySelector('#entry').focus();
          requestAnimationFrame(close);
        };
      };
      const host=document.querySelector('#bt-safe-composer');
      window.hiddenFrames=0;
      new MutationObserver(records=>{
        hiddenFrames+=records.filter(r=>r.oldValue===null).length;
      }).observe(host,{attributes:true,attributeOldValue:true,attributeFilter:['hidden']});
    });
    const menuTrigger=page.getByRole('button',{name:'消息菜单'});
    const menuReply=page.getByRole('menuitem',{name:'回复'});
    await page.keyboard.press('Shift+ArrowLeft');
    await observe(`function(){
      const nodes=['field','shield','send'].map(k=>this.querySelector('[data-safe="'+k+'"]'));
      const [field]=nodes, selected=()=>[field.selectionStart,field.selectionEnd];
      const start=selected().join();
      if(field.selectionStart===field.selectionEnd)throw Error('expected a real selection');
      let frames=0, missed=0, changed=0;
      const check=()=>{
        frames++;
        if(!this.host.isConnected||nodes.some(n=>!n.isConnected||!n.offsetWidth||!n.offsetHeight||getComputedStyle(n).visibility!=='visible'))missed++;
        if(selected().join()!==start||field.value!=='草稿😎')changed++;
        this.frame=requestAnimationFrame(check);
      };
      this.stats=()=>({frames,missed,changed});
      check();
    }`);
    for(const dismiss of ['escape','modal','reaction','reply','replace','click']){
      await menuTrigger.evaluate((b,mode)=>b.dataset.mode=mode,dismiss);
      await menuTrigger.click();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert(await menuReply.evaluate(n=>n===document.activeElement));
      const opened=await ui.snapshot();
      assert(opened.field.visible && opened.shield.visible && opened.send.visible,'WhatsApp message menu must not reveal the native editor');
      assert.equal(opened.field.value,'草稿😎');
      assert.equal(await native(),'');
      if(dismiss==='escape')await page.keyboard.press('Escape');
      else if(dismiss==='modal')await page.getByRole('menuitem',{name:'复制'}).click();
      else if(dismiss==='reaction')await page.getByRole('menuitem',{name:'反应'}).click();
      else if(dismiss==='click')await menuReply.click();
      else await page.keyboard.press('Enter');
      await menuReply.waitFor({state:'detached'});
      if(dismiss==='reaction')assert.equal(await page.locator('#message').getAttribute('data-reaction'),'👍');
      if(dismiss==='replace'){
        assert.equal(await page.locator('[data-reply-to=q2]').count(),1);
        await page.getByRole('button',{name:'取消引用'}).click();
        assert.equal(await page.locator('[data-reply-to]').count(),0);
      }
      assert.deepEqual(await sent(),[]);
    }
    await ui.until(s=>s.field.focused && s.field.value==='草稿😎');
    assert.equal(await page.evaluate(()=>hiddenFrames),0,'reply never unmounts or hides the composer');
    assert.equal(await page.locator('[data-reply-to=q1]').count(),1);
    const stats=await observe('function(){cancelAnimationFrame(this.frame);return this.stats();}');
    console.log('WhatsApp menu visibility and selection',stats);
    assert(stats.frames>=12);
    assert.equal(stats.missed,0,'reply actions keep the original field, shield and send control mounted');
    assert.equal(stats.changed,0,'menu actions preserve the selected draft range');
    await page.keyboard.press('End');
    await page.keyboard.insertText('!');
    await wait('草稿😎!');
    await enter();await wait('Hello');
    assert.deepEqual(await sent(),[]);
    await enter();await expectSent('Hello');
    console.log('PASS WhatsApp message menu, Escape and quoted reply keep the protected draft visible');
    await load();await fill('Pending');
    await page.evaluate(()=>{
      const dialog=document.createElement('div');
      dialog.id='contact-search';
      dialog.role='dialog';
      dialog.innerHTML='<div role="menu"><button role="menuitem" data-icon="reply">Reply</button></div><input type="search">';
      document.body.append(dialog);
      dialog.lastElementChild.focus();
    });
    await ui.until(s=>!s.field.visible);
    await page.keyboard.insertText('Search');
    assert.equal(await page.locator('#contact-search input').inputValue(),'Search');
    await page.evaluate(()=>{document.querySelector('#contact-search').remove();document.querySelector('#entry').focus();});
    await ui.until(s=>s.field.visible && s.field.value==='Pending');
    assert.deepEqual(await sent(),[]);
    console.log('PASS a dialog with its own input stays isolated from the chat draft');
    for(const method of ['enter','click']){
      await load();
      await page.evaluate(()=>{
        window.typing=[];
        window.require=name=>name==='WAWebChatCollection'?
          {ChatCollection:{getActive:()=>({id:{_serialized:'123456789@c.us'}})}}:
          name==='WAWebChatStateBridge'?{
            sendChatStateComposing:id=>typing.push(['on',id._serialized]),
            sendChatStatePaused:id=>typing.push(['off',id._serialized]),
          }:null;
      });
      const trigger=page.locator('#bt-rail [data-bt-action="replyClock"]');
      const clock=page.locator('#bt-reply-clock');
      await trigger.click();
      await clock.getByText('开始',{exact:true}).click();
      await page.waitForFunction(()=>typing.some(([action])=>action==='on'));
      assert.deepEqual(await trigger.evaluate(button=>{
        const toggle=document.querySelector('#bt-rail [data-bt-action="translate"]');
        toggle.click();
        const open=button.ariaPressed;
        toggle.click();
        return [open,button.ariaPressed];
      }),['true','true'],'opening and closing translation settings preserves the active timer');
      await fill('你好');await enter();await wait('Hello');
      assert.equal(await trigger.getAttribute('aria-pressed'),'true','translation is not a send');
      assert.deepEqual(await sent(),[]);
      if(method==='click')await ui.click('send');else await enter();
      await expectSent('Hello');
      // The site may clear the native editor without rendering a new bubble yet.
      assert.equal(await trigger.getAttribute('aria-pressed'),'false',method+' should end the matching countdown');
      assert.equal(await clock.isVisible(),false);
      await page.waitForFunction(()=>typing.at(-1)?.[0]==='off');
      assert.deepEqual(await page.evaluate(()=>typing.filter(([action])=>action==='off')),[['off','123456789@c.us']]);
      console.log('PASS reply timer stops on approved '+method+' without an outgoing bubble');
    }
    {
      const original='请联系 a@example.org 或 b@example.org';
      await load('direct');
      for(output of ['Contact us', 'Contact __BT_URL_0__ or __bt_url_0__']){
        attempts=0;
        await fill(original);await enter();
        await ui.until(s=>attempts>0 && s.status.value.includes('翻译失败'));
        assert.equal((await ui.snapshot()).field.value,original);
        assert.equal(await native(),'');
        assert.deepEqual(await sent(),[]);
      }
      output='Contact __bt_url_0__ or __BT_URL_1__';
      await enter();await expectSent('Contact a@example.org or b@example.org');
      output='Hello';
      console.log('PASS lost or duplicated address keeps original draft, corrected retry submitted once');
    }
    // WhatsApp can finish updating the toolbar after the send has settled.
    // insertText alone can restore focus in Chromium and hide a lost first key.
    for(const target of ['button','mic','body','search','background','chat']){
      await load();
      await page.evaluate(()=>{
        document.querySelector('#side').innerHTML='<input type="search" id="search">';
      });
      await fill('第一条');await enter();await wait('Hello');
      if(target==='body')await ui.click('send');else await enter();
      await expectSent('Hello');
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      if(target==='search')await page.locator('#search').click();
      if(target==='background')await page.mouse.click(280,200);
      if(target==='chat')await change();
      await page.evaluate(target=>{
        if(target==='button'){
          const go=document.querySelector('#go');
          go.hidden=false;
          go.focus();
        }else if(target==='mic')document.querySelector('#mic').focus();
        else if(target==='body' || target==='chat')document.activeElement.blur();
      },target);
      await page.keyboard.type('Next');
      const follow=['button','mic','body'].includes(target);
      const {field}=await ui.snapshot();
      assert.equal(field.focused,follow,'post-send focus: '+target);
      assert.equal(field.value,follow?'Next':'','first keystrokes: '+target);
      if(target==='search')assert.equal(await page.locator('#search').inputValue(),'Next');
      if(follow){
        await session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
        await wait('Nextni');
        await page.keyboard.insertText('你好');await wait('Next你好');
      }
      assert.deepEqual(await sent(),['Hello']);
      assert.equal(await native(),'');
      assert.deepEqual(await page.evaluate(()=>edits.filter(t=>/Next|ni|你好/.test(t))),[]);
    }
    console.log('PASS delayed toolbar focus and blur, real next keys, IME isolation and deliberate focus changes');
    await load();
    await ui.until(s=>s.field.visible);
    await fill('第一段\n第二段 😄');await change();await wait('');
    await fill('Reply in B');
    for(const mode of ['root','tab-and-root','partial','children']){
      const keptRoot=await page.locator('#ct-ui').evaluate((n,mode)=>{
        if(mode==='partial'||mode==='tab-and-root')n.querySelector('#ct-tab').remove();
        if(mode==='children')n.replaceChildren();
        else if(mode!=='partial')n.remove();
        return n.isConnected;
      },mode);
      assert.equal(keptRoot,mode==='partial'||mode==='children','root immediately after '+mode);
      await page.locator('#ct-ui #ct-tab').waitFor({state:'attached'});
      ui=await panel(page,session);
      await ui.until(s=>s.field.visible && s.field.clickable);
      assert.equal((await ui.snapshot()).field.value,'Reply in B','remount '+mode);
      assert.equal(await page.locator('#bt-ui5-style').count(),1);
      assert.equal(await page.locator('#bt-safe-composer').count(),1);
    }
    await returnToFirst();await wait('第一段\n第二段 😄');
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await ui.click('field');await enter();await wait('Hello');
    await fill('Edited by me 🙂');
    await change();await wait('Reply in B');
    await returnToFirst();await wait('Edited by me 🙂');
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await ui.click('field');await page.keyboard.press('Control+z');await wait('Hello');
    await page.keyboard.press('Control+z');await wait('第一段\n第二段 😄');
    await fill('');await change();await wait('Reply in B');
    await ui.click('field');await enter();await expectSent('Reply in B');
    await returnToFirst();await wait('');await change();await wait('');
    await page.waitForTimeout(300);
    assert.equal((await ui.snapshot()).field.value,'');
    assert.deepEqual(await sent(),['Reply in B']);
    console.log('PASS chat-local original, modified translation, undo, deletion and successful dispatch');
    await load();
    const align=async()=>{
      await page.waitForFunction(()=>{
        const a=document.querySelector('#entry').getBoundingClientRect(),b=document.querySelector('#bt-safe-composer').getBoundingClientRect();
        return ['left','top','width','height'].every(k=>Math.abs(a[k]-b[k])<1);
      });
    };
    await align();
    const scrollHistory=()=>page.evaluate(async()=>{
      const main=document.querySelector('#main');
      const list=document.createElement('div');
      list.style.cssText='height:250px;overflow:auto';
      list.innerHTML='<div style="height:2000px"></div>';
      main.append(list);
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      await frame();await frame();
      let queries=0;
      const count=()=>queries++;
      document.addEventListener('bt-wa-typing-query',count);
      for(let i=0;i<24;i++){list.scrollTop+=16;await frame();}
      await frame();
      document.removeEventListener('bt-wa-typing-query',count);
      list.remove();
      return queries;
    });
    // Periodic health checks can overlap the scroll, but a stationary
    // composer should not resolve the active chat on every frame.
    const historyQueries=await scrollHistory();
    assert(historyQueries<12,'repeated chat lookups while reading history: '+historyQueries);
    // The page can restyle a mounted overlay during the synchronous guard
    // probe. A stationary history frame must leave the pending mutation intact.
    const recovered=await page.evaluate(async()=>{
      const host=document.querySelector('#bt-safe-composer');
      const list=document.createElement('div');
      document.querySelector('#main').append(list);
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      await frame();await frame();
      const color=host.style.getPropertyValue('--composer-bg');
      let probed=false;
      const restyle=()=>{
        probed=true;
        host.style.removeProperty('--composer-bg');
      };
      document.addEventListener('bt-strict-send-guard-ready',restyle,{once:true});
      list.dispatchEvent(new Event('scroll'));
      await frame();await frame();await frame();
      document.removeEventListener('bt-strict-send-guard-ready',restyle);
      list.remove();
      return !!color && probed && color===host.style.getPropertyValue('--composer-bg');
    });
    assert(recovered,'scroll guard probe must not swallow a pending overlay style change');
    await page.locator('main').evaluate(n=>{
      n.style.overflow='auto';
      n.insertAdjacentHTML('beforeend','<div id="spacer" style="height:1800px"></div>');
    });
    await align();
    await page.locator('main').evaluate(n=>n.scrollTop=60);
    assert.equal(await page.locator('main').evaluate(n=>n.scrollTop),60);
    await align();
    await page.locator('main').evaluate(n=>{n.scrollTop=0;n.style.overflow='';n.querySelector('#spacer').remove();});
    await align();
    console.log('PASS stationary history scroll and moving composer alignment');
    await page.setViewportSize({width:970,height:670});
    await page.locator('main').evaluate(n=>{n.style.left='121px';n.style.right='170px';});
    await align();
    await page.locator('main').evaluate(n=>{n.style.left='140px';n.style.right='151px';});
    await align();
    await page.locator('#main footer').evaluate(n=>n.insertAdjacentHTML('afterbegin','<div data-testid="reply-context">Quoted<br>message</div>'));
    await fill('你好');
    // Quoting and opening the side rail can move the native control between
    // two CDP calls. Require the button and its anchor to agree in one frame.
    const geometry=await panel(page,session,true);
    const button=await geometry.until(({send})=>{
      const r=send.nativeRect;
      return send.clickable && r?.width>0 && r.height>0 &&
        Math.abs(send.x-r.x-r.width/2)<1 && Math.abs(send.y-r.y-r.height/2)<1;
    });
    const mic=button.send.nativeRect;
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
    output='Hello 中文';attempts=0;
    await fill('Hello 中文');await enter();
    await ui.until(s=>s.status.value.includes('重译后仍'));
    await wait('Hello 中文');assert.equal(attempts,2);output='Hello';
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await page.keyboard.press('Control+z');await wait('Hello');
    await page.keyboard.press('Control+z');await wait('你好\n再见');
    await enter();await wait('Hello');
    await fill('Hello 😊');await ui.click('send',true);
    await expectSent('Hello 😊');
    assert(!(await page.evaluate(()=>edits.some(t=>/\p{Script=Han}/u.test(t)))));
    assert(log.filter(m=>m==='verifyDraft').length>=3);
    console.log('PASS inline layout, multiline, quote, review, native Escape, Ctrl+Z, Han rejection, one shot');
    for(const click of [false,true]){
      await load();output='Hello';await fill('你好');await enter();await wait(output);
      await fill('Hello 明天见 😊');output='Hello see you tomorrow 😊';attempts=0;
      if(click)await ui.click('send');else await enter();
      await wait(output);assert.equal(attempts,1);
      assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
      if(click){
        await page.keyboard.press('Control+z');await wait('你好');
      }else{
        await fill('Hello see you soon 😊');await enter();await expectSent('Hello see you soon 😊');
        assert.equal(attempts,1);
      }
    }
    output='Hello';
    console.log('PASS edited Chinese retranslates on Enter or click, review before sending and undo to source');
    await load();attempts=0;
    await fill('Hello，Tom！😊');await enter();await expectSent('Hello,Tom!😊');
    assert.equal(attempts,0);
    await load();output='Hello，Tom！';attempts=0;
    await fill('你好，汤姆！');await enter();await wait('Hello,Tom!');
    await fill('Hello，Tom！【OK】');await ui.click('send');await expectSent('Hello,Tom![OK]');
    assert.equal(attempts,1);
    console.log('PASS punctuation does not trigger a translation, retry or native Chinese warning');
    output='Hello';
    const paused=page.locator('#bt-safe-paused[role=alert]');
    host.store['bt:hanMode:v1']={'web.whatsapp.com':true};
    await load();
    await require('../fixtures/translation-pane.cjs')(page);
    const language=page.locator('select[aria-label="发送语言"]');
    await language.waitFor({state:'attached'});
    const badge=page.locator('#bt-rail .bt-rail-brand');
    assert.equal(await badge.locator('strong').textContent(),'EN');
    const tab=page.locator('#ct-tab');
    // Repair a stale title on the next heartbeat without waking observers
    // attached to unchanged language, visibility and channel controls.
    const railWrites=await page.evaluate(async()=>{
      const tab=document.querySelector('#ct-tab'),title=tab.title;
      const targets=document.querySelectorAll('#bt-rail,.bt-rail-brand,#ct-bar .ct-st,#ct-bar .ct-dest');
      if(!title||!document.querySelector('#ct-bar .ct-st'))throw Error('Missing rail controls');
      const writes=[];
      const observer=new MutationObserver(records=>{
        for(const r of records)writes.push([r.target.id||r.target.className,r.attributeName||r.type]);
      });
      for(const node of targets)observer.observe(node,{attributes:true,attributeFilter:['title','hidden','data-state'],childList:true});
      try{
        tab.title='stale';
        await new Promise((resolve,reject)=>{
          const limit=setTimeout(()=>{changed.disconnect();reject(Error('Rail heartbeat did not restore title'));},6000);
          const changed=new MutationObserver(()=>{
            if(tab.title===title){clearTimeout(limit);changed.disconnect();resolve();}
          });
          changed.observe(tab,{attributes:true,attributeFilter:['title']});
        });
        return writes;
      }finally{observer.disconnect();}
    });
    assert.deepEqual(railWrites,[],'stable rail re-rendered during heartbeat');
    await page.locator('#bt-rail [data-bt-action="more"]').click();
    await page.locator('#bt-more-tools button').filter({hasText:'收起'}).click();
    await tab.waitFor({state:'visible'});
    assert.equal(await tab.textContent(),'英');
    await page.evaluate(()=>{window.thread=document.querySelector('#main');thread.remove();});
    await tab.locator('.bt-rail-language svg').waitFor({state:'visible'});
    await tab.click();
    await badge.locator('svg').waitFor({state:'visible'});
    assert.doesNotMatch(await badge.getAttribute('title'),/英语/);
    await page.evaluate(()=>document.querySelector('#app').append(thread));
    await badge.locator('strong').waitFor({state:'visible'});
    await badge.click();
    await language.waitFor({state:'visible'});
    for(const id of ['de','vi','tr','gd','yue','ja','zh-CN']){
      await language.selectOption(id);
      const label=(await language.locator('option:checked').innerText()).split('（')[0];
      assert.equal((await badge.locator('span').innerText()).replace(/\s/g,''),label);
      assert.equal(await tab.textContent(),label[0]);
      assert(await badge.evaluate(n=>n.scrollWidth<=n.clientWidth && n.scrollHeight<=n.clientHeight));
    }
    await badge.click();
    await language.waitFor({state:'hidden'});
    assert.equal(await page.locator('[data-bt-action="han"]').count(),0);
    assert.doesNotMatch(await page.locator('#bt-more-tools').textContent(),/拦中文|放中文/);
    assert.equal(await language.locator('option[value="zh-CN"]').textContent(),'中文');
    await language.selectOption('zh-CN',{force:true});
    attempts=0;
    await fill('主动发送中文');await enter();await expectSent('主动发送中文');
    assert.equal(attempts,0);
    await page.evaluate(()=>{window.sent.length=0;});
    await language.selectOption('en',{force:true});
    assert.equal(await badge.getAttribute('data-language'),'en');
    output='Back to English';await fill('切回英语');await enter();await wait(output);
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await enter();await expectSent(output);assert.equal(attempts,1);
    output='Hello';
    await load('direct');
    await require('../fixtures/translation-pane.cjs')(page);
    await fill('切换前的中文');
    let releaseEnglish;
    hold=new Promise(resolve=>{releaseEnglish=resolve;});
    await enter();await ui.until(s=>s.status.value.includes('正在翻译'));
    await language.selectOption('zh-CN',{force:true});
    releaseEnglish();hold=null;
    await ui.until(s=>s.status.value==='' && !s.status.visible);
    await wait('切换前的中文');
    assert.deepEqual(await sent(),[]);assert.equal(await native(),'');
    await ui.click('field');await enter();await expectSent('切换前的中文');
    console.log('PASS changing the target to Chinese and back overrides stale preferences without reload');
    // A new thread can legitimately start without any message IDs.
    const noHistory=r=>r.fulfill({contentType:'text/html; charset=utf-8',
      body:html.replace('data-id="false_123456789@c.us_ABC"','')});
    await page.route(url,noHistory);
    try{
      await load();
      await fill('First message');await enter();await expectSent('First message');
      await load('quick','zh-CN');
      await fill('首次对话');await enter();await expectSent('首次对话');
    }finally{await page.unroute(url,noHistory);}
    // A previously identified chat loses its ID during a same-name switch.
    // The rail already hides its old language. It cannot authorize the next body.
    await load();
    await require('../fixtures/translation-pane.cjs')(page);
    await language.selectOption('zh-CN',{force:true});
    assert.equal(await badge.getAttribute('data-language'),'zh-CN');
    await page.locator('#message').evaluate(n=>n.removeAttribute('data-id'));
    await badge.locator('svg').waitFor({state:'visible'});
    await fill('上一人的语言不可沿用');await enter();
    await ui.until(s=>!s.field.busy && (!s.field.value || s.status.visible));
    assert.deepEqual(await sent(),[],'unresolved recipient must not inherit the last chat Chinese target');
    assert.equal(await native(),'');
    await wait('上一人的语言不可沿用');
    await change();
    await page.waitForFunction(()=>document.querySelector('#bt-rail .bt-rail-brand')?.dataset.language==='en');
    await fill('Ready again');await enter();await expectSent('Ready again');
    for(const [language,message] of [['tr','Yarın görüşürüz!'],['ko','감사합니다'],['ar','مرحبا!'],['fr','Merci！'],
        ['en','Hello，Tom！'],['es','¡Hola!'],['pt','Olá'],['de','Grüße'],['ru','Привет']]){
      await load('quick',language);attempts=0;await fill(message);await enter();
      await expectSent(message.replace('！','!').replace('，',','));assert.equal(attempts,0);
    }
    await load('direct');await fill('原稿');
    let finishPaused;
    hold=new Promise(resolve=>{finishPaused=resolve;});
    await enter();await ui.until(s=>s.status.value.includes('正在翻译'));
    await page.locator('#entry').evaluate(n=>n.removeAttribute('role'));await paused.waitFor();
    await page.locator('#entry').evaluate(n=>n.setAttribute('role','textbox'));await paused.waitFor({state:'detached'});
    finishPaused();hold=null;
    await page.waitForTimeout(1000);await wait('原稿');
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await load();await page.locator('#entry').evaluate(n=>n.contentEditable='false');await paused.waitFor();
    assert.deepEqual(await sent(),[]);
    console.log('PASS foreign messages, missing editable and no automatic resume with legacy manual mode enabled');
    for(const failure of ['role','size','invisible','removed']){
      await load();await fill('Keep draft');
      await page.evaluate(failure=>{
        const host=document.querySelector('#bt-safe-composer'),box=document.querySelector('#entry');
        if(failure==='role')box.removeAttribute('role');
        if(failure==='size')box.style.flex='0 0 80px';
        if(failure==='invisible')host.style.opacity='0';
        if(failure==='removed')host.remove();
        draft('Old English');
      },failure);
      await paused.waitFor();
      assert.match(await paused.innerText(),/文字发送已暂停/);
      await page.locator('#entry').press('Enter');
      await page.locator('#go').click();
      await page.waitForTimeout(350);
      assert.deepEqual(await sent(),[],failure);
      assert.equal(await native(),'Old English');
      await page.evaluate(()=>draft('旧中文'));
      await page.locator('#entry').press('Enter');await page.locator('#go').click();
      await page.waitForTimeout(350);
      assert.deepEqual(await sent(),[],failure);
      assert.equal(await native(),'旧中文');
      if(failure==='removed')continue;
      await page.evaluate(()=>{
        const box=document.querySelector('#entry');
        box.setAttribute('role','textbox');box.style.flex='';
        document.querySelector('#bt-safe-composer').style.opacity='';
      });
      await paused.waitFor({state:'detached'});await wait('Keep draft');
      assert.deepEqual(await sent(),[]);
      await ui.click('send');await expectSent('Keep draft');
    }
    await load();await fill('Pending');
    host.hooks.verifyDraft=async ({stage})=>{
      if(stage==='send')await page.locator('#bt-safe-composer').evaluate(n=>n.remove());
      return 'ok';
    };
    await enter();await paused.waitFor();delete host.hooks.verifyDraft;
    assert.deepEqual(await sent(),[]);
    delete host.store['bt:hanMode:v1'];
    console.log('PASS role, size, visibility, removal, mid-send failure and deliberate recovery');
    // Block a specific verification stage instead of racing a wall-clock delay.
    // All typing goes to the active control, without clicking the safe field again.
    function holdCheck(stage){
      let signal,release;
      const reached=new Promise(resolve=>{signal=resolve;});
      const result=new Promise(resolve=>{release=resolve;});
      const hook=stage==='inspect'?'inspectDraft':'verifyDraft';
      host.hooks[hook]=async d=>{
        if(d.stage!==stage)return 'ok';
        signal();
        return result;
      };
      return {
        async ready(){
          assert(await Promise.race([reached.then(()=>true),page.waitForTimeout(4000)]),'missing '+stage);
        },
        resume(decision='ok'){delete host.hooks[hook];release(decision);}
      };
    }
    const noNativeChinese=async()=>assert.deepEqual(await page.evaluate(()=>edits.filter(t=>/\p{Script=Han}/u.test(t))),[]);
    // Exercise the committed-model path without depending on timer precision.
    // Hold the final host reply, then change only Lexical's state: the DOM
    // still shows the approved text and cannot detect the mismatch by itself.
    await load();
    const quickChecks=[];
    host.hooks.inspectDraft=async d=>{if(d.text)quickChecks.push(['inspect',d.requireModel]);return 'match';};
    host.hooks.verifyDraft=async d=>{quickChecks.push([d.stage,!!d.requireModel]);return 'ok';};
    await ui.click('field');await page.keyboard.type('Quick message');
    await enter();await expectSent('Quick message');
    assert.deepEqual(quickChecks,[['inspect',true],['write',false],['send',true]]);
    quickChecks.length=0;
    await page.evaluate(()=>draft('Existing draft'));
    await fill('Replace');await enter();await page.waitForFunction(()=>sent.length===2);await wait('');
    assert.deepEqual(await sent(),['Quick message','Replace']);
    assert.deepEqual(quickChecks,[['inspect',false],['write',false],['send',false]]);
    delete host.hooks.inspectDraft;delete host.hooks.verifyDraft;
    await load();
    await page.evaluate(()=>{
      draft('旧稿');
      window.earlierState=document.querySelector('#entry').__lexicalEditor.getEditorState();
      draft('');
    });
    const staleTimer=page.locator('#bt-rail [data-bt-action="replyClock"]');
    await staleTimer.click();
    await page.locator('#bt-reply-clock').getByText('开始',{exact:true}).click();
    const staleCommit=holdCheck('send');
    await fill('Checked');await enter();await staleCommit.ready();
    await page.evaluate(()=>{
      const el=document.querySelector('#entry');
      el.__lexicalEditor.getEditorState=()=>window.earlierState;
    });
    assert.equal(await native(),'旧稿');
    assert.equal(await page.locator('#entry').textContent(),'Checked');
    staleCommit.resume();
    await ui.until(s=>!s.field.busy && s.field.value==='Checked');
    assert.deepEqual(await sent(),[]);
    assert.equal(await staleTimer.getAttribute('aria-pressed'),'true','blocked send must keep the timer');
    console.log('PASS committed empty-editor send, full replacement checks and late model-only rollback');
    await load();await fill('Checked while scrolling');
    await page.evaluate(()=>draft('😍'));
    const scrolling=holdCheck('inspect');
    await enter();await scrolling.ready();
    const pendingQueries=await scrollHistory();
    assert(pendingQueries<12,'repeated chat lookups during draft inspection: '+pendingQueries);
    assert.deepEqual(await sent(),[]);
    assert.equal(await native(),'😍');
    await align();
    scrolling.resume('match');
    await expectSent('Checked while scrolling');
    // Lexical may emit input for an already restored emoji after inspection
    // begins. It is still the same web draft, never the outgoing body.
    await load();await fill('新的原文');
    await page.evaluate(()=>draft('😍'));
    const delayedInput=holdCheck('inspect');
    await enter();await delayedInput.ready();
    await page.locator('#entry').evaluate(el=>el.dispatchEvent(new InputEvent('input',{bubbles:true})));
    delayedInput.resume('match');
    await wait('Hello');
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    await enter();await expectSent('Hello');await noNativeChinese();
    console.log('PASS delayed native input for unchanged restored emoji during inspection');
    await load();await fill('保留原文');await page.evaluate(()=>draft('😍'));
    const differentDraft=holdCheck('inspect');
    await enter();await differentDraft.ready();
    await page.locator('#entry').evaluate(el=>{
      for(const value of ['a different draft','😍']){
        draft(value);
        el.dispatchEvent(new InputEvent('input',{bubbles:true}));
      }
    });
    differentDraft.resume('match');
    await ui.until(s=>s.status.value.includes('未发送'));
    await wait('保留原文');
    assert.equal(await native(),'😍');assert.deepEqual(await sent(),[]);
    await load();await fill('First');
    const pendingWrite=holdCheck('write');
    await enter();await page.keyboard.type('Next');
    await pendingWrite.ready();
    await ui.until(s=>s.field.busy && !s.field.readOnly && s.field.value==='Next');
    await enter();await enter();pendingWrite.resume();
    await page.waitForFunction(()=>sent.length===2);await wait('');
    assert.deepEqual(await sent(),['First','Next']);
    await load();await fill('第一条');await enter();await wait('Hello');
    const pendingSend=holdCheck('send');
    await ui.click('send');await pendingSend.ready();
    assert.equal(await native(),'Hello');
    const competeForFocus=nested=>page.evaluate(nested=>new Promise(resolve=>{
      const chat=document.querySelector('#entry');
      let count=0;
      // Cap the site's simulated refocus loop so the unfixed browser can
      // still report a failure even if no timer or readiness probe can run.
      function reclaim(){
        if(++count<40)queueMicrotask(()=>{
          if(nested)queueMicrotask(()=>chat.focus());
          else chat.focus();
        });
      }
      chat.addEventListener('blur',reclaim);
      chat.focus();
      setTimeout(()=>{
        chat.removeEventListener('blur',reclaim);
        resolve({count,focus:document.activeElement.id});
      },0);
    }),nested);
    const checkFocus=async(nested=false)=>{
      const {count,focus}=await competeForFocus(nested);
      assert(count>0 && count<5,'native focus loop: '+count);
      assert.equal(focus,'bt-safe-composer');
      await page.waitForFunction(()=>!document.querySelector('#entry').inert);
    };
    await checkFocus();
    await session.send('Input.imeSetComposition',{text:'xiatiao',selectionStart:7,selectionEnd:7});
    await ui.until(s=>s.field.value==='xiatiao' && s.field.busy);
    pendingSend.resume();
    await page.waitForTimeout(80);
    assert.deepEqual(await sent(),[]);
    await page.keyboard.insertText('下一条');
    await page.waitForFunction(()=>sent.length===1);
    await wait('下一条');await noNativeChinese();
    assert.equal(await native(),'');
    await page.waitForTimeout(120);
    output='Next message';await enter();await wait(output);await enter();
    await page.waitForFunction(()=>sent.length===2);await wait('');
    assert.deepEqual(await sent(),['Hello','Next message']);await noNativeChinese();
    await load();await page.evaluate(()=>draft('stale'));
    await fill('First');await enter();
    await session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
    await ui.until(s=>s.field.value==='ni' && s.field.busy);
    await page.keyboard.insertText('你好');
    await page.waitForFunction(()=>sent.length===1);
    await wait('你好');await noNativeChinese();
    assert.deepEqual(await sent(),['First']);assert.equal(await native(),'');
    console.log('PASS consecutive Enter, type immediately, IME during replacement and across dispatch');

    await load();output='First';await fill('原稿');await enter();await wait(output);
    await fill('First edited');
    const failedWrite=holdCheck('write');
    await enter();await failedWrite.ready();
    await page.keyboard.insertText('第二条');await enter();
    failedWrite.resume('block');
    await ui.until(s=>!s.field.busy && s.field.value==='第二条' && s.swap.clickable && s.status.value.includes('未发送'));
    assert.equal(await native(),'');
    assert.deepEqual(await sent(),[]);await noNativeChinese();
    await ui.click('swap');await wait('First edited');
    await page.keyboard.type('!');await wait('First edited!');
    await page.keyboard.press('Control+z');await wait('First edited');
    await page.keyboard.press('Control+z');await wait('First');
    await page.keyboard.press('Control+z');await wait('原稿');
    await enter();await wait('First');await enter();
    await page.waitForFunction(()=>sent.length===1);
    await ui.until(s=>!s.field.busy && s.field.value==='第二条' && !s.swap.visible);
    assert.deepEqual(await sent(),['First']);await noNativeChinese();
    await load();await fill('One');
    const editAgain=holdCheck('write');
    await enter();await editAgain.ready();
    await page.keyboard.type('Next');await ui.click('send');await page.keyboard.type('!');
    editAgain.resume();await page.waitForFunction(()=>sent.length===1);
    await ui.until(s=>!s.field.busy && s.field.value==='Next!');
    assert.deepEqual(await sent(),['One']);
    await load();await fill('One');
    const leaveChat=holdCheck('write');
    await enter();await leaveChat.ready();await page.keyboard.type('Two');await enter();
    await change();leaveChat.resume();await wait('');
    assert.deepEqual(await sent(),[]);assert(!(await ui.snapshot()).swap.visible);
    await returnToFirst();await wait('Two');
    await ui.click('swap');await wait('One');
    assert.deepEqual(await sent(),[]);
    await load();await fill('One');
    const switchDuringSend=holdCheck('send');
    await enter();await switchDuringSend.ready();
    await page.keyboard.type('Two');
    await change();await page.keyboard.insertText('其他会话');
    await ui.until(s=>s.field.value==='其他会话' && !s.field.readOnly);
    await page.keyboard.insertText(' 😊');switchDuringSend.resume();
    await ui.until(s=>!s.field.busy && s.field.value==='其他会话 😊' && !s.status.visible);
    await returnToFirst();await wait('Two');
    await ui.click('swap');await wait('One');
    await change();await wait('其他会话 😊');
    await noNativeChinese();assert.deepEqual(await sent(),[]);
    console.log('PASS chat switch while the host verifies a send, including immediate input');
    console.log('PASS failed first draft and editable second draft, cancel queued gesture on edit or chat change');
    output='Hello';
    // A pointer held on Translate must never turn into Confirm while the
    // translation is in flight, even if both controls occupy the same pixels.
    await load();
    output='Ready';
    let releaseTranslation;
    hold=new Promise(resolve=>{releaseTranslation=resolve;});
    try {
      await fill('准备');await enter();
      await ui.until(s=>s.status.visible && s.status.value.includes('正在翻译') && s.send.label==='翻译' && s.send.clickable);
      const start=(await ui.snapshot()).send;
      await page.mouse.move(start.x,start.y);await page.mouse.down();
      releaseTranslation();
      const review=await ui.until(s=>s.field.value==='Ready' && s.send.label==='确认发送' && s.send.clickable);
      assert(Math.abs(start.y-review.send.y)<2 && Math.abs(start.x-review.send.x)<2);
      await page.mouse.up();
      const after=await ui.snapshot();
      assert(!after.field.busy && after.field.value==='Ready' && !(await sent()).length,
        'pressing Translate must not confirm a later translation');
    } finally {releaseTranslation();hold=null;}
    await ui.click('send');await expectSent('Ready');
    console.log('PASS releasing Translate after a response requires separate confirmation');
    const lines="One, let's go\nTwo\n\nFour 😊";
    const rootText=lines.split('\n').join('\n\n');
    for(const retry of [false,true]){
      await load();
      await page.evaluate(()=>useParagraphs());
      output=lines;
      await fill('一\n二\n\n四');await enter();await wait(lines);
      // The textarea value can change before the next paint updates the
      // multiline layout and toolbar. Click only the visible confirmation.
      await ui.until(s=>s.field.value===lines && s.send.label==='确认发送' && s.send.clickable && s.field.height>42);
      if(retry)host.hooks.verifyDraft=async()=> 'block';
      await ui.click('send');
      if(retry){
        await ui.until(s=>s.field.visible && s.status.value.includes('未发送'));
        assert.deepEqual(await sent(),[]);
        assert.equal(await native(),'');
        assert.equal((await ui.snapshot()).field.value,lines);
        delete host.hooks.verifyDraft;
        await ui.click('field');await enter();
      }
      await expectSent(rootText);
    }
    await load();await page.evaluate(()=>useParagraphs());
    output='One\nTwo\nThree\nFour';
    host.hooks.verifyDraft=async()=> 'block';
    await fill('一\n二\n三\n四');await enter();await wait(output);await enter();
    await ui.until(s=>s.field.visible && s.status.value.includes('未发送'));
    delete host.hooks.verifyDraft;
    assert.equal(await native(),'');
    await page.evaluate(()=>{
      // A delayed restore can reintroduce a stale model after cleanup.
      draft('One\nTwo\nThree\nFour');
      const el=document.querySelector('#entry');
      const root=el.__lexicalEditor.getEditorState()._nodeMap.get('root');
      const read=root.getTextContent.bind(root);
      root.constructor.prototype.getTextContent=()=>read()+'中文';
    });
    const failure=new Promise(resolve=>{host.hooks.readFailure=resolve;});
    await ui.click('field');await enter();
    assert.equal(await Promise.race([failure,page.waitForTimeout(3000)]),'mismatch');
    delete host.hooks.readFailure;
    await ui.until(s=>!s.field.busy && s.status.value.includes('旧草稿未清空'));
    assert.deepEqual(await sent(),[]);
    assert.equal(await page.locator('#entry').textContent(),'');
    assert.equal((await ui.snapshot()).field.value,output);
    output='Hello';
    console.log('PASS Lexical paragraph fallback, blank line, same-field retry and stale root');
    for(const terminal of [false,true]){
      await load();
      await page.evaluate(()=>{window.customParagraph=window.paragraphPaste=true;});
      output=terminal?'Test message\nTest hehe':'Test\nTest';
      await fill('测试\n测试');await enter();await wait(output);
      if(terminal)await page.keyboard.press('Shift+Enter');
      const inspected=[];
      host.hooks.inspectDraft=d=>{if(d.text)inspected.push(d.text);return 'match';};
      await enter();await expectSent(output.replace('\n','\n\n'));
      assert.deepEqual(inspected,[output]);
      delete host.hooks.inspectDraft;
      await noNativeChinese();
    }
    for(const handleDeletion of [false,true]){
      await load();
      await page.evaluate(enabled=>{
        window.handleDeletion=enabled;
        draft('Test message\nTest hehe\n');
      },handleDeletion);
      output='Hello';
      await fill('你好');await enter();await wait('Hello');
      assert.equal(await native(),'');
      assert.deepEqual(await sent(),[]);
      await enter();await expectSent('Hello');
      await noNativeChinese();
    }
    // A stale custom paragraph binding cannot authorize a send. The next
    // gesture may clear that same visible residue even if the binding is
    // still broken. Clearing must restore a verifiable empty model.
    await load();
    await page.evaluate(()=>{
      window.customParagraph=window.paragraphPaste=true;
      const el=document.querySelector('#entry'),editor=el.__lexicalEditor;
      const byKey=editor.getElementByKey.bind(editor);
      editor.getElementByKey=key=>el.childNodes.length>1?el.lastChild:byKey(key);
    });
    await fill('Test\nTest');await enter();
    await ui.until(s=>!s.field.busy && s.status.value.includes('网页正文核对失败'));
    assert.deepEqual(await sent(),[]);
    assert.equal(await native(),'Test\n\nTest');
    await fill('你好');await enter();await wait('Hello');
    assert.equal(await native(),'');
    await enter();await expectSent('Hello');await noNativeChinese();
    for(const mode of ['english','empty','changed','hidden']){
      await load();
      await page.evaluate(()=>{
        const editor=document.querySelector('#entry').__lexicalEditor;
        draft('Old\nDraft');
        const stale=editor.getEditorState();
        draft('Old Draft');
        const restored=editor.getEditorState(),read=editor.getEditorState.bind(editor);
        editor.getEditorState=()=>read()===restored?stale:read();
      });
      if(mode==='hidden')await page.locator('#entry span').evaluate(n=>n.hidden=true);
      if(mode==='changed')host.hooks.readFailure=()=>page.evaluate(()=>draft('Someone edited this'));
      await fill(mode==='empty'?'':'New message');await enter();
      if(mode==='english')await expectSent('New message');
      else if(mode==='empty'){
        await page.waitForFunction(()=>bodyText()==='');
        assert.deepEqual(await sent(),[]);
      }else{
        await ui.until(s=>!s.field.busy && s.status.value.includes('未发送'));
        assert.deepEqual(await sent(),[]);
        assert.equal(await native(),mode==='changed'?'Someone edited this':'Old\nDraft');
      }
      delete host.hooks.readFailure;
    }
    console.log('PASS custom Lexical paragraphs, exact body, terminal newline and next-message recovery');
    for(const mode of ['recover','blocked','changed','still-flat']){
      await load();
      await page.evaluate(mode=>{
        window.flattenPaste=true;
        window.replacements=0;
        document.querySelector('#entry').addEventListener('beforeinput',e=>{
          if(e.inputType!=='insertReplacementText')return;
          replacements++;
          if(mode==='still-flat'){e.stopImmediatePropagation();e.preventDefault();}
        },true);
      },mode);
      const lines='First\n\nSecond 😎';
      host.hooks.inspectDraft=async d=>{
        if(d.text===lines.replaceAll('\n',' ')){
          assert.equal(d.requireModel,true);
          if(mode==='blocked')return 'block';
          if(mode==='changed')await page.evaluate(()=>draft('New draft'));
        }
        return 'match';
      };
      await fill(lines);await enter();
      if(mode==='recover')await expectSent(lines);
      else{
        await ui.until(s=>!s.field.busy && s.status.value.includes('未发送'));
        assert.deepEqual(await sent(),[]);
        assert.equal((await ui.snapshot()).field.value,lines);
        if(mode==='changed')assert.equal(await native(),'New draft');
      }
      assert.equal(await page.evaluate(()=>replacements),['recover','still-flat'].includes(mode)?1:0);
      delete host.hooks.inspectDraft;
    }
    console.log('PASS flattened paste, single exact replacement, rejected model, changed draft and ignored replacement');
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
    await load();await page.evaluate(()=>draft('Old reply 😊'));
    await ui.click('field');await page.keyboard.press('Shift+Enter');
    assert.equal(await native(),'Old reply 😊');
    await enter();await page.waitForFunction(()=>!bodyText());
    assert.deepEqual(await sent(),[]);
    await load();await page.evaluate(()=>draft('Other old draft'));
    await page.locator('#go').click();await page.waitForFunction(()=>!bodyText());
    assert.deepEqual(await sent(),[]);
    await load();
    await page.evaluate(()=>draft('Draft A'));
    const switching=holdCheck('inspect');
    await fill('第一条');await enter();await switching.ready();
    await change();await wait('');await page.evaluate(()=>draft('Draft B'));
    switching.resume('match');
    await ui.click('field');await page.keyboard.insertText('第二条');
    await wait('第二条');assert.equal(await native(),'Draft B');assert.deepEqual(await sent(),[]);
    await load();
    await page.evaluate(()=>draft('Old draft'));
    output='阿萨';attempts=0;
    await fill('阿萨');await enter();await ui.until(s=>s.status.value.includes('重译后仍有中文'));
    assert.equal(attempts,2);assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    output='Hello';await fill('Ready 😊');await enter();await expectSent('Ready 😊');
    console.log('PASS automatic web draft cleanup, empty send and retry after short echoed translation');
    await load();await page.evaluate(()=>draft('old draft'));await ui.until(s=>s.field.visible);
    await fill('Plain text');await enter();await expectSent('Plain text');
    const assertCleared=async(old,final)=>{
      const edits=await page.evaluate(()=>window.edits);
      const from=edits.indexOf(old),to=edits.indexOf(final);
      assert(from>=0 && to>from && edits.slice(from+1,to).includes(''),JSON.stringify(edits));
    };
    await assertCleared('old draft','Plain text');
    for(const kind of ['text','image','text-fallback']){
      await load();
      await page.evaluate(kind=>{
        const el=document.querySelector('#entry');
        window.handleDeletion=kind!=='text-fallback';
        if(kind==='image')pickImageEmoji();
        else draft(kind==='text'?'😍':'\u200b😍');
        // WhatsApp can consume an empty paste. A cleared DOM alone is not
        // enough when a controlled editor ignores browser text replacement.
        el.addEventListener('paste',e=>{
          if(!e.clipboardData.getData('text/plain')){
            e.preventDefault();e.stopImmediatePropagation();
          }
        },true);
        if(handleDeletion)el.addEventListener('input',e=>{
          if(e.inputType==='insertText' && !e.data)e.stopImmediatePropagation();
        },true);
        window.writes=[];
        el.addEventListener('paste',e=>{
          if(e.clipboardData.getData('text/plain'))writes.push(bodyText());
        },true);
      },kind);
      await fill('新的原文');await enter();await wait('Hello');
      if(kind==='text')await ui.click('send');else await enter();
      await expectSent('Hello');
      assert.deepEqual(await page.evaluate(()=>writes),['']);
      assert.equal(await native(),'');await noNativeChinese();
    }
    console.log('PASS restored emoji cleared from Lexical before plain review, including ignored empty paste');
    await load();await page.evaluate(()=>{
      draft('😂');
      // A page may also restore the old model immediately on focus loss.
      document.querySelector('#entry').addEventListener('blur',()=>{
        if(!bodyText())queueMicrotask(()=>draft('😂'));
      });
      document.querySelector('#entry').addEventListener('paste',event=>{
        if(!event.clipboardData.getData('text/plain')){
          event.stopImmediatePropagation();event.preventDefault();
        }
      },true);
    });
    await fill('Keep this');await enter();
    await ui.until(s=>s.status.value.includes('未发送'));
    await wait('Keep this');assert.equal(await native(),'😂');assert.deepEqual(await sent(),[]);
    assert(!(await page.evaluate(()=>edits.includes('Keep this'))));
    await load();
    await page.evaluate(()=>{
      draft('😍');
      const button=document.createElement('button');
      button.id='clock';button.type='button';button.ariaLabel='设置定时消息';
      button.innerHTML='<span data-icon="clock"><svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg></span>';
      window.clockClicks=0;button.onclick=()=>clockClicks++;
      document.querySelector('#go').before(button);
    });
    const clock=page.locator('#clock');
    await clock.click();
    assert.equal(await page.evaluate(()=>clockClicks),1);
    await clock.evaluate(n=>n.ariaLabel='未知操作');
    await clock.click();
    await clock.evaluate(n=>{n.ariaLabel='设置定时消息';n.type='submit';});
    await clock.click();
    await clock.evaluate(n=>{n.type='button';n.firstChild.dataset.icon='send';});
    await clock.click();
    assert.equal(await page.evaluate(()=>clockClicks),1);
    assert.equal(await native(),'😍');assert.deepEqual(await sent(),[]);
    console.log('PASS only the labeled schedule settings button opens with a web draft');
    await load('quick','zh-CN');output='谢谢 😊';await fill('Merci 😊');await enter();await wait(output);
    assert.equal(await native(),'');await enter();await expectSent(output);
    await load('quick','zh-CN');await fill('中文目标');await enter();await expectSent('中文目标');
    for(const [lang,answer] of [['ja','明日です'],['yue','聽日見啦']]){
      await load('quick',lang);output=lang==='ja'?'未翻译です':'未翻译';attempts=0;
      await fill(output);await enter();await ui.until(s=>s.status.value.includes('重译后仍'));
      assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
      await load('quick',lang);output=answer;await fill('明天见');await enter();await wait(answer);
      await enter();await expectSent(answer);
    }
    await load();firstOutput='Please contact 张伟';output='Please contact Zhang Wei';attempts=0;
    await fill('请联系张伟');await enter();await wait(output);
    assert.equal(attempts,2);assert.equal(await native(),'');await enter();await expectSent(output);
    firstOutput=null;output='Hello';
    console.log('PASS target Chinese, Japanese, Cantonese and one fresh translation on mixed output');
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
    await load();await fill('原文');await enter();await wait('Hello');
    await page.keyboard.press('Control+a');await page.keyboard.press('Backspace');await wait('');
    await fill('下一条');await enter();await wait('Hello');await enter();await expectSent('Hello');
    await load();await fill('Hi');await page.locator('#face').click();
    await page.locator('[data-testid=emoji-picker] button').click();await wait('Hi😂');
    await ui.click('send');await expectSent('Hi😂');
    await load();await fill('翻译后加表情');await enter();await wait('Hello');
    for(const expected of ['Hello😂','Hello😂😂']){
      await page.locator('#face').click();await page.locator('[data-testid=emoji-picker] button').click();
      await wait(expected);assert.deepEqual(await sent(),[]);
      await page.waitForFunction(()=>bodyText()==='' && !document.querySelector('#entry').textContent);
    }
    await enter();await expectSent('Hello😂😂');
    await load();await fill('👍🏽👩‍💻🇵🇹');await enter();await expectSent('👍🏽👩‍💻🇵🇹');
    await load();await fill('Hi');await page.locator('#face').click();
    await page.locator('[data-testid=emoji-picker] button').evaluate(button=>{
      button.parentNode.onclick=()=>{draft('\u200b🤓');button.parentNode.remove();};
    });
    await page.locator('[data-testid=emoji-picker] button').click();
    await ui.click('send');await expectSent('Hi🤓');
    await load();await fill('你好');await page.locator('#face').click();
    await page.locator('[data-testid=emoji-picker] button').click();await wait('你好😂');
    await page.waitForFunction(()=>bodyText()==='');
    output='Hello 😂';await enter();await wait(output);await ui.click('send');await expectSent(output);
    // Real Lexical DecoratorNode, not a text emoji. Some paste handlers
    // consume an empty payload without removing the selected image.
    for(const failFirst of [false,true]){
      await load();await fill('中文加表情');await page.locator('#face').click();
      await page.locator('[data-testid=emoji-picker] button').evaluate(button=>{
        const el=document.querySelector('#entry');
        el.addEventListener('paste',event=>{
          if(!event.clipboardData.getData('text/plain')){
            event.stopImmediatePropagation();event.preventDefault();
          }
        },true);
        button.parentNode.onclick=()=>{pickImageEmoji();button.parentNode.remove();};
      });
      await page.locator('[data-testid=emoji-picker] button').click();
      await wait('中文加表情😍');output='A question 😍';await enter();await wait(output);
      if(failFirst)host.hooks.verifyDraft=async()=> 'block';
      await ui.click('send');
      if(failFirst){
        await ui.until(s=>s.status.value.includes('未发送') && s.field.value===output);
        assert.deepEqual(await sent(),[]);delete host.hooks.verifyDraft;
        await page.evaluate(()=>pickImageEmoji('Leftover '));
        await fill('Plain retry');await enter();await expectSent('Plain retry');
      }else await expectSent(output);
      await noNativeChinese();
      assert.equal(await page.locator('#entry img').count(),0);
      assert.equal(await native(),'');
    }
    console.log('PASS native picker image before translation, stuck emoji and subsequent plain retry');
    output='Hello';
    console.log('PASS consecutive picker, mixed emoji clusters, invisible separators, translated emoji');
    host.store['gm:translate:inline-composer:'+new URL(url).origin]=false;
    await load();await page.evaluate(()=>draft('原生草稿'));
    await ui.until(s=>s.field.visible && !s.field.value && !s.toggle && !s.restore && !s.native && !s.import);
    await ui.click('shield');await fill('新消息');await enter();await wait('Hello');
    assert.equal(await native(),'');
    await page.evaluate(()=>draft('new text'));await wait('Hello');
    assert.equal(await native(),'new text');assert.deepEqual(await sent(),[]);
    await fill('Edited 😊');await ui.click('send');await expectSent('Edited 😊');
    await assertCleared('new text','Edited 😊');
    console.log('PASS foreign direct, emoji, old preferences ignored, clear before translation and replace fresh residue on send');
    await load();
    await ui.click('field');
    await page.keyboard.press('@');
    await ui.until(s=>s.field.value==='@' && s.status.value.includes('不会提醒'));
    assert.equal(await native(),'');
    await page.keyboard.type('Alice');await enter();await expectSent('@Alice');await load();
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
    console.log('PASS plain @ without mention, IME selection and file-only paste payload');
    await load();
    await page.evaluate(()=>draft('原生中文草稿'));
    await ui.until(s=>s.field.visible && !s.import);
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
    // A portal edits a previous message while the chat underneath still has both drafts.
    const editMarkup=portalContents(capturedEdit,new URL(url).hostname);
    const nestedMarkup=portalContents(nestedEdit,new URL(url).hostname);
    for(const extra of [{tag:'script'},{onclick:'invalid'},{parent:999},{classes:['unknown']}])
      assert.throws(()=>portalContents({...capturedEdit,nodes:[capturedEdit.nodes[0],{...capturedEdit.nodes[1],...extra}]},capturedEdit.host));
    const openEdit=async (heading='编辑消息',icon='wds-ic-checkmark',initial='Morning',webRow=false,splitPreview=false)=>{
      await load();
      await fill('待发草稿');
      await page.evaluate(()=>draft('old draft'));
      await page.evaluate(({heading,icon,initial,webRow,splitPreview,editMarkup})=>{
        const dialog=document.createElement('div');
        dialog.id='edit-dialog';
        dialog.setAttribute('role','dialog');
        dialog.style.cssText='position:fixed;top:80px;left:300px;width:560px;background:white;padding:20px;z-index:30';
        if(webRow){
          // Only synthetic labels and the local click targets are added to the captured shape.
          dialog.innerHTML=editMarkup;
          dialog.querySelector('header h2 span').textContent=heading;
          const caption=dialog.querySelector('[role=textbox]');
          caption.id='caption';
          caption.parentElement.parentElement.style.flex='1';
          dialog.querySelector('[role=button]').id='edit-emoji';
          dialog.querySelector('.line button').id='save-edit';
          for(const icon of dialog.querySelectorAll('svg')){
            icon.setAttribute('width','20');
            icon.setAttribute('height','20');
            icon.querySelector('path').setAttribute('d','M1 10 L8 17 L18 3');
          }
          dialog.querySelector('.selectable-text').textContent=webRow==='localized'?initial:initial+' 😍';
          if(webRow==='localized'){
            caption.dataset.testid='edit-message-inputbox';
            caption.ariaLabel=caption.title='输入消息';
            dialog.querySelector('#edit-emoji').title='打开表情符号面板，消息编辑';
            dialog.querySelector('#save-edit').ariaLabel='发送编辑过的消息';
          }
          window.emojiOpened=0;
          dialog.querySelector('#edit-emoji').onclick=()=>emojiOpened++;
        }else{
          dialog.innerHTML='<header><button aria-label="关闭">×</button><span>'+heading+'</span></header>'+
            '<div class="message-out"><span><img alt="😍"></span></div>'+
            '<div class="line" data-testid="conversation-compose-box">'+
            '<div style="flex:1;white-space:pre-wrap" contenteditable="true" role="textbox" id="caption" aria-label="消息"></div>'+
            '<button aria-label="表情">☺</button><button id="save-edit" type="button"><span data-icon="'+icon+'"><svg width="20" height="20"><path d="M1 10 L8 17 L18 3"/></svg></span></button></div>';
          dialog.querySelector('.message-out span').prepend(initial+' ');
          if(splitPreview==='sprite'){
            dialog.querySelector('.message-out img').outerHTML='<span role="img" data-emoji="😍" aria-label="😍" style="display:inline-block;width:1em;height:1em"></span>';
          }else if(splitPreview){
            const bubble=dialog.querySelector('.message-out');
            const first=document.createElement('p'),second=document.createElement('p');
            first.append(bubble.firstChild.firstChild);
            second.append(bubble.querySelector('img'));
            bubble.replaceChildren(first,second);
          }
        }
        document.body.append(dialog);
        window.saved=[];
        window.handleDeletion=true;
        if(webRow==='localized')mountCaption(initial,false);
        else mountCaption(initial+' ');
        window.changes=[];
        new MutationObserver(()=>changes.push(captionText())).observe(dialog.querySelector('#caption'),{subtree:true,characterData:true,childList:true});
        dialog.querySelector('header button').onclick=()=>dialog.remove();
        dialog.querySelector('#save-edit').onclick=()=>{saved.push(captionText());dialog.remove()};
        if(heading==='Edit message'){
          const header=dialog.querySelector('header');
          header.replaceWith(...header.childNodes);
          const save=dialog.querySelector('#save-edit');
          for(let i=0;i<14;i++){
            const wrap=document.createElement('div');
            save.replaceWith(wrap);wrap.append(save);
          }
        }
        dialog.querySelector('#caption').focus();
      },{heading,icon,initial,webRow,splitPreview,editMarkup:webRow==='nested'||webRow==='localized'?nestedMarkup:webRow?editMarkup:null});
      if(webRow==='localized'){
        await page.waitForFunction(text=>captionText()===text,initial);
        await ui.until(s=>s.field.visible && s.field.placeholder==='编辑消息' && s.field.value===initial);
        return;
      }
      await page.waitForFunction(text=>captionText()===text,initial+' 😍');
      await ui.until(s=>s.field.visible && s.field.placeholder==='编辑消息' && s.field.value===initial+' 😍');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'bt-safe-composer');
      await page.keyboard.press('End');
      await page.keyboard.press('Backspace');await page.keyboard.press('Backspace');
      await wait(initial);
      assert.equal(await page.evaluate(()=>captionText()),initial+' 😍');
    };
    const saved=()=>page.evaluate(()=>saved);
    const checkEdit=async expected=>{
      await page.waitForFunction(()=>saved.length);
      await ui.until(s=>s.field.visible && s.field.value==='待发草稿');
      assert.deepEqual(await saved(),[expected]);assert.deepEqual(await sent(),[]);
      assert.equal(await native(),'old draft');
      assert.equal(await page.locator('#bt-main-guard-alert:visible,#bt-safe-paused:visible').count(),0);
    };
    // The edit portal can enforce focus containment while the chat remains mounted.
    // Bound the synthetic focus loop so a regression cannot hang the test process.
    await openEdit();
    await page.evaluate(()=>{
      const area=document.querySelector('#edit-dialog');
      area.style.transform='translate(4px,6px)';
      window.trapped=0;
      document.addEventListener('focusin',e=>{
        if(!area.isConnected || area.contains(e.target) || trapped>=8)return;
        trapped++;
        queueMicrotask(()=>area.querySelector('#caption').focus());
      },true);
      area.querySelector('#caption').focus();
    });
    await page.waitForTimeout(320);
    assert.equal(await page.evaluate(()=>trapped),0,'edit focus must stay inside the dialog');
    await ui.until(s=>s.field.focused && s.field.clickable);
    await fill('New text 😊');await enter();await checkEdit('New text 😊');
    console.log('PASS confined modal focus, transformed dialog, exact saved edit');
    await openEdit();
    await page.evaluate(()=>{window.restoreEmptyEdit=true});
    await fill('Revised amount');await enter();await checkEdit('Revised amount');
    assert.equal(await page.evaluate(()=>window.reverted),0,'the edit must never become an empty message');
    console.log('PASS native editor restores empty edits, direct replacement keeps the full revision');
    for(const [glyph,label] of [['wds-ic-checkmark-medium','发送'],['wds-ic-checkmark-bold',''],['wds-ic-checkmark','确认编辑'],['checkmark','Save changes']]){
      await openEdit('编辑消息',glyph);
      await page.locator('#save-edit').evaluate((n,label)=>{if(label)n.ariaLabel=label;},label);
      await fill('修订文字');
      await page.locator('#save-edit svg').click();await wait('Hello');
      assert.deepEqual(await saved(),[]);
      await fill('Reviewed revision 🎈');await enter();await checkEdit('Reviewed revision 🎈');
    }
    await openEdit();
    await page.locator('#save-edit').evaluate(b=>{
      b.ariaLabel='发送消息';
      b.dataset.testid='compose-btn-send';
      b.firstElementChild.tabIndex=0;
    });
    await fill('Water and electricity bills');
    await page.locator('#save-edit svg').click();
    await checkEdit('Water and electricity bills');
    for(const click of [false,true]){
      await openEdit('编辑消息','wds-ic-checkmark-medium','示例文字');
      await page.locator('#save-edit').evaluate(b=>{
        b.ariaLabel='发送消息';
        window.restoreEmptyEdit=true;
        const chat=document.querySelector('#main');
        chat.inert=true;
        chat.setAttribute('aria-hidden','true');
        b.addEventListener('click',()=>{chat.inert=false;chat.removeAttribute('aria-hidden')});
      });
      await fill('新的内容');await enter();await wait('Hello');
      assert.equal(await page.evaluate(()=>captionText()),'示例文字 😍');
      await fill('Revised 👋');
      if(click)await page.locator('#save-edit svg').click();else await enter();
      await checkEdit('Revised 👋');
      assert.equal(await page.evaluate(()=>window.reverted),0);
    }
    console.log('PASS scoped save icons and localised labels, independent of the chat Send button');
    // A punctuation-only change still needs the modal save action. The background composer stays live.
    for(const variant of ['webRow','confirm','shortcut','svg','editTitle','nested']){
      for(const click of [false,true]){
        await openEdit('编辑消息',null,'. Sample sentence',true);
        await page.locator('#save-edit').evaluate((b,kind)=>{
          if(kind==='webRow')return;
          const icon=b.querySelector('span');
          icon.dataset.icon='wds-ic-checkmark';
          if(kind==='confirm'){
            b.ariaLabel='确认修改';
            icon.dataset.icon='wds-ic-checkmark-large';
          }else if(kind==='shortcut'){
            b.ariaLabel='发送消息 (Enter)';
            b.dataset.testid='compose-btn-send';
          }else if(kind==='svg'){
            icon.removeAttribute('data-icon');
            icon.querySelector('title').textContent='checkmark';
            b.ariaLabel='发送';
          }else if(kind==='editTitle'){
            icon.dataset.icon='ic-checkmark';
            b.ariaLabel='编辑消息';
          }else{
            b.ariaLabel='保存更改';
            icon.contentEditable='false';
            icon.tabIndex=0;
          }
        },variant);
        await fill('Sample sentence');
        const verified=log.filter(m=>m==='verifyDraft').length;
        if(click)await page.locator('#save-edit svg').click();
        else await enter();
        await checkEdit('Sample sentence');
        assert(log.filter(m=>m==='verifyDraft').length>verified);
        assert.equal(await page.evaluate(()=>emojiOpened),0);
      }
    }
    console.log('PASS WhatsApp edit checkmark and Enter, punctuation removal without sending a new message');
    // The capture records topology, never labels or user text. Supply each
    // label independently so a recognized icon cannot hide a label failure.
    for(const variant of ['captured','wrapped','pair','label','implicit','role','picker','regular','bidi','hint','svgTitle','confirm','action']){
      for(const click of [false,true]){
        await openEdit('编辑消息',null,'My final tes','nested');
        await page.locator('#save-edit').evaluate((b,kind)=>{
          const line=b.parentElement,picker=b.previousElementSibling;
          line.dataset.testid='conversation-compose-box';
          b.closest('[role=dialog]').style.background='#161616';
          if(kind==='captured')return;
          if(kind==='bidi')b.ariaLabel='\u2068保存\u2069';
          else if(kind==='hint')b.ariaLabel='保存更改（回车）';
          else if(kind==='svgTitle')b.querySelector('title').textContent='保存';
          else if(kind==='action')b.dataset.testid='edit-message-confirm';
          else if(kind==='confirm'){
            b.ariaLabel='确认编辑消息';b.querySelector('span').dataset.icon='wds-ic-checkmark';
          }else if(kind==='wrapped' || kind==='pair'){
            const wrap=document.createElement('div');
            b.before(wrap);
            if(kind==='pair')wrap.append(picker);
            wrap.append(b);
          }else if(kind==='label')b.ariaLabel='编辑消息';
          else if(kind==='implicit')b.removeAttribute('type');
          else if(kind==='role'){
            const tick=document.createElement('div');
            tick.role='button';tick.tabIndex=0;tick.id=b.id;tick.innerHTML=b.innerHTML;
            tick.onclick=b.onclick;b.replaceWith(tick);
          }else if(kind==='picker'){
            const emoji=document.createElement('button');
            emoji.type='button';emoji.ariaLabel='表情';emoji.innerHTML=picker.innerHTML;
            picker.replaceWith(emoji);
          }else b.querySelector('span').dataset.icon='wds-ic-checkmark-regular';
        },variant);
        await page.keyboard.type('t');
        await wait('My final test');
        const verified=log.filter(m=>m==='verifyDraft').length;
        if(click)await page.locator('#save-edit svg').click();
        else await enter();
        await checkEdit('My final test');
        assert(log.filter(m=>m==='verifyDraft').length>verified,variant+' requires host verification');
      }
    }
    console.log('PASS WhatsApp dark edit portal, final character revision by Enter and nested checkmark');
    for(const click of [false,true]){
      await openEdit('编辑消息',null,'Test','localized');
      const verified=log.filter(m=>m==='verifyDraft').length;
      await fill('Revised test');
      if(click)await page.locator('#save-edit svg').click();
      else await enter();
      await ui.until(s=>s.field.value==='待发草稿'||s.status.value.includes('无法确定保存按钮'));
      assert.deepEqual(await saved(),['Revised test'],'localized WhatsApp edit must save one revision');
      await checkEdit('Revised test');
      assert(log.filter(m=>m==='verifyDraft').length>verified);
      assert.equal(await page.evaluate(()=>emojiOpened),0);
    }
    await openEdit('编辑消息',null,'Test','localized');
    await fill('中文修改');
    await page.locator('#save-edit svg').click();await wait('Hello');
    assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    assert.equal(await page.evaluate(()=>captionText()),'Test');
    await enter();await checkEdit('Hello');
    for(const conflict of ['duplicate','send','picker']){
      await openEdit('编辑消息',null,'Test','localized');
      await fill('Blocked revision');
      await page.locator('#save-edit').evaluate((b,kind)=>{
        if(kind==='duplicate')b.after(b.cloneNode(true));
        if(kind==='send')b.querySelector('span').dataset.icon='wds-ic-send-filled';
        if(kind==='picker')b.previousElementSibling.title='转发';
      },conflict);
      await enter();
      await ui.until(s=>!s.field.busy && s.status.value.includes('无法确定保存按钮'));
      await wait('Blocked revision');
      assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    }
    console.log('PASS localized WhatsApp edited-message action, Enter, checkmark and Chinese protection');
    for(const portal of [true,'nested']){
      await openEdit('编辑消息',null,'Sample',portal);
      if(portal==='nested')await page.locator('#save-edit').evaluate(b=>b.ariaLabel='编辑消息');
      await page.locator('#edit-emoji svg').click();
      assert.equal(await page.evaluate(()=>emojiOpened),1);
      await fill('中文修改');
      await page.locator('#save-edit svg').click();await wait('Hello');
      assert.equal(await page.evaluate(()=>captionText()),'Sample 😍');
      assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
      await enter();await checkEdit('Hello');
      assert(!(await page.evaluate(()=>changes.some(t=>/\p{Script=Han}/u.test(t)))));
    }
    for(const scenario of ['extra button','send glyph','other action','missing picker','named wrapper','other picker','extra link']){
      await openEdit('编辑消息',null,'Sample',true);
      await fill('Safe revision');
      await page.locator('#save-edit').evaluate((b,kind)=>{
        if(kind==='extra button'){
          const copy=b.cloneNode(true);copy.onclick=b.onclick;b.after(copy);
        }else if(kind==='send glyph')b.querySelector('span').dataset.icon='wds-ic-send-filled';
        else if(kind==='other action')b.ariaLabel='删除';
        else if(kind==='named wrapper'){
          const n=document.createElement('div');n.ariaLabel='删除';b.replaceWith(n);n.append(b);
        }else if(kind==='other picker')b.previousElementSibling.ariaLabel='转发';
        else if(kind==='extra link')b.insertAdjacentHTML('beforebegin','<a href="#">More</a>');
        else document.querySelector('#edit-emoji').remove();
      },scenario);
      await enter();
      await ui.until(s=>!s.field.busy && s.status.value.includes('无法确定保存按钮'));
      if(scenario==='extra button' || scenario==='missing picker'){
        await page.locator('#save-edit svg').first().click();
        await ui.until(s=>!s.field.busy && s.status.value.includes('无法确定保存按钮'));
      }
      await wait('Safe revision');
      assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
      assert.equal(await native(),'old draft');
    }
    await openEdit('编辑消息',null,'Sample',true);
    const pendingEdit=holdCheck('send');
    await enter();await pendingEdit.ready();
    await page.locator('#edit-dialog [role=row] .selectable-text').evaluate(n=>n.textContent='A different message');
    pendingEdit.resume();
    await ui.until(s=>!s.field.busy);
    assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    for(const change of ['body','emoji','identity','paragraph','blank-paragraph','wrapper','metadata','removed','withdrawn','sprite']){
      if(change==='blank-paragraph')await openEdit('编辑消息','wds-ic-checkmark','Morning',false,true);
      else if(change==='sprite')await openEdit('编辑消息','wds-ic-checkmark','Morning',false,'sprite');
      else await openEdit();
      await fill('My revision');
      const check=holdCheck('send');
      if(['emoji','sprite','removed'].includes(change))await page.locator('#save-edit svg').click();
      else await enter();
      await check.ready();
      await page.locator('#edit-dialog .message-out').evaluate((bubble,kind)=>{
        if(kind==='body')bubble.querySelector('span').firstChild.data='Different message ';
        if(kind==='emoji')bubble.querySelector('img').alt='😅';
        if(kind==='removed')bubble.remove();
        if(kind==='withdrawn')bubble.innerHTML='<span data-icon="recalled"></span>This message was deleted';
        if(kind==='sprite'){
          const emoji=bubble.querySelector('[data-emoji]');
          emoji.ariaLabel=emoji.dataset.emoji='😅';
        }
        if(kind==='identity')bubble.dataset.messageId='different-id';
        if(kind==='blank-paragraph')bubble.firstChild.insertAdjacentHTML('afterend','<p><br></p>');
        if(kind==='paragraph'||kind==='wrapper'){
          const p=document.createElement('p');
          p.append(...bubble.firstElementChild.childNodes);
          bubble.replaceChildren(p);
          if(kind==='paragraph'){
            const next=document.createElement('p');
            next.append(p.lastChild);
            p.after(next);
          }
        }
        if(kind==='metadata'){
          const time=document.createElement('span');
          time.dataset.testid='msg-meta';
          time.textContent='12:30';
          bubble.append(time);
        }
      },change);
      check.resume();
      if(change==='metadata'||change==='wrapper')await checkEdit('My revision');
      else{
        await ui.until(s=>!s.field.busy);
        assert.deepEqual(await saved(),[],change);
        assert.deepEqual(await sent(),[]);
        await wait('My revision');
        assert.equal(await native(),'old draft');
      }
    }
    console.log('PASS edit preview body, emoji and identity changes cancel save, paragraph changes cancel save, wrapper and metadata changes do not');
    console.log('PASS edit row preserves translated drafts, rejects conflicting controls and changed messages');
    await openEdit();
    const checks=log.filter(m=>m==='verifyDraft').length;
    await page.locator('#save-edit svg').click();
    await checkEdit('Morning');
    assert(log.filter(m=>m==='verifyDraft').length>checks);
    await openEdit('Edit message','checkmark');
    await enter();await checkEdit('Morning');
    await openEdit();
    await fill('测试编辑');await page.locator('#save-edit svg').click();await wait('Hello');
    assert.equal(await page.evaluate(()=>captionText()),'Morning 😍');
    assert.deepEqual(await saved(),[]);
    await page.keyboard.press('Control+z');await wait('测试编辑');
    await enter();await wait('Hello');
    await fill('Hey again 😊');await enter();await checkEdit('Hey again 😊');
    assert(!(await page.evaluate(()=>changes.some(t=>/\p{Script=Han}/u.test(t)))));
    console.log('PASS edit overlay prefill, emoji deletion, translated edit and isolated chat drafts');
    await openEdit();await fill('临时修改');
    await page.locator('#edit-dialog header button').click();
    await ui.until(s=>s.field.visible && s.field.value==='待发草稿');
    assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    assert.equal(await page.evaluate(()=>captionText()),'Morning 😍');
    await openEdit();await page.keyboard.press('Control+a');await page.keyboard.press('Backspace');await wait('');
    await enter();await page.locator('#save-edit').click();await page.waitForTimeout(250);
    assert.deepEqual(await saved(),[]);assert.equal(await page.evaluate(()=>captionText()),'Morning 😍');
    await wait('');
    await fill('Safe revision');
    host.hooks.verifyDraft=async()=> 'block';
    await enter();await ui.until(s=>!s.field.busy && s.status.value.includes('未保存'));
    delete host.hooks.verifyDraft;
    assert.deepEqual(await saved(),[]);await wait('Safe revision');
    await enter();await checkEdit('Safe revision');

    await openEdit();
    const saveCheck=holdCheck('send');
    await page.locator('#save-edit').click();await saveCheck.ready();
    await page.locator('#save-edit').evaluate(b=>{
      const copy=b.cloneNode(true);
      copy.onclick=b.onclick;b.replaceWith(copy);
    });
    saveCheck.resume();
    await page.waitForTimeout(400);assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    for(const scenario of ['ambiguous','separate send','wrong title','changed chat']){
      await openEdit();
      if(scenario==='ambiguous')await page.evaluate(()=>{
        const b=document.querySelector('#save-edit');b.after(b.cloneNode(true));
      });
      if(scenario==='separate send')await page.evaluate(()=>{
        const b=document.querySelector('#save-edit');
        b.insertAdjacentHTML('afterend','<button aria-label="发送消息"><span data-icon="wds-ic-send-filled"></span></button>');
      });
      if(scenario==='wrong title')await page.evaluate(()=>{
        document.querySelector('#edit-dialog header span').textContent='其他操作';
        document.querySelector('#edit-dialog .message-out span').textContent='编辑消息';
      });
      if(scenario==='changed chat'){
        await page.keyboard.insertText('中文');
        let finish;
        hold=new Promise(resolve=>{finish=resolve;});
        await enter();
        await ui.until(s=>s.status.value.includes('正在翻译'));
        await change();finish();hold=null;
        await page.waitForTimeout(600);
        assert.equal(await page.evaluate(()=>captionText()),'Morning 😍');
        await wait('Morning中文');
      }
      else{
        await page.locator('#save-edit').first().click();await page.waitForTimeout(250);
      }
      await page.locator('#edit-dialog').evaluate(el=>el.remove());
      await ui.until(s=>s.field.visible && s.field.value===(scenario==='changed chat'?'':'待发草稿'));
      assert.deepEqual(await saved(),[]);assert.deepEqual(await sent(),[]);
    }
    console.log('PASS no save for ambiguous controls or quoted edit titles, no chat draft restored after switching');
    const openMedia=async (kind,lexical=false)=>{
      await page.evaluate(({kind,lexical})=>{
        const panel=document.createElement('section');
        panel.id='preview';
        panel.style.cssText='position:fixed;left:330px;top:60px;width:370px;padding:30px;background:white';
        if(kind==='gif')panel.setAttribute('role','dialog');
        else panel.dataset.testid='media-preview';
        panel.innerHTML='<img alt="preview" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">'+
          '<div role="textbox" contenteditable="true" aria-label="添加配文" style="min-height:32px" id="caption"></div>'+
          '<button aria-label="Send" id="mediaSend"><span data-icon="send">➤</span></button>';
        document.querySelector('#main').append(panel);
        if(lexical)mountCaption();
        panel.querySelector('button').onclick=()=>{
          sent.push([kind,lexical?captionText():document.querySelector('#caption').innerText.trim()]);
          panel.remove();
        };
        panel.querySelector('#caption').focus();
      },{kind,lexical});
      await ui.until(s=>s.field.visible && s.field.placeholder==='添加配文');
    };
    for(const kind of ['image','gif']){
      await load();await fill('聊天草稿');await openMedia(kind);await wait('');
      await fill('配文');await page.locator('#mediaSend').click();await wait('Hello');
      assert.equal(await page.locator('#caption').innerText(),'');
      assert.deepEqual(await sent(),[]);
      await fill('Hello 新配文');output='Hello new caption';
      await page.locator('#mediaSend').click();await wait(output);
      assert.equal(await page.locator('#caption').innerText(),'');assert.deepEqual(await sent(),[]);
      output='Hello';
      await fill('Edited caption 😊');
      if(kind==='image')await page.locator('#mediaSend').click();else await enter();
      await wait('聊天草稿');
      assert.deepEqual(await sent(),[[kind,'Edited caption 😊']]);
      assert.equal(await native(),'');
      await openMedia(kind);await page.locator('#mediaSend').click();await wait('聊天草稿');
      assert.deepEqual(await sent(),[[kind,'Edited caption 😊'],[kind,'']]);
    }
    // The background chat remains visible beside the preview. Both controls
    // have live, independent Lexical models and separate Send buttons.
    for(const kind of ['gif','image']){
      await load();await fill('聊天草稿');await enter();await wait('Hello');
      await fill('Edited message 😍');
      host.hooks.verifyDraft=async()=> 'block';
      await enter();await ui.until(s=>s.status.value.includes('未发送'));
      delete host.hooks.verifyDraft;
      await page.evaluate(()=>pickImageEmoji());
      await openMedia(kind,true);await wait('');
      await fill('中文配文');await enter();await wait('Hello');
      if(kind==='image')await page.locator('#mediaSend').click();else await enter();
      await wait('Edited message 😍');
      assert.deepEqual(await sent(),[[kind,'Hello']]);
      assert.equal(await native(),'😍');
      await fill('Next chat');await enter();
      await page.waitForFunction(()=>sent.length===2);await wait('');
      assert.deepEqual(await sent(),[[kind,'Hello'],'Next chat']);
      assert.equal(await native(),'');await noNativeChinese();
    }
    console.log('PASS real Lexical media caption beside an occupied chat, then resume chat');
    // The preview can be a plain pane, with a caption several wrappers
    // away from the clock and a non-button Send action in the bottom bar.
    const splitPreview=async (kind,shape)=>{
      await load();
      await page.evaluate(()=>draft('Unrelated draft'));
      await openMedia(kind,true);
      await page.evaluate(shape=>{
        const pane=document.querySelector('#preview'),cap=document.querySelector('#caption');
        const first=document.querySelector('#mediaSend'),bar=document.createElement('div');
        if(shape!=='dialog')pane.removeAttribute('role');
        bar.style='display:flex;gap:12px;align-items:center';
        bar.innerHTML='<button aria-label="设置定时消息" type="button"><span data-icon="clock">◷</span></button>';
        bar.firstChild.onclick=()=>sent.push('clock');
        first.before(bar);
        const send=document.createElement('div');
        send.id='mediaSend';send.style='display:grid;place-items:center;width:52px;height:52px;border-radius:50%';
        if(shape!=='icon')send.tabIndex=0;
        if(shape==='deep'){send.role='button';send.ariaLabel='发送';}
        if(shape==='dialog')send.ariaLabel='发送 GIF';
        send.innerHTML='<span data-icon="wds-ic-send-filled"><svg width="22" height="22"><path d="M1 1 L20 11 L1 21 Z"/></svg></span>';
        send.onclick=first.onclick;first.remove();bar.append(send);
        if(shape==='selected' || shape==='selectedMany' || shape==='portal'){
          // Desktop exposes the count on the action itself. The nested
          // artwork need not provide a stable icon name.
          bar.insertAdjacentHTML('afterbegin','<button aria-label="打开动图"><img width="32" height="32"></button><button aria-label="移除附件">×</button><button aria-label="添加文件">+</button>');
          if(shape!=='selectedMany')send.role='button';
          send.ariaLabel=shape==='selectedMany'?'发送 2 项所选内容':'发送 1 项所选内容';
          send.firstChild.removeAttribute('data-icon');
          send.firstChild.ariaHidden='true';
          const group=document.createElement('div');
          group.role='group';send.before(group);group.append(send);
          if(shape==='portal'){
            // The attachment tray is a sibling of the preview body. Neither
            // owns the chat footer or inherits a dialog role from the app.
            pane.removeAttribute('data-testid');
            pane.className='copyable-area';
            pane.style.zIndex='20';
            const body=document.createElement('div'),line=document.createElement('div');
            body.append(pane.querySelector('img'),line);
            line.append(cap);
            line.insertAdjacentHTML('beforeend','<div role="button" aria-label="Emoji">☺</div>');
            bar.insertAdjacentHTML('afterbegin','<div role="tablist"><div role="list"><div role="listitem"><div role="button"><div role="tab" aria-selected="true"><img width="30" height="30"></div></div></div></div></div>');
            bar.querySelector('[data-icon=clock]').parentElement.onclick=()=>{window.clockClicked=true;};
            pane.prepend(body);
            pane.append(Object.assign(document.createElement('input'),{type:'file',hidden:true}));
            document.querySelector('#app').prepend(pane);
            cap.focus();
          }
        }
        if(shape==='sibling'){
          // The preview canvas, caption and emoji tool can share a test ID
          // while the clock, thumbnail and Send are in a sibling toolbar.
          const body=document.createElement('div');
          body.dataset.testid='media-preview';
          body.append(pane.querySelector('img'),cap);
          body.insertAdjacentHTML('beforeend','<button aria-label="Emoji">☺</button>');
          pane.prepend(body);
          bar.insertAdjacentHTML('afterbegin','<button aria-selected="true"><img width="32" height="32"></button>');
        }
        if(shape==='wrapper'){
          send.tabIndex=-1;
          send.firstChild.ariaHidden='true';
        }
        if(shape==='labelled'){
          const label=document.createElement('div');
          label.ariaLabel='发送';send.before(label);label.append(send);
        }
        if(shape==='album'){
          bar.insertAdjacentHTML('afterbegin','<button><img width="32" height="32"></button><button aria-selected="true"><img width="32" height="32"></button><button aria-label="Add media">+</button>');
          send.ariaLabel='发送 2 张照片';
          send.insertAdjacentHTML('beforeend','<span class="count">2</span>');
        }
        if(shape==='deep')for(const el of [cap,send]){
          for(let i=0;i<15;i++){
            const layer=document.createElement('div');
            el.before(layer);layer.append(el);
          }
        }
        window.captionEdits=[];
        new MutationObserver(()=>captionEdits.push(captionText())).observe(cap,{subtree:true,childList:true,characterData:true});
      },shape);
      await ui.until(s=>s.field.visible && s.field.placeholder==='添加配文');
    };
    for(const [kind,shape,click] of [['gif','sibling',false],['gif','wrapper',false],['gif','labelled',false],
        ['gif','portal',false],['image','portal',true],
        ['gif','selected',false],['gif','selected',true],['image','selectedMany',false],['image','selectedMany',true],
        ['gif','sibling',true],['gif','wrapper',true],['gif','labelled',true],
        ['gif','tab',false],['gif','tab',true],['gif','dialog',true],
        ['gif','icon',false],['image','deep',false],['image','album',true],['image','album',false]]){
      await splitPreview(kind,shape);
      await fill('中文配文');
      if(shape==='dialog' || shape==='icon'){
        // The preview can gain or lose its dialog role while typing. Keep
        // focus through a paint and send without clicking the textarea again.
        await page.locator('#preview').evaluate(async pane=>{
          if(pane.role==='dialog')pane.removeAttribute('role');else pane.role='dialog';
          pane.dispatchEvent(new Event('transitionend',{bubbles:true}));
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        });
        assert((await ui.snapshot()).field.focused);
      }
      await enter();await wait('Hello');
      assert.deepEqual(await sent(),[]);
      assert.equal(await page.evaluate(()=>captionText()),'');
      await fill('Edited caption 😊');
      if(click)await page.locator('#mediaSend svg').click();else await enter();
      await page.waitForFunction(()=>window.sent.length>0);await wait('');
      assert.deepEqual(await sent(),[[kind,'Edited caption 😊']]);
      assert.equal(await native(),'Unrelated draft');
      assert(!(await page.evaluate(()=>captionEdits.some(t=>/\p{Script=Han}/u.test(t)))));
      assert(!(await page.locator('#bt-site-changed').isVisible()));
    }
    await splitPreview('gif','portal');
    await fill('中文配文');await enter();await wait('Hello');
    await page.locator('#preview [data-icon=clock]').click();
    assert.equal(await page.evaluate(()=>window.clockClicked),true);
    assert.equal((await ui.snapshot()).field.value,'Hello');
    await ui.click('field');
    // Only the stable ID changes when two contacts have the same display name.
    await page.locator('#message').evaluate(m=>m.dataset.id='false_987654321@c.us_DEF');
    await enter();await wait('');
    assert.deepEqual(await sent(),[]);
    assert.equal(await page.evaluate(()=>captionText()),'');
    assert.equal(await native(),'Unrelated draft');
    await splitPreview('gif','tab');
    await page.locator('#mediaSend svg').click();
    await page.waitForFunction(()=>window.sent.length>0);
    assert.deepEqual(await sent(),[['gif','']]);assert.equal(await native(),'Unrelated draft');
    await splitPreview('gif','tab');
    await fill('中文配文');await page.locator('#mediaSend svg').click();await wait('Hello');
    assert.deepEqual(await sent(),[]);assert.equal(await page.evaluate(()=>captionText()),'');
    await fill('Hello 再见');await page.locator('#mediaSend svg').click();await wait('Hello');
    assert.deepEqual(await sent(),[]);assert.equal(await page.evaluate(()=>captionText()),'');
    console.log('PASS separate media toolbar, caption Enter and SVG click send only the approved media');
    await page.locator('#mediaSend').evaluate(b=>b.setAttribute('aria-disabled','true'));
    await enter();await ui.until(s=>!s.field.busy && s.status.value.includes('未发送'));
    assert.deepEqual(await sent(),[]);assert.equal(await native(),'Unrelated draft');
    await splitPreview('gif','tab');
    await page.locator('#mediaSend').evaluate(b=>{
      const other=b.cloneNode(true);other.id='duplicate';other.onclick=()=>sent.push('wrong');b.after(other);
    });
    await fill('中文配文');await enter();await wait('Hello');await enter();
    await ui.until(s=>!s.field.busy && s.status.value.includes('配文发送按钮') && s.status.value.includes('未发送'));
    assert(!(await page.locator('#bt-site-changed').isVisible()));
    assert.deepEqual(await sent(),[]);await wait('Hello');
    await page.locator('#duplicate').evaluate(n=>n.remove());
    await enter();await page.waitForFunction(()=>window.sent.length>0);await wait('');
    assert.deepEqual(await sent(),[['gif','Hello']]);assert.equal(await native(),'Unrelated draft');
    await splitPreview('gif','tab');await fill('Reviewed caption');
    const pendingCaption=holdCheck('send');
    await enter();await pendingCaption.ready();
    await page.locator('#mediaSend').evaluate(b=>{
      const other=b.cloneNode(true);other.onclick=()=>sent.push('wrong');b.replaceWith(other);
    });
    pendingCaption.resume();
    await ui.until(s=>!s.field.busy && s.field.value==='Reviewed caption');
    assert.deepEqual(await sent(),[]);assert.equal(await native(),'Unrelated draft');
    console.log('PASS ambiguous or replaced media control keeps the caption and never targets the chat');
    // A reused thumbnail can outlive its attachment. No node or image URL
    // changes when the app swaps a media ID or the browser replaces a FileList.
    for(const variant of ['stable','media id','file']){
      await load();await openMedia('image',true);
      await page.locator('#preview').evaluate(panel=>{
        panel.dataset.mediaId='asset-a';
        const input=document.createElement('input');
        input.type='file';input.hidden=true;
        panel.append(input);
        window.replaceFile=content=>{
          const data=new DataTransfer();
          data.items.add(new File([content],'photo.png',{type:'image/png',lastModified:123}));
          input.files=data.files;
        };
        replaceFile('a');
      });
      await fill('Reviewed caption');
      const check=holdCheck('send');
      if(variant==='file')await page.locator('#mediaSend').click();else await enter();
      await check.ready();
      await page.locator('#preview').evaluate((panel,kind)=>{
        if(kind==='media id')panel.dataset.mediaId='asset-b';
        if(kind==='file')replaceFile('b');
      },variant);
      check.resume();
      await ui.until(s=>!s.field.busy);
      assert.deepEqual(await sent(),variant==='stable'?[['image','Reviewed caption']]:[],variant);
      if(variant!=='stable'){
        await wait('Reviewed caption');
        await enter();await page.waitForFunction(()=>sent.length===1);
        assert.deepEqual(await sent(),[['image','Reviewed caption']]);
      }
      assert.equal(await native(),'');
    }
    console.log('PASS caption approval follows the original media and FileList, explicit retry targets the replacement');
    await splitPreview('gif','selected');
    await fill('Reviewed caption');
    const action=page.locator('#mediaSend');
    for(const label of ['发送 0 项所选内容','发送 1 项所选内容到其他聊天']){
      await action.evaluate((n,label)=>n.ariaLabel=label,label);
      await enter();
      await ui.until(s=>!s.field.busy && s.status.value.includes('未发送'));
      assert.deepEqual(await sent(),[]);
      assert.equal(await native(),'Unrelated draft');
    }
    await action.evaluate(n=>n.ariaLabel='发送 1 项所选内容');
    await enter();await page.waitForFunction(()=>window.sent.length>0);await wait('');
    assert.deepEqual(await sent(),[['gif','Reviewed caption']]);
    await load();await openMedia('gif',true);await fill('🤓🧐🧐🧐');
    const gifCheck=holdCheck('write');
    await page.locator('#mediaSend').click();await gifCheck.ready();
    await checkFocus(true);
    await session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
    await ui.until(s=>s.field.value==='ni' && s.field.busy);
    await page.keyboard.insertText('下一条');
    await ui.until(s=>s.field.value==='下一条' && s.field.busy);
    assert.equal(await native(),'');assert.equal(await page.evaluate(()=>captionText()),'🤓🧐🧐🧐');
    gifCheck.resume();
    await ui.until(s=>!s.field.busy && s.field.placeholder==='输入消息' && s.field.value==='下一条' && !s.status.visible);
    // The page can also restore the chat editor after the preview was removed.
    await checkFocus(true);
    await page.keyboard.press('End');await page.keyboard.insertText('消息');
    await wait('下一条消息');assert.equal(await native(),'');
    assert.deepEqual(await sent(),[['gif','🤓🧐🧐🧐']]);await noNativeChinese();
    assert(await page.evaluate(()=>['bt-strict-send-guard-ready','bt-strict-translator-ready'].every(
      name=>!document.dispatchEvent(new Event(name,{cancelable:true})))));
    console.log('PASS GIF focus contention yields to browser tasks and keeps the next draft isolated');
    // The page can restore focus to the chat behind a GIF preview while
    // the caption is still being checked. Neither input may absorb new text.
    for(const failed of [false,true]){
      await load();await fill('已有草稿');await page.evaluate(()=>pickImageEmoji());
      await openMedia('gif',true);await wait('');
      await fill('配文');await enter();await wait('Hello');
      const checking=holdCheck('write');
      await page.locator('#mediaSend').click();await checking.ready();
      await page.evaluate(()=>document.querySelector('#entry').focus());
      await page.keyboard.insertText('下一条');
      await ui.until(s=>s.field.busy && s.field.value==='下一条');
      await enter();
      assert.equal(await page.evaluate(()=>captionText()),'Hello');
      assert.equal(await native(),'😍');
      checking.resume(failed?'block':'ok');
      if(failed){
        await ui.until(s=>s.status.value.includes('未发送') && !s.field.busy && s.field.value==='Hello');
        assert.deepEqual(await sent(),[]);
        await page.locator('#mediaSend').click();
      }
      await ui.until(s=>!s.field.busy && s.field.placeholder==='输入消息' && s.field.value==='下一条' && s.swap.clickable);
      assert.deepEqual(await sent(),[['gif','Hello']]);
      await align();
      await ui.click('swap');await wait('已有草稿');await noNativeChinese();
      // The rail can move the button by 60px between swaps. Exercise that
      // reflow and sample the new location before issuing the second click.
      const width=await page.locator('#main').evaluate(n=>{
        const before=n.getBoundingClientRect().width;
        n.style.width=(before-60)+'px';
        return before;
      });
      await align();
      assert.equal((await page.locator('#main').boundingBox()).width,width-60);
      await ui.click('swap');await wait('下一条');await noNativeChinese();
      assert.equal(await native(),'😍');
    }
    await load();await fill('聊天草稿');await openMedia('image',true);
    await fill('Picture');const leaving=holdCheck('write');
    await enter();await leaving.ready();await page.keyboard.insertText('下一条');
    await change();leaving.resume();
    await page.locator('#preview').evaluate(n=>n.remove());
    await ui.until(s=>!s.field.busy && s.field.placeholder==='输入消息' && !s.field.value && !s.swap.visible);
    assert.deepEqual(await sent(),[]);await noNativeChinese();
    console.log('PASS caption focus recovery, typing during verification, failed retry and switching chats');
    await load('quick','zh-CN');await openMedia('gif');output='周末快乐';
    await fill('Happy weekend');await enter();await wait(output);
    await page.locator('#mediaSend').click();await wait('');
    assert.deepEqual(await sent(),[['gif',output]]);
    await load('quick','zh-CN');await openMedia('image');attempts=0;
    await fill('中文配文');await page.locator('#mediaSend').click();await wait('');
    assert.deepEqual(await sent(),[['image','中文配文']]);assert.equal(attempts,0);
    output='Hello';
    await load();await openMedia('image');await fill('旧的图片说明');await enter();await wait(output);
    await page.locator('#preview img').evaluate(n=>n.replaceWith(n.cloneNode()));
    await page.locator('#mediaSend').click();await wait('旧的图片说明');
    assert.deepEqual(await sent(),[]);
    // Reverting to the original is safe only before the user edits the
    // translation. Reject the changed attachment without losing those edits.
    await enter();await wait(output);
    await fill('Reviewed caption with changes');
    await page.locator('#preview img').evaluate(n=>n.replaceWith(n.cloneNode()));
    await page.locator('#mediaSend').click();
    const retainedCaption=await ui.until(s=>!s.field.busy && s.status.value.includes('附件已变化'));
    assert.equal(retainedCaption.field.value,'Reviewed caption with changes');
    assert.deepEqual(await sent(),[]);
    await enter();await page.waitForFunction(()=>sent.length===1);
    assert.deepEqual(await sent(),[['image','Reviewed caption with changes']]);
    await load();await fill('保留聊天草稿');await openMedia('gif');
    await fill('旧配文');
    let finishCaption;
    hold=new Promise(resolve=>{finishCaption=resolve;});
    await enter();await ui.until(s=>s.status.value.includes('正在翻译'));
    await page.locator('#preview img').evaluate(n=>n.replaceWith(n.cloneNode()));
    finishCaption();hold=null;
    await ui.until(s=>s.status.value.includes('变化'));
    assert.deepEqual(await sent(),[]);assert.equal(await page.locator('#caption').innerText(),'');
    await page.locator('#preview').evaluate(n=>n.remove());
    await wait('保留聊天草稿');
    console.log('PASS separate image/GIF caption, native send, no caption and replaced media');
    await load('strict');await fill('你好');await enter();await wait('Hello');
    let prompts=0;
    page.once('dialog',async d=>{prompts++;await d.dismiss();});
    await enter();assert.equal(prompts,1);assert.equal(await native(),'');
    page.once('dialog',async d=>{prompts++;await d.accept();});
    await enter();await expectSent('Hello');assert.equal(prompts,2);
    await load('strict','zh-CN');attempts=0;await fill('中文严格模式');
    page.once('dialog',async d=>{prompts++;await d.dismiss();});
    await enter();assert.equal(prompts,3);assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    page.once('dialog',async d=>{prompts++;await d.accept();});
    await enter();await expectSent('中文严格模式');assert.equal(prompts,4);assert.equal(attempts,0);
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
    await enter();await ui.until(s=>s.field.visible && s.status.value.includes('未发送'));
    assert.deepEqual(await sent(),[]);await wait('Hello');delete host.hooks.verifyDraft;
    await load();
    await page.evaluate(()=>draft('原稿'));
    await fill('新的原稿');assert.equal(await native(),'原稿');
    await enter();await wait('Hello');await enter();await expectSent('Hello');
    await load('direct');
    attempts=0;output='含中文的译文';
    await fill('不要发送');await enter();
    await ui.until(s=>s.status.value.includes('未写入'));
    assert.equal(await native(),'');assert.deepEqual(await sent(),[]);
    assert.deepEqual(await page.evaluate(()=>edits.filter(Boolean)),[]);assert.equal(attempts,2);
    output='Hello';
    await load();
    await page.evaluate(()=>{
      document.querySelector('#entry').addEventListener('paste',e=>{
        e.stopImmediatePropagation();e.preventDefault();draft('unexpected');
      },true);
    });
    await fill('写入测试');await enter();await wait('Hello');await enter();
    await ui.until(s=>s.field.visible && s.status.value.includes('未发送'));
    assert.equal(await native(),'unexpected');
    assert.deepEqual(await sent(),[]);await wait('Hello');
    console.log('PASS strict, direct, shortcut, late chat isolation, failed verification');
    assert.deepEqual(errors,[]);
  } catch(e){
    console.error(errors,log.slice(-9),await ui?.snapshot().catch(()=>null),await native(),await sent());
    throw e;
  } finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
