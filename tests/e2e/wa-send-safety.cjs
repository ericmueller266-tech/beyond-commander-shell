// 原生编辑确认仍走共享发送保护。新消息和接管失败另由 safe-composer.cjs 验证。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {attach,store,hooks} = require('./inject-host.cjs');
const origin = 'https://web.whatsapp.com';
const source = '一个帅气的男孩和一个有魅力的女孩';
const english = 'A handsome boy and a charming girl.';
const fixture = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"></div></div>
<div id="main"><header><span title="Alice">Alice</span></header>
<div data-id="false_123456789@c.us_ABC"></div>
<footer><div data-testid="reply-context">My son and his gf.</div>
<div contenteditable="true" role="textbox" id="box" style="min-height:32px"></div>
<button type="button" aria-label="Save edit" id="send" data-icon="checkmark">✓</button></footer></div></div>
<script>
window.sent=[];
const field=document.getElementById('box'), button=document.getElementById('send');
const record=()=>sent.push(window.model ?? field.textContent.trim());
button.onclick=record;
button.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')record()};
field.onbeforeinput=e=>{if(e.inputType==='insertParagraph')record()};
field.onkeyup=e=>{if(window.sendOnRelease&&e.key==='Enter')record()};
</script>`;

(async()=>{
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);
    const errors=[], failures=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().isNavigationRequest()
      ?r.fulfill({contentType:'text/html',body:fixture}):r.abort());
    const session=await page.context().newCDPSession(page);
    await attach(session,[]);
    const box=page.locator('#box'), send=page.locator('#send');
    async function start(lang,output,draft='edge',sendMode='direct'){
      store['gm:translate:chat-tr-all-v3:'+origin]={draft,lang,sendMode,livePreview:false,
        reverse:'off',bubble:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
      hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify([{translations:[{text:output,to:lang}]}])).toString('base64')});
      await page.goto(origin+'/');
      await page.locator('#bt-rail').waitFor({state:'attached'});
      await box.fill(source);
    }
    async function expectSent(label,expected=[]){
      const actual=await page.evaluate(()=>sent.splice(0));
      try {assert.deepEqual(actual,expected);console.log('PASS',label);}
      catch {console.error('FAIL',label,actual);failures.push({label,actual,expected});}
    }
    // Some rich editors reject DOM inserts and clear Ctrl+A selection on keyup.
    // Run the packaged fallback with real browser key events and two local drafts.
    for(const mode of ['switch','retry','cancel']){
      await start('en',english,'edge','quick');
      const {frameTree}=await session.send('Page.getFrameTree');
      const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
      const failedInsert=await session.send('Runtime.evaluate',{contextId:executionContextId,expression:`(()=>{
        const command=document.execCommand.bind(document);
        document.execCommand=(name,...args)=>name==='insertText'?false:command(name,...args);
      })()`});
      assert(!failedInsert.exceptionDetails);
      await box.evaluate((el,mode)=>{
        const other=document.createElement('input');
        other.type='search';other.id='other';other.value='another draft';
        document.body.append(other);
        window.selects=0;window.deletes=0;window.otherKeys=[];
        other.onkeydown=e=>otherKeys.push(e.key);
        document.addEventListener('keydown',e=>{
          if(e.key==='Backspace'||e.key==='Delete')deletes++;
          if(e.key==='End')other.focus();
        },true);
        el.addEventListener('keyup',e=>{
          if(e.key.toLowerCase()!=='a'||!e.ctrlKey)return;
          if(++selects===2&&mode==='retry')return;
          getSelection().collapse(el,el.childNodes.length);
          if(mode==='cancel')setTimeout(()=>other.focus(),10);
        });
      },mode);
      await box.press('Enter');
      const ok=mode==='retry';
      await page.locator('#ct-toast').filter({hasText:ok?'再按 Enter':'已阻止发送'}).waitFor();
      const state=await page.evaluate(()=>({selects,deletes,otherKeys,other:document.querySelector('#other').value}));
      assert.deepEqual(state,{selects:mode==='cancel'?1:2,deletes:0,otherKeys:[],other:'another draft'},mode);
      assert.equal(await box.innerText(),ok?english:source);
      await expectSent('trusted replacement '+mode);
      if(ok){
        await box.press('Enter');
        await page.waitForFunction(()=>sent.length);
        await expectSent('confirmed trusted replacement',[english]);
      }
    }
    await require('./edited-draft.cjs')(page,{url:origin+'/'});
    for(const [lang,text] of [
      ['tr','Öğleden sonra görüşürüz. Şu an İstanbul’da biraz yağmur yağıyor. Hazırlıklarımızı bitirdikten sonra çiçekleri alıp yürüyüşe çıkacağız.'],
      ['ar','مرحبا بك في المنزل'],['ru','Привет, как дела?'],['fr','À bientôt, bonne journée !']
    ]){
      await start(lang,text,'edge','quick');
      await box.fill(text);
      await send.click();
      await page.waitForFunction(()=>sent.length);
      await expectSent(lang+' typed reply',[text]);
      await start(lang,text,'edge','quick');
      await box.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
      await expectSent(lang+' translation waits for confirmation');
      await send.click();
      await page.waitForFunction(()=>sent.length);
      await expectSent(lang+' translated reply',[text]);
    }
    for(const kind of ['typed','translated','changed','quote','attachment']){
      await start('en',english,'edge','quick');
      await page.locator('[data-testid=reply-context]').evaluate(n=>n.remove());
      const body=kind==='translated'?english:'Back to Alice';
      if(kind==='translated'){
        await box.fill(source+'！');
        await box.press('Enter');
        await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
      }else await box.fill(body);
      const prompts=[];
      const answer=async d=>{prompts.push(d.message());await d.accept();};
      page.on('dialog',answer);
      const open=async (id,name,text,extra='')=>page.evaluate(({id,name,text,extra})=>{
        document.querySelector('#main [data-id]').dataset.id='false_'+id+'@c.us_ABC';
        const title=document.querySelector('header span');
        title.title=title.textContent=name;
        const old=document.querySelector('#box'),field=old.cloneNode(false);
        old.replaceWith(field);
        field.setAttribute('data-lexical-editor','true');
        field.innerHTML='<p><span data-lexical-text="true"></span></p>';
        field.querySelector('span').textContent=text;
        field.__lexicalEditor={getRootElement:()=>field,getEditorState:()=>({toJSON:()=>({root:{children:[{children:[{text}]}]}})})};
        document.querySelector('#send').onclick=()=>sent.push([title.title,field.textContent]);
        if(extra)field.insertAdjacentHTML('beforebegin',extra);
        field.focus();
        field.dispatchEvent(new InputEvent('input',{bubbles:true}));
      },{id,name,text,extra});
      await open('987654321','Bob',body);
      await box.press('Enter');
      await page.waitForFunction(()=>sent.length);
      await expectSent('fresh user send in current editor',[['Bob',body]]);
      assert.equal(prompts.length,0);
      await open('123456789','Alice',kind==='changed'?body+' changed':body,
        kind==='quote'?'<div data-testid="reply-context">Quote</div>':kind==='attachment'?'<div data-testid="attachment-preview">File</div>':'');
      await box.press('Enter');
      const ok=['typed','translated','changed','quote'].includes(kind);
      if(ok)await page.waitForFunction(()=>sent.length);
      assert.deepEqual(prompts,[],kind+' should not prompt');
      await expectSent('restored '+kind,ok?[['Alice',kind==='changed'?body+' changed':body]]:[]);
      page.off('dialog',answer);
    }
    await start('en',english,'edge','quick');
    await box.fill('Checking in');
    await page.evaluate(()=>window.dispatchEvent(new PopStateEvent('popstate')));
    await send.click();
    await page.waitForFunction(()=>sent.length);
    await expectSent('stale revision verified without confirmation',['Checking in']);
    await start('en',english,'edge','quick');
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
    await send.evaluate(b=>{
      const {left,top,width,height}=b.getBoundingClientRect();
      const layer=document.createElement('aside');
      layer.id='picker';
      layer.style.cssText='position:fixed;z-index:2147483647;left:'+left+'px;top:'+top+'px;width:'+width+'px;height:'+height+'px';
      document.body.append(layer);
    });
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'被遮挡'}).waitFor();
    await expectSent('picker blocks verified button');
    await page.locator('#picker').evaluate(n=>n.remove());
    await send.click();
    await page.waitForFunction(()=>sent.length);
    await expectSent('uncovered button reverified',[english]);
    await start('en','Price $1500');
    await box.fill('报价 $150');
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'$1500'}).waitFor();
    await page.waitForTimeout(550);
    await expectSent('direct mode stops for changed amount');
    const reviews=[];
    for(const accept of [false,true]){
      page.once('dialog',async d=>{reviews.push(d.message());if(accept)await d.accept();else await d.dismiss();});
      await send.click();
      if(accept)await page.waitForFunction(()=>sent.length);
      await expectSent('amount review '+accept,accept?['Price $1500']:[]);
    }
    assert.equal(reviews.length,2);
    assert.match(reviews[0],/\$150\n.*\$1500/);
    await start('en',english,'off');
    await send.press('Space');
    await send.press('Enter');
    await expectSent('keyboard activation of the send button');
    await box.evaluate(n=>n.dispatchEvent(new InputEvent('beforeinput',{
      bubbles:true,cancelable:true,inputType:'insertParagraph'
    })));
    await expectSent('paragraph input without keydown');
    for (const quote of [false,true]){
      await page.evaluate(show=>{
        const footer=document.querySelector('footer');
        footer.querySelector('[data-testid="reply-context"]')?.remove();
        if(show)footer.insertAdjacentHTML('afterbegin','<div data-testid="reply-context">My son and his gf.</div>');
      },quote);
      for (const label of ['Send','Send reply','Send reply with icon']){
        await send.evaluate((n,label)=>{
          n.ariaLabel=n.textContent=label.replace(' with icon','');
          if(label.endsWith('with icon'))n.innerHTML='<span data-icon="wds-ic-send-filled">➤</span>';
        },label);
        await send.click();
        await expectSent('quote='+quote+', '+label);
      }
    }
    await send.evaluate(n=>{n.ariaLabel=n.textContent='Send';});
    await box.evaluate(n=>{n.innerHTML='Hello<span hidden>中文</span>';});
    await send.click();
    await expectSent('invisible original left in the composer');

    await start('en',english);
    await box.evaluate(n=>{
      window.model=n.textContent;
      n.__lexicalEditor={getEditorState:()=>({toJSON:()=>({
        root:{children:[{children:[{type:'text',text:window.model}]}]}
      })})};
    });
    await box.press('Enter');
    await page.waitForFunction(s=>document.querySelector('#box').innerText===s,english);
    await page.waitForTimeout(850);
    await expectSent('visible translation with stale Chinese editor state');
    await page.evaluate(s=>{window.model=s;},english);
    await send.click();
    await expectSent('stale verification cannot be revived');
    await box.press('Control+End');await box.press('Backspace');await box.press('.');
    await box.press('Enter');
    await page.waitForFunction(()=>sent.length===1);
    await expectSent('fresh edit after editor state catches up',[english]);
    await box.evaluate(n=>{n.__lexicalEditor.getEditorState=()=>{throw Error('not ready')};});
    await send.click();
    await expectSent('unreadable model does not revive a consumed ticket');

    await start('en',english);
    await box.press('Enter');
    await page.waitForFunction(()=>sent.length);
    await expectSent('direct English reply',[english]);
    await send.click();
    await expectSent('second click cannot reuse translation');

    for(const mode of ['strict','shortcut']){
      await start('en',english,'edge',mode);
      await box.fill('Plain text');
      await box.press('Enter');
      if(mode==='strict'){
        await expectSent('strict preserves confirmation');
        await send.click();
      }
      await page.waitForFunction(()=>sent.length);
      await expectSent(mode==='strict'?'strict verified click':'shortcut verified Enter',['Plain text']);
      if(mode==='shortcut'){
        await send.click();
        await expectSent('shortcut cannot reuse the Enter approval');
      }
    }
    for(const [text,expected,click] of [["What's it on?","What's it on?",true],['？！。，','?!.,',false],['42','42',false]]){
      await start('en',english);
      hooks.fetch=async()=>{throw Error('no translation for plain text')};
      await box.fill(text);
      if(click)await send.click();else await page.keyboard.down('Enter');
      await page.waitForFunction(()=>sent.length);
      if(!click)await page.keyboard.up('Enter');
      await expectSent('verified plain draft '+text,[expected]);
    }
    await start('en',english);
    let resumeWrite;
    hooks.verifyDraft=d=>d.stage==='write'?new Promise(resolve=>{resumeWrite=resolve;}):'ok';
    await box.press('Enter');
    await page.waitForFunction(s=>document.querySelector('#box').innerText===s,english);
    for(let i=0;!resumeWrite&&i<100;i++)await page.waitForTimeout(10);
    assert.ok(resumeWrite);
    await box.press('Control+End');
    await box.press('Backspace');
    resumeWrite('ok');delete hooks.verifyDraft;
    await page.waitForTimeout(700);
    await expectSent('trusted edit during verification stops direct send');
    assert.equal(await box.innerText(),english.slice(0,-1));
    assert.equal(await page.getByText('替换失败：可复制译文').isVisible(),false);
    await box.press('Enter');
    await page.waitForFunction(()=>sent.length);
    await expectSent('trusted edit can be sent after fresh verification',[english.slice(0,-1)]);
    await start('en',english);
    await page.locator('#main footer').evaluate(n=>n.insertAdjacentHTML('beforeend','<button aria-label="Send GIF">GIF</button>'));
    await box.fill('Raw English');
    await box.press('Enter');
    await page.waitForFunction(()=>sent.length);
    await expectSent('Latin-only Enter keeps the original',['Raw English']);

    await start('en',english,'edge','quick');
    await box.press('Enter');
    await page.waitForFunction(s=>document.querySelector('#box').innerText===s,english);
    await page.waitForTimeout(720);
    await box.press('Enter');
    await box.press('Enter');
    await page.waitForTimeout(500);
    await expectSent('double Enter after verified translation sends once',[english]);
    assert.equal(await box.innerText(),english);

    await start('en',english);
    await page.evaluate(()=>{
      document.body.insertAdjacentHTML('beforeend','<div role="dialog"><input type="text" aria-label="Add caption" id="caption"><button id="photo" aria-label="Send photo">Send photo</button></div>');
      document.querySelector('#photo').onclick=()=>{
        const caption=document.querySelector('#caption');
        sent.push(caption.value);caption.value='';
      };
    });
    const caption=page.locator('#caption');
    await caption.fill('图片说明');
    await page.locator('#bt-safe-paused').waitFor();
    await caption.press('Enter');
    await page.locator('#photo').click();
    await expectSent('unidentified caption cannot send');
    await caption.evaluate(n=>n.insertAdjacentHTML('beforebegin','<canvas width="160" height="90"></canvas>'));
    const safe=page.locator('#bt-safe-composer');
    await safe.waitFor({state:'visible'});
    await safe.click();await page.keyboard.insertText('图片说明');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>sent.length);
    await expectSent('verified caption without a contact label',[english]);
    await caption.evaluate(n=>{n.closest('[role=dialog]').dataset.chatId='123456789@c.us';});
    await page.waitForFunction(()=>document.querySelector('#caption').value==='');
    await safe.click();await page.keyboard.insertText('图片说明');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>sent.length).catch(async err=>{
      console.error(await caption.inputValue(),await page.locator('#ct-toast,#bt-main-guard-alert,#bt-site-changed').allTextContents(),errors);
      throw err;
    });
    await expectSent('attachment has its own verified caption',[english]);
    assert.equal(await box.innerText(),source);
    // Reuse the focused caption control. A delayed identity update just
    // before insertion must discard the stale draft, not the new keystrokes.
    await safe.click();await page.keyboard.insertText('Old draft');
    await caption.evaluate(n=>{
      window.addEventListener('beforeinput',()=>{delete n.closest('[role=dialog]').dataset.chatId;},
        {capture:true,once:true});
    });
    await page.keyboard.insertText('New caption');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>sent.length);
    await expectSent('caption rebind before input keeps only fresh text',['New caption']);
    assert.equal(await box.innerText(),source);

    // A preview may keep the video and its source node across selections.
    await start('en',english,'edge','quick');
    await page.evaluate(()=>{
      document.querySelector('#main').insertAdjacentHTML('beforeend',
        '<section data-testid="media-preview" data-attachment-id="first">'+
        '<video preload="none"><source src="/one.mp4"></video>'+
        '<button id="thumb" data-attachment-id="thumbnail" aria-selected="true"><img srcset="/1.jpg 1x"></button>'+
        '<textarea id="caption" aria-label="Add caption" style="width:320px"></textarea>'+
        '<button id="photo" aria-label="Send photo">Send photo</button></section>');
      document.querySelector('#photo').onclick=()=>sent.push(document.querySelector('#caption').value);
      document.querySelector('#caption').focus();
    });
    const panel=await require('../fixtures/safe-panel.cjs')(page,session);
    await panel.until(s=>s.field.visible && s.field.placeholder==='添加配文');
    await panel.fill('field','视频配文');
    for(const field of ['source','attachment','selection','srcset']){
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value===english);
      await page.evaluate(field=>{
        if(field==='source')document.querySelector('video source').setAttribute('src','/two.mp4');
        else if(field==='attachment')document.querySelector('[data-attachment-id]').dataset.attachmentId='second';
        else if(field==='selection')document.querySelector('#thumb').ariaSelected='false';
        else document.querySelector('#thumb img').srcset='/2.jpg 1x';
      },field);
      await page.locator('#photo').click();
      await panel.until(s=>s.field.value==='视频配文' && !s.field.busy);
      await expectSent('caption recheck after changing '+field);
      await panel.click('field');
    }
    await page.keyboard.press('Enter');
    await panel.until(s=>s.field.value===english);
    await page.locator('#photo').click();
    await page.waitForFunction(()=>sent.length);
    await expectSent('confirmed caption on unchanged video',[english]);

    await start('en',english);
    await send.evaluate(b=>{b.ariaLabel=b.textContent='New action';delete b.dataset.icon;});
    await send.click();
    await box.press('Enter');
    await safe.click();await page.keyboard.insertText('Hello');await page.keyboard.press('Enter');
    await page.locator('#bt-site-changed').waitFor();
    await expectSent('unknown send control');
    await page.evaluate(()=>{
      document.querySelector('footer').insertAdjacentHTML('beforeend','<div tabindex="0" data-testid="new-send-reply" id="new-send">➤</div>');
      const button=document.querySelector('#new-send');
      for(const type of ['pointerdown','click','keyup'])button.addEventListener(type,()=>sent.push('unknown'));
    });
    await page.locator('#new-send').click();
    await page.locator('#new-send').press('Enter');
    await expectSent('redesigned send icon without a button role');
    await page.evaluate(()=>{
      document.querySelector('#box').replaceWith(document.createElement('div'));
      const b=document.querySelector('#send');
      b.ariaLabel=b.textContent='Send';
    });
    await send.click();
    await expectSent('send after composer disappears');

    for(const scenario of ['held','repeat','double','ime']){
      await start('en',english);
      await page.evaluate(()=>{window.sendOnRelease=true;});
      if(scenario==='ime'){
        await box.evaluate(n=>{
          n.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
          n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true}));
          n.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
          for(const inputType of ['insertParagraph','insertLineBreak'])
            n.dispatchEvent(new InputEvent('beforeinput',{inputType,bubbles:true,cancelable:true}));
        });
        await box.press('Enter');
      }else{
        await page.keyboard.down('Enter');
        if(scenario==='repeat')await page.keyboard.down('Enter');
        if(scenario==='held')await page.waitForTimeout(680);
        await page.keyboard.up('Enter');
        if(scenario==='double')await page.keyboard.press('Enter');
      }
      // Translation and host verification may finish after the key events on a busy runner.
      if(scenario!=='ime')await page.waitForFunction(()=>sent.length>0);
      // Observe late duplicates and IME leaks even after the first dispatch.
      await page.waitForTimeout(950);
      await expectSent('no key release leak '+scenario,scenario==='ime'?[]:[english]);
      assert.ok((await box.innerText()).trim(),scenario+' retains the draft');
      if(scenario==='ime')assert.equal(await box.innerText(),english,'IME suffix Enter translates without auto-send');
    }

    // The legacy in-footer editor keeps its Save button during translation.
    // Releasing a press started on the old body must not confirm the result.
    {
      await start('en',english,'edge','quick');
      const fetch=hooks.fetch;
      let resume;
      const paused=new Promise(resolve=>{resume=resolve;});
      hooks.fetch=async d=>{await paused;return fetch(d);};
      await box.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'正在翻译'}).waitFor();
      await send.hover();
      await page.mouse.down();
      resume();
      await page.locator('#ct-toast').filter({hasText:'已替换'}).waitFor();
      await page.mouse.up();
      await page.waitForTimeout(950);
      assert.deepEqual(await page.evaluate(()=>sent),[],'held native edit confirmed unseen translation');
      assert.equal(await box.innerText(),english);
      await send.click();
      await page.waitForFunction(()=>sent.length>0);
      await expectSent('fresh click confirms translated native edit',[english]);
    }

    for (const [scenario,recheck] of [
      ...['disconnect','quote','quote restored','quote emoji','space','stale model','different recipient'].map(name=>[name,false]),
      ...['quote restored','quote emoji','space','stale model','different recipient'].map(name=>[name,true])
    ]){
      await start('en',english);
      if(scenario==='quote emoji')await page.locator('[data-testid=reply-context]').evaluate(n=>{
        n.innerHTML='<img class="emoji" alt="👍🏻">';
      });
      if(recheck){
        await box.fill('Checking in');
        await page.evaluate(()=>window.dispatchEvent(new PopStateEvent('popstate')));
      }
      let calls=0;
      hooks.verifyDraft=async()=>{
        if(++calls===(recheck?1:2)){
          if(scenario==='disconnect')throw Error('disconnected');
          await page.evaluate(scenario=>{
            const n=document.querySelector('#box');
            if(scenario==='quote')document.querySelector('[data-testid=reply-context]').dataset.replyTo='changed';
            if(scenario==='quote emoji')document.querySelector('[data-testid=reply-context] img').alt='👎🏽';
            if(scenario==='quote restored'){
              const reply=document.querySelector('[data-testid=reply-context]');
              reply.dataset.replyTo='another';
              delete reply.dataset.replyTo;
            }
            if(scenario==='space')n.textContent+='\u200b';
            if(scenario==='different recipient')document.querySelector('[data-id]').dataset.id='false_987654321@c.us_NEW';
            if(scenario==='stale model'){
              window.model='中文';
              n.__lexicalEditor={getEditorState:()=>({toJSON:()=>({root:{children:[{text:model}]}})})};
            }
          },scenario);
        }
        return 'ok';
      };
      await box.press('Enter');
      if(scenario==='different recipient')await page.locator('#ct-toast').filter({hasText:'不一致'}).waitFor();
      await page.waitForTimeout(1350);
      assert.equal(calls,recheck?1:2,scenario);
      await expectSent('change during final host verification '+scenario+(recheck?' on retry':''));
      if(scenario==='disconnect')assert.match(await page.locator('#ct-toast').innerText(),/指挥舱/);
      delete hooks.verifyDraft;
      if(scenario==='different recipient'){
        const retained=recheck?'Checking in':english;
        assert.equal(await box.innerText(),retained);
        await page.locator('#main [data-id]').evaluate(n=>n.dataset.id='false_123456789@c.us_ABC');
        // A cancelled translation of a quoted reply requires a new trusted edit.
        if(!recheck){
          await box.press('End');
          await box.pressSequentially(' OK');
        }
        await box.press('Enter');
        await page.waitForFunction(()=>sent.length);
        await expectSent('fresh confirmation in the original chat',[retained+(recheck?'':' OK')]);
      }
    }
    hooks.checkDraft=async()=>{throw Error('unavailable');};
    await start('en',english);
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'指挥舱'}).waitFor();
    assert.equal(await box.innerText(),source);
    await expectSent('host unavailable before write');
    delete hooks.checkDraft;

    await start('en','Hello 中文');
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'译文仍含中文'}).waitFor();
    await expectSent('partial translation');
    assert.equal(await box.innerText(),source);

    await start('en',english);
    await box.press('Enter');
    await page.waitForFunction(s=>document.querySelector('#box').innerText===s,english);
    await page.locator('[data-testid=reply-context]').evaluate(n=>{n.textContent='A different quote';});
    await page.waitForTimeout(850);
    await expectSent('reply changed during translation');

    await start('yue',source);
    await page.keyboard.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'译文仍含中文'}).waitFor();
    await send.click();
    await expectSent('unchanged Chinese source cannot be approved as Cantonese');
    for(const [lang,output] of [['yue','聽日見啦'],['ja',source+'です'],['zh-CN',source]]){
      await start(lang,output);
      await page.evaluate(()=>{window.sendOnRelease=true;});
      if(lang==='zh-CN'){
        await page.evaluate(()=>document.querySelector('[data-testid=reply-context]').remove());
        page.once('dialog',d=>d.accept());
      }
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>/核对|再按 Enter 发送/.test(document.querySelector('#ct-toast')?.textContent)||sent.length)
        .catch(async e=>{console.error(lang,await page.locator('#ct-toast').textContent(),errors);throw e;});
      await page.waitForTimeout(180);
      await box.dispatchEvent('keyup',{key:'Enter'});
      await expectSent(lang+' direct mode and delayed keyup');
      await send.dispatchEvent('click');
      await expectSent(lang+' programmatic click without review');
      await send.click();
      await page.waitForTimeout(300);
      await expectSent(lang+' explicit review',[output]);
    }
    await start('zh-CN',source);
    await page.locator('[data-testid=reply-context]').evaluate(n=>n.remove());
    await page.locator('#main [data-id]').evaluate(n=>n.removeAttribute('data-id'));
    await page.locator('#bt-rail .bt-rail-brand svg').waitFor({state:'attached'});
    await box.press('Enter');
    await page.locator('#ct-toast').filter({hasText:'会话尚未确认'}).waitFor();
    await send.click();
    await expectSent('native edit cannot apply a stale Chinese target during a same-name switch');
    assert.equal(await box.innerText(),source);
    store['bt:hanMode:v1']={'web.whatsapp.com':true};
    await start('en',english,'off');
    await page.locator('[data-testid=reply-context]').evaluate(n=>n.remove());
    const dialogs=[];
    const answer=async d=>{dialogs.push(d.message());await d.accept();};
    page.on('dialog',answer);
    await box.press('Enter');
    await expectSent('old preference does not allow Enter to save a Chinese edit');
    await send.click();
    await expectSent('old preference does not allow click to save a Chinese edit');
    await send.click();
    await page.waitForTimeout(300);
    await expectSent('repeated clicks cannot override the target language');
    await send.dispatchEvent('click');
    await expectSent('synthetic click cannot override the target language');
    page.off('dialog',answer);
    assert.deepEqual(dialogs,[]);
    assert.equal(await box.innerText(),source);
    for(const mode of [{earlyOnly:true},{main:false},{isolated:false},{}]){
      const offline=await browser.newPage();
      offline.setDefaultTimeout(4500);
      const form='<form id="edit"><h2>Edit contact</h2><input aria-label="First name"><button type="submit">Save</button></form>'+
        '<form id="link"><input type="tel"><input autocomplete="one-time-code"><button type="submit">Send verification code</button></form>'+
        '<form id="profile"><textarea aria-label="Group name"></textarea><button type="submit">Save</button></form>'+
        '<div role="search"><input type="search"></div>';
      await offline.route('**/*',r=>r.fulfill({contentType:'text/html',body:fixture+form}));
      const session=await offline.context().newCDPSession(offline);
      await attach(session,[],mode);
      await offline.goto(origin+'/');
      if(!Object.keys(mode).length)await offline.locator('#bt-rail').waitFor({state:'attached'});
      await offline.evaluate(()=>{
        const frame=document.createElement('iframe');document.body.append(frame);
        frame.src='/utility';
        document.querySelector('footer').insertAdjacentHTML('beforeend','<button id="open-gif" aria-label="GIF">GIF</button>');
        document.getElementById('open-gif').onclick=()=>window.opened=true;
      });
      await offline.locator('#open-gif').click();
      assert.ok(await offline.evaluate(()=>window.opened));
      const nested=offline.frameLocator('iframe').locator('#edit input');
      await nested.fill('李明');assert.equal(await nested.inputValue(),'李明');
      if(Object.keys(mode).length){
        const field=offline.locator('#box');
        await field.focus();
        await offline.keyboard.type('Hi');
        await offline.keyboard.insertText('原稿');
        assert.equal(await field.textContent(),'',JSON.stringify(mode));
        assert.deepEqual(await field.evaluate(el=>{
          const data=new DataTransfer();data.setData('text/plain','测试');
          return [
            new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}),
            new DragEvent('drop',{dataTransfer:data,cancelable:true,bubbles:true}),
            new CompositionEvent('compositionstart',{cancelable:true,bubbles:true})
          ].map(e=>el.dispatchEvent(e));
        }),[false,false,false]);
        if(mode.earlyOnly){
          await field.focus();
          await session.send('Input.imeSetComposition',{text:'中文',selectionStart:2,selectionEnd:2});
          assert.equal(await field.textContent(),'');
        }
      }
      await offline.evaluate(text=>{
        document.querySelector('#box').textContent=text;
        window.submits=[];window.enters=[];
        document.addEventListener('submit',e=>{e.preventDefault();submits.push(e.target.id);});
        document.addEventListener('keydown',e=>{if(e.key==='Enter')enters.push(e.target.tagName);});
      },source);
      for(const selector of ['#edit input','#profile textarea','#link input[type=tel]','#link input[autocomplete]','input[type=search]']){
        const field=offline.locator(selector);
        await field.fill(selector.includes('link')?'123456':'李明');
        await field.press('Enter');
      }
      for(const id of ['edit','link','profile'])await offline.locator('#'+id+' button').click();
      assert.deepEqual(await offline.evaluate(()=>submits.slice(-3)),['edit','link','profile']);
      assert.equal(await offline.evaluate(()=>enters.length),5);
      await offline.locator('#box').press('Enter');
      await offline.locator('#send').click();
      assert.deepEqual(await offline.evaluate(()=>[sent,enters.length]),[[],5]);
      if(Object.keys(mode).length)assert.match(await offline.locator('#bt-main-guard-alert,#bt-input-lock-status').first().innerText(),/保护/);
      await offline.evaluate(()=>{
        document.body.insertAdjacentHTML('beforeend','<div role="dialog" aria-modal="true" id="settings-popup"><form id="preferences"><footer><button type="submit"><span>确认</span></button></footer></form></div>');
      });
      await offline.locator('#preferences button span').click();
      await offline.locator('#preferences button').press('Enter');
      assert.deepEqual(await offline.evaluate(()=>submits.slice(-2)),['preferences','preferences']);
      assert.deepEqual(await offline.evaluate(()=>sent),[]);
      await offline.evaluate(()=>document.querySelector('#settings-popup').remove());
      if(mode.earlyOnly){
        await attach(session,[]);
        await offline.locator('#bt-rail').waitFor({state:'attached'});
        await offline.locator('#bt-input-lock-status').waitFor({state:'detached'});
        assert.equal(await offline.locator('#box').textContent(),source);
        await offline.locator('#box').focus();
        await offline.keyboard.press('End');
        await offline.keyboard.insertText(' again');
        assert.equal(await offline.locator('#box').textContent(),source+' again');
        assert.deepEqual(await offline.evaluate(()=>sent),[]);
      }
      console.log('PASS contact, profile, login and search remain independent',mode);
      await offline.close();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(failures,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
