const {attach,store,hooks}=require('./inject-host.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const origin='https://web.telegram.org';
// Exercise the browser's selection and editor transaction timing with a real ProseMirror view.
const editor=require('esbuild').buildSync({
  bundle:true,write:false,nodePaths:require.resolve.paths('prosemirror-state'),
  stdin:{resolveDir:process.cwd(),contents:`
    import {EditorView} from 'prosemirror-view';
    import {EditorState,AllSelection} from 'prosemirror-state';
    import {schema} from 'prosemirror-schema-basic';
    const a=location.pathname==='/a/';
    const view=new EditorView(document.querySelector('.mount'),{
      state:EditorState.create({schema}),attributes:{role:'textbox',...(a?
        {'data-testid':'message-input',id:'editable-message-text'}:
        {'data-chat-input-editor':'tiptap',class:'input-message-input tiptap scrollable'})}
    });
    // 浏览器原生全选可能在跨段落时被 ProseMirror 的选区同步覆盖。
    window.viewForTest=view;
    window.selectDraft=()=>{view.focus();view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));};
    window.clearDraft=()=>view.dispatch(view.state.tr.delete(0,view.state.doc.content.size));
    window.sent=[];
    const send=e=>sent.push(e&&e.type==='keydown'?e.type+':'+e.keyCode:
      view.state.doc.textBetween(0,view.state.doc.content.size,'\\n'));
    view.dom.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!view.composing){e.preventDefault();send(e)}},true);
    document.querySelector('button').onclick=send;
  `}
}).outputFiles[0].text;
const settings={bubble:'edge',draft:'edge',reverse:'off',sendMode:'quick',lang:'en',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true,livePreview:false};
hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
hooks.sharedReplies=async()=>({revision:1,terms:[],phrases:[
  {id:'demo',title:'Greeting',body:'hello',group:'test',pinned:true},
  {id:'han',title:'Chinese',body:'中文短语',group:'test'}
]});
const fixtures={
  k:'<div class="chat tabs-tab active"><div class="topbar"><span class="user-title">Sample</span></div><div class="bubble is-in" data-mid="1" data-peer-id="123"><div class="bubble-content"><div class="message spoilers-container">Sample message<span class="time">10:00</span></div></div></div><div class="chat-input chat-input-main rich-message-input"><div class="chat-input-main-container"><div class="mount"></div><div class="btn-send-container"><button class="btn-icon btn-circle btn-send animated-button-icon send">Send</button></div></div></div></div>',
  a:'<div id="MiddleColumn"><div data-testid="chat-header-info"><span class="title">Sample</span></div><div class="Message" data-testid="message" data-message-id="1"><div class="text-content">Sample message<span class="MessageMeta">10:00</span></div></div><div class="Composer"><div class="message-input-wrapper mount"></div><button class="Button main-button send" data-testid="composer-main-button">Send</button></div></div>'
};
(async()=>{
  const browser=await chromium.launch();
  try{
    for(const version of ['k','a']){
      // Both routes share an origin. Start each fixture with the dock closed.
      store['gm:translate:chat-tr-all-v3:'+origin]={...settings};
      const page=await browser.newPage();
      page.setDefaultTimeout(5500);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
        '<style>.ProseMirror{white-space:pre-wrap;width:110px}</style><input type="search"><input type="tel"><input autocomplete="one-time-code"><input name="rename">'+fixtures[version]}):r.abort());
      const session=await page.context().newCDPSession(page);
      await attach(session,[]);
      await page.goto(origin+'/'+version+'/#123');
      await page.addScriptTag({content:editor});
      const field=page.locator('.ProseMirror');
      await page.locator('.ct-row').first().waitFor({state:'attached'});
      // Use full-width editors for the overlay. The separate compact-editor
      // assertions below exercise Telegram's native keyboard path.
      const reloadEditor=async()=>{
        await page.reload();
        await page.addScriptTag({content:editor});
        await page.locator('.ct-row').first().waitFor({state:'attached'});
      };
      const widePanel=async()=>{
        await page.addStyleTag({content:'.mount .ProseMirror{width:480px;min-height:32px}'});
        const ui=await require('../fixtures/safe-panel.cjs')(page,session);
        await ui.until(s=>s.field.clickable && s.shield.visible);
        return ui;
      };
      if(process.argv.includes('--platform-soak')){
        await require('../fixtures/platform-soak.cjs')(page,session,await widePanel(),'Telegram-'+version,
          ()=>({count:sent.length,last:sent.at(-1),draft:viewForTest.state.doc.textContent}),()=>clearDraft());
        assert.deepEqual(errors,[]);
        await page.close();
        continue;
      }
      for(const method of ['enter','click']){
        await require('../fixtures/reply-clock.cjs')(page,await widePanel(),'Telegram '+version,method,'Hello');
        await reloadEditor();
      }
      {
        const ui=await widePanel();
        const restore=()=>page.evaluate(()=>{
          const v=viewForTest;
          v.dispatch(v.state.tr.insertText('Restored text',1,v.state.doc.content.size-1));
        });
        const original=hooks.fetch;
        try{
          for(const [i,text] of ['中文残留','',new Error('network failed'),new Error('timeout')].entries()){
            let attempts=0;
            hooks.fetch=async d=>{
              attempts++;
              if(text instanceof Error)throw text;
              const response=await original(d);
              response.body=Buffer.from(JSON.stringify([{translations:[{text,to:'en'}]}])).toString('base64');
              return response;
            };
            const draft='原稿'+i;
            await ui.fill('field',draft);
            await page.keyboard.press('Enter');
            if(!text){
              const consent=page.locator('#ct-consent');
              await consent.getByRole('button',{name:'不用',exact:true}).click();
              await consent.waitFor({state:'hidden'});
            }
            await ui.until(s=>attempts>0 && !s.field.busy && s.field.clickable && s.status.visible && !s.status.value.includes('正在翻译'));
            assert.equal((await ui.snapshot()).field.value,draft);
            assert.deepEqual(await page.evaluate(()=>[sent,viewForTest.state.doc.textContent]),[[],'']);
          }
        }finally{hooks.fetch=original;}
        await restore();
        await ui.fill('field','Approved draft');
        let changed=false;
        hooks.verifyDraft=async d=>{
          if(d.stage==='send' && !changed){changed=true;await restore();}
          return 'ok';
        };
        try{
          await page.keyboard.press('Enter');
          await ui.until(s=>changed && !s.field.busy && s.status.visible);
          assert.deepEqual(await page.evaluate(()=>sent),[]);
          assert.equal((await ui.snapshot()).field.value,'Approved draft');
        }finally{delete hooks.verifyDraft;}
        await ui.fill('field','New approved message');
        await page.keyboard.press('Enter');
        await ui.until(s=>!s.field.busy && s.field.value==='');
        assert.deepEqual(await page.evaluate(()=>sent),['New approved message']);
        console.log('PASS Telegram failed translation, restored ProseMirror draft and clean retry',version);
        await reloadEditor();
      }
      await require('./google-mini.cjs')(page,hooks);
      for(const input of ['[type=search]','[type=tel]','[autocomplete=one-time-code]','[name=rename]']){
        const box=page.locator('body > input'+input);
        await box.fill('123');
        assert.equal(await box.evaluate(n=>n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))),true);
      }
      const sent=()=>page.evaluate(()=>sent);
      // Keep the native-path coverage below and exercise full-width ProseMirror separately.
      // A compact native row can be shorter than the safe field's single line.
      await field.evaluate((n,lineHeight)=>{n.style.width='480px';n.style.lineHeight=lineHeight;},version==='k'?'18px':'32px');
      const panel=await require('../fixtures/safe-panel.cjs')(page,session);
      await panel.until(s=>s.field.height===21 && s.field.scrollHeight===21);
      await panel.fill('field','one\ntwo\nthree');
      await panel.until(s=>s.field.height>=60 && s.send.clickable && s.shield.visible);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await panel.until(s=>!s.field.value && s.field.height===21 && s.field.scrollHeight===21);
      assert.equal((await field.boundingBox()).height,version==='k'?21:32);
      await panel.fill('field','你好');
      await panel.checkActionMenu();
      assert.deepEqual(await sent(),[]);
      await page.evaluate(version=>{
        const picker=document.createElement('div');
        picker.className=version==='a'?'SymbolMenu':'emoji-dropdown';
        picker.innerHTML='<button id="pickEmoji">😁</button>';
        let picks=0;
        picker.onclick=()=>{
          if(++picks===2)picker.remove();
          const view=window.viewForTest;
          view.dispatch(view.state.tr.insertText('😁'));
        };
        document.body.append(picker);
      },version);
      await page.locator('#pickEmoji').click();
      await panel.until(s=>s.field.value==='你好😁' && s.field.focused);
      await page.locator('#pickEmoji').click();
      await panel.until(s=>s.field.value==='你好😁😁' && s.field.focused);
      assert.equal(await page.locator('#pickEmoji').count(),0);
      assert.deepEqual(await sent(),[]);
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value==='Hello');
      assert.equal((await field.innerText()).trim(),'');
      await panel.fill('field','Hello 😊');
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value==='' && !s.field.busy);
      assert.deepEqual(await sent(),['Hello 😊']);
      // Attachment dialogs and in-place edits use different fields and buttons on Web K and A.
      await panel.fill('field','Pending chat');
      await page.evaluate(()=>{location.hash='#456';});
      await panel.until(s=>s.field.value==='');
      await panel.fill('field','其他会话');
      await page.evaluate(()=>{location.hash='#123';});
      await panel.until(s=>s.field.value==='Pending chat');
      assert.deepEqual(await sent(),['Hello 😊']);
      const openPhoto=()=>page.evaluate(()=>{
        const a=location.pathname==='/a/';
        const dialog=document.createElement('div');
        dialog.className=a?'Modal open':'popup popup-send-photo popup-new-media active';
        dialog.style.cssText='position:fixed;inset:40px 120px;background:white;padding:14px';
        dialog.role='dialog';
        dialog.innerHTML='<canvas width="110" height="80"></canvas>'+(a?
          '<div id="caption-input-text"><div class="input-scroller-content"><div data-testid="caption-input" contenteditable="true" role="textbox"> </div></div></div><div><button data-testid="attachment-send"><i>Send</i></button></div>':
          '<div class="simple-message-input-container"><div class="input-message-container simple-message-input-inputs"><div class="input-message-input simple-message-input-input" contenteditable="true"></div></div><button class="simple-message-input-confirm" aria-label="Send"><span>Send</span></button></div>');
        const body=dialog.querySelector('[contenteditable]');
        body.style.cssText='width:480px;min-height:40px;white-space:pre-wrap';
        document.body.append(dialog);
        window.captions=[];
        window.captionWrites=[];
        body.addEventListener('input',()=>captionWrites.push(body.innerText));
        dialog.querySelector('button').onclick=()=>{captions.push(body.innerText);dialog.remove()};
      });
      await openPhoto();
      await panel.until(s=>s.field.visible&&s.field.placeholder==='添加配文');
      await page.locator('[role=dialog] button:is([data-testid="attachment-send"],.simple-message-input-confirm)').click();
      await panel.until(s=>s.field.value==='Pending chat');
      assert.deepEqual(await page.evaluate(()=>captions.map(t=>t.trim())),['']);
      await openPhoto();
      await panel.until(s=>s.field.visible&&s.field.placeholder==='添加配文');
      await panel.fill('field','测试配文');
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value==='Hello');
      assert.equal(await page.locator('[role=dialog] #bt-safe-composer').count(),1);
      await page.locator('[role=dialog] canvas').evaluate(n=>n.replaceWith(n.cloneNode()));
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value==='测试配文');
      assert.deepEqual(await page.evaluate(()=>captions),[]);
      await page.keyboard.press('Enter');await panel.until(s=>s.field.value==='Hello');
      await panel.fill('field','Reviewed 🎵');
      if(version==='a')await page.keyboard.press('Enter');
      else await page.locator('.simple-message-input-confirm span').click();
      await panel.until(s=>s.field.value==='Pending chat');
      assert.deepEqual(await page.evaluate(()=>captions),['Reviewed 🎵']);
      assert.equal(await page.evaluate(()=>captionWrites.some(t=>/测试/.test(t))),false);
      assert.deepEqual(await sent(),['Hello 😊']);
      console.log('PASS Telegram attachment',version);
      await page.evaluate(()=>{
        const button=document.querySelector('button.btn-send.send,button.main-button.send');
        button.classList.replace('send','edit');
        button.ariaLabel='Save';
        button.textContent='Save';
        const note=document.createElement('div');
        note.className=location.pathname==='/a/'?'EmbeddedMessage':'reply-wrapper';
        note.dataset.messageId='25';note.textContent='Earlier message';
        document.querySelector('.mount').before(note);
        viewForTest.dispatch(viewForTest.state.tr.insertText('Earlier message',1,viewForTest.state.doc.content.size-1));
        window.edits=[];
        button.onclick=()=>{
          edits.push(viewForTest.state.doc.textBetween(0,viewForTest.state.doc.content.size,'\n'));
          clearDraft();note.remove();button.classList.replace('edit','send');button.textContent=button.ariaLabel='Send';
        };
      });
      await panel.until(s=>s.field.placeholder==='编辑消息' && s.field.value==='Earlier message');
      await panel.fill('field','改成这条');
      await page.keyboard.press('Enter');
      await panel.until(s=>s.field.value==='Hello');
      await panel.fill('field','Edited ✅');
      const check=page.locator('button.btn-send.edit,button.main-button.edit');
      await check.evaluate(b=>{const copy=b.cloneNode(true);copy.onclick=b.onclick;b.after(copy);});
      await page.keyboard.press('Enter');
      await panel.until(s=>s.status.visible && !s.field.busy);
      assert.deepEqual(await page.evaluate(()=>edits),[]);
      await check.last().evaluate(b=>b.remove());
      if(version==='k')await page.keyboard.press('Enter');else await check.click();
      await panel.until(s=>s.field.value==='Pending chat'&&!s.field.busy);
      assert.deepEqual(await page.evaluate(()=>edits),['Edited ✅']);
      assert.deepEqual(await sent(),['Hello 😊']);
      console.log('PASS Telegram edit',version);
      await page.reload();await page.addScriptTag({content:editor});
      await page.locator('.ct-row').first().waitFor({state:'attached'});
      await field.click();
      await page.keyboard.insertText('Hi');
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===1);
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Control+a');
      await page.keyboard.insertText('你好');
      await field.evaluate(n=>{
        n.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
        n.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:229,isComposing:true,bubbles:true,cancelable:true}));
        n.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
      });
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Enter');
      assert.deepEqual(await sent(),['Hi']);
      if((await field.innerText()).includes('你好'))await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
      assert.equal((await field.innerText()).trim(),'Hello');
      assert.deepEqual(await sent(),['Hi']);
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===2);
      assert.deepEqual(await sent(),['Hi','Hello']);
      await field.press('Control+a');
      await page.keyboard.insertText('中文原文');

      await page.locator(version==='k'?'.btn-send':'.main-button').click();
      await page.locator('#ct-toast').filter({hasText:'请先按回车翻译'}).waitFor();
      assert.deepEqual(await sent(),['Hi','Hello']);
      await field.press('Control+a');
      await page.keyboard.insertText('Check');
      let switched=false;
      hooks.verifyDraft=async request=>{
        if(request.stage==='send'){
          assert.equal(request.requireModel,true);
          await page.evaluate(()=>location.hash='#456');
          switched=true;
        }
        return 'ok';
      };
      await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'不一致'}).waitFor();
      delete hooks.verifyDraft;
      assert.ok(switched);
      assert.deepEqual(await sent(),['Hi','Hello']);
      assert.equal(await field.innerText(),'Check');
      await page.evaluate(()=>location.hash='#123');
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===3);
      assert.deepEqual(await sent(),['Hi','Hello','Check']);
      await page.evaluate(()=>sent.splice(2));

      // The manager is itself a modal. Only the selected phrase may leave it,
      // and it must still go through a separate, model-checked manual send.
      const replies=page.locator('#bt-rail [data-bt-action="replies"]');
      const manage=page.getByRole('button',{name:'管理快捷回复'});
      const dialog=page.getByRole('dialog',{name:'翻译工具箱'});
      const fill=title=>dialog.locator('article').filter({hasText:title}).getByText('填入草稿',{exact:true}).click();
      await field.press('Control+a');
      await page.keyboard.insertText('Test');
      await replies.click();
      await manage.click();
      await fill('Greeting');
      await page.locator('#ct-toast').filter({hasText:'已追加到草稿'}).waitFor();
      assert.equal(await dialog.isVisible(),false);
      assert.match(await field.innerText(),/^Test\s+hello$/);
      assert.deepEqual(await sent(),['Hi','Hello']);
      await replies.click();
      const reads=[];
      hooks.verifyDraft=async d=>{reads.push([d.stage,d.requireModel]);return 'ok';};
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===3);
      assert.deepEqual(reads,[['send',true]]);
      const afterReply=['Hi','Hello','Test\nhello'];
      assert.deepEqual(await sent(),afterReply);
      delete hooks.verifyDraft;

      // A selected candidate can own Enter even when the menu doesn't cover the editor.
      await page.evaluate(()=>{
        const menu=document.createElement('div');
        menu.id='picker';menu.role='menu';menu.innerHTML='<button role="menuitem" aria-selected="true">😀</button>';
        document.body.append(menu);
      });
      await page.evaluate(()=>selectDraft());
      await page.keyboard.insertText('MenuTest');
      assert.equal(await field.innerText(),'MenuTest');
      await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'请先关闭菜单'}).waitFor();
      assert.deepEqual(await sent(),afterReply);
      await page.locator('#picker button').evaluate(n=>n.removeAttribute('aria-selected'));
      await field.press('Enter');
      await page.waitForFunction(()=>sent.length===4);
      assert.deepEqual(await sent(),[...afterReply,'MenuTest']);
      await page.locator('#picker').evaluate(n=>n.remove());
      const typeDraft=async text=>{
        await page.evaluate(()=>selectDraft());
        await page.keyboard.insertText(text);
      };
      const baseline=await sent();
      for(const remove of [false,true]){
        const text=remove?'Reply removed':'Reply added';
        await typeDraft(text);
        await field.evaluate((n,remove)=>{
          const quote=document.createElement('div');
          quote.dataset.replyTo='123';quote.textContent='Original';
          n.before(quote);
          if(remove)quote.remove();
        },remove);
        await field.press('Enter');
        await page.waitForFunction(n=>sent.length>n,baseline.length);
        assert.deepEqual(await page.evaluate(n=>sent.splice(n),baseline.length),[text]);
        await page.locator('[data-reply-to]').evaluateAll(nodes=>nodes.forEach(n=>n.remove()));
      }
      await typeDraft('In flight');
      hooks.verifyDraft=async d=>{
        if(d.stage==='send')await field.evaluate(n=>{
          const quote=document.createElement('div');
          quote.dataset.replyTo='456';n.before(quote);quote.remove();
        });
        return 'ok';
      };
      await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'不一致'}).waitFor();
      delete hooks.verifyDraft;
      assert.deepEqual(await sent(),baseline);
      await typeDraft('Repeat');
      await field.press('Enter');
      await page.waitForFunction(n=>sent.length>n,baseline.length);
      assert.deepEqual(await page.evaluate(n=>sent.splice(n),baseline.length),['Repeat']);
      await page.evaluate(()=>clearDraft());
      await page.waitForTimeout(420);
      await page.keyboard.insertText('Repeat');
      await page.waitForTimeout(800);
      assert.equal(await field.innerText(),'Repeat');
      await field.evaluate(n=>Object.assign(n.style,{maxHeight:'140px',overflow:'auto',overflowWrap:'anywhere'}));
      await typeDraft('a'.repeat(12001));
      await field.press('Enter');
      await page.locator('#ct-toast').filter({hasText:'请分段发送'}).waitFor();
      assert.deepEqual(await sent(),baseline);
      await typeDraft('a'.repeat(12000));
      await field.press('Enter');
      await page.waitForFunction(n=>sent.length>n,baseline.length);
      assert.deepEqual(await page.evaluate(n=>sent.splice(n),baseline.length),['a'.repeat(12000)]);
      await typeDraft('MenuTest');
      await replies.click();
      await manage.click();
      await fill('Chinese');
      await page.waitForFunction(()=>document.querySelector('.ProseMirror').innerText.includes('中文短语'));
      await page.locator('#ct-toast').filter({hasText:'已追加到草稿'}).waitFor();
      await replies.click();
      await page.locator(version==='k'?'.btn-send':'.main-button').click();
      await page.locator('#ct-toast').filter({hasText:'请先按回车翻译'}).waitFor();
      assert.deepEqual(await sent(),[...afterReply,'MenuTest']);
      const original=await field.innerText();
      await replies.click();
      await manage.click();
      await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend',
        '<div role="dialog" aria-modal="true"><textarea aria-label="Add caption"></textarea></div>'));
      await fill('Greeting');
      await page.locator('#ct-toast').filter({hasText:'引用或弹窗已变化'}).waitFor();
      assert.equal(await field.innerText(),original);
      assert.deepEqual(await sent(),[...afterReply,'MenuTest']);
      assert.deepEqual(errors,[]);
      console.log('PASS Telegram Web',version);
      await page.close();
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
