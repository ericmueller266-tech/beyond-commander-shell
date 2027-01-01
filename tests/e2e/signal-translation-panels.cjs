// Run against the prepared Signal bundle, without connecting to a Signal account.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {once} = require('node:events');
const { chromium } = require('playwright-core');
const pub = path.resolve(process.argv[2], 'public');
const read = file => fs.readFileSync(path.join(pub,file),'utf8');
assert.doesNotMatch(read('app.js'),/phoneShotBtn/);
assert.match(read('image-editor.js'),/shot\.innerHTML=.*fill="none" stroke="currentColor".*phoneShotIconPath/);
assert.doesNotMatch(read('signal-theme-a.css'),/--sa-adult/);
assert.match(read('signal-theme-a.css'),/\.adult-gif-mark\s*\{[^}]*border: 1\.8px solid currentColor/);

(async () => {
  const browser = await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER || undefined});
  // 真实导航保持 load 和 3500ms 限制。静态资源用回环 HTTP，避免每个样式和脚本都等自动化协议转发。
  const resources=new Map(fs.readdirSync(pub).filter(name=>/^[\w-]+\.(css|js)$/.test(name))
    .map(name=>['/'+name,{type:name.endsWith('.css')?'text/css':'text/javascript',body:fs.readFileSync(path.join(pub,name))}]));
  resources.set('/image-editor.js',{type:'text/javascript',body:read('image-editor.js').replace("attachShadow({mode:'closed'})","attachShadow({mode:'open'})")});
  resources.set('/',{type:'text/html',body:read('index.html').replace(/<script[^>]*src="\/(?:lan-session|app)\.js[^>]*><\/script>/g,'')});
  resources.set('/full',{type:'text/html',body:read('index.html')});
  const served=[];
  const server=http.createServer((request,response)=>{
    const name=request.url.split('?')[0];
    served.push(name);
    if(name==='/api/events'){
      response.writeHead(200,{'Content-Type':'text/event-stream'});
      response.write(': local test stream\n\n');
      return;
    }
    const resource=resources.get(name);
    response.writeHead(!resource && /\.(css|js)$/.test(name)?404:200,{
      'Content-Type':(resource?.type||'application/json')+'; charset=utf-8',
      'Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'",
      'Cache-Control':'no-store'
    });
    response.end(resource?.body??'{}');
  });
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    await require('./replies-import.cjs')(browser,'http://127.0.0.1:'+server.address().port,read('workspace-tools.js'));
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', res => { if (!res.ok()) errors.push(res.status()+' '+new URL(res.url()).pathname); });
    page.setDefaultTimeout(3500);
    const start=performance.now();
    try {
      await page.goto('http://127.0.0.1:'+server.address().port+'/');
    } catch (error) {
      console.error('Signal panel load failed',{elapsed:performance.now()-start,served,errors});
      throw error;
    }
    assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('link[rel=stylesheet]')).filter(css=>!css.sheet).map(css=>css.href)),[]);
    console.log('PASS Signal panel load',Math.round(performance.now()-start),'ms',served.length,'requests');
    const copies=await page.evaluate(async()=>{
      const {installTranscriptCopy}=await import('/chat-export.js');
      const text=' abc\n😊 def ';
      const msg={id:'m',conversationId:'test',authorTitle:'Alex',timestamp:1700000000000,text};
      installTranscriptCopy({state:{activeId:'test',messages:[msg]},getTitle:()=> 'Test'});
      const row=document.createElement('div');
      row.dataset.mid=msg.id;
      row.innerHTML='<div class="bubble"><span class="msg-text"></span><div class="message-translation"><div></div></div></div>';
      document.getElementById('messagesInner').append(row);
      const results=[];
      for(const node of row.querySelectorAll('.msg-text,.message-translation>div')){
        node.textContent=text;
        for(const [start,end] of [[1,text.length-1],[0,text.length-1],[1,text.length],[0,text.length]]){
          const range=document.createRange();
          range.setStart(node.firstChild,start);range.setEnd(node.firstChild,end);
          getSelection().removeAllRanges();getSelection().addRange(range);
          const event=new ClipboardEvent('copy',{cancelable:true,clipboardData:new DataTransfer()});
          document.dispatchEvent(event);
          results.push(event.clipboardData.getData('text/plain'));
        }
      }
      getSelection().removeAllRanges();row.remove();
      return results;
    });
    for(const i of [0,4]){
      assert.deepEqual(copies.slice(i,i+3),['abc\n😊 def',' abc\n😊 def','abc\n😊 def ']);
      assert.match(copies[i+3],/^Alex · .+\n abc\n😊 def $/);
    }
    await page.evaluate(async()=>{
      localStorage.setItem('signal-workspace-translation-v1',JSON.stringify({draft:'local',profiles:{openai:{model:'gpt-4o-mini',key:'mock'}},productivity:{
        phrases:[{id:'first',title:'问候',group:'常用',body:'Hello!'}]
      }}));
      const {openMediaPicker}=await import('/adult-media-picker.js');
      window.recentRemovals=0;
      document.getElementById('adultGifBtn').onclick=()=>openMediaPicker({api:async(url,options)=>{
        if(url.startsWith('/api/adult-gif/recent')){
          if(options?.method==='DELETE'){
            if(++window.recentRemovals===1)throw Error('conflict');
            return {ok:true};
          }
          const image={url:location.origin+'/fixture.png',w:1,h:1};
          return {ok:true,results:window.recentRemovals<2?[{id:'gp-test',src:'gp',title:'fixture',
            preview:image,full:image,previewKind:'image',kind:'image'}]:[]};
        }
        return {revision:'18gif-r60-20261118',results:[],sourceQuery:''};
      },toast(){}});
      const {installWorkspaceTools}=await import('/workspace-tools.js');
      document.getElementById('emptyState').remove();
      document.getElementById('conversationView').classList.remove('hidden');
      document.getElementById('threadTitle').textContent='测试联系人';
      const state={activeId:'test',composerId:'test',messages:[],pendingAttachments:[],conversations:[{id:'test',title:'Alice'}]};
      window.sent=[];
      window.cityQueries=[];window.savedCities=[];
      window.quoteMessage=id=>{
        state.replyTo={messageId:id};
        state.replyRevision=(state.replyRevision||0)+1;
      };
      const tools=installWorkspaceTools({state,sendPressed(event){
        if(!tools.authorize(event) || tools.beforeSend())return;
        if(state.editing)return window.editFixture.submitEdit();
        sent.push(document.querySelector('#composerInput').value);
      },
        api:async(url,opts)=>{
          if(url==='/api/workspace')return {account:'test'};
          if(url==='/api/translate'){
            const data=JSON.parse(opts.body);
            if(data.text==='核对正文'||data.text==='核对配文')
              return new Promise(resolve=>{window.releaseGesture=()=>resolve({text:'Review'});});
            return data.provider==='openai'?{text:'Retry OK',trail:['openai：模型没有翻译，而是回答或拒绝了这条消息']}:{text:'Revised'};
          }
          if(url.startsWith('/api/local-info?'))return new Promise((resolve,reject)=>cityQueries.push({url,resolve,reject}));
          if(url.includes('/followup')){
            if(opts?.method==='POST')savedCities.push(JSON.parse(opts.body).fields);
            return {fields:{},records:[],revision:savedCities.length};
          }
          return {};
        },toast(){},reloadThread(){}});
      window.workspaceFixture={state,tools};
      window.switchChat=(id,text)=>{
        tools.scopeChanged(id);
        state.composerId=state.activeId=id;
        state.replyRevision=(state.replyRevision||0)+1;
        document.querySelector('#composerInput').value=text;
        tools.restoredDraft(id);
      };
    });
    const source=read('app.js');
    const voiceHandler=source.match(/async function sendVoiceNote\([^)]*\)\s*\{[\s\S]*?\n\}/)?.[0];
    assert.ok(voiceHandler,'prepared voice note handler');
    await page.evaluate(([js,voice])=>{
      const state={activeId:'test',conversations:[{id:'test'}]},recipientMatches=()=>true;
      const $=selector=>document.querySelector(selector),toast=()=>{},typingReady=true;
      const requireSendTarget=()=>true,composerReadyForSend=()=>true,readFileAsBase64=async()=>'AA==';
      const updateSendEnabled=()=>{},traceRecipient=()=>{},scheduleRefreshActive=()=>{},maybeMarkActiveRead=()=>{};
      const api=async url=>{
        if(url.endsWith('/typing'))return {ok:true};
        if(url!=='/api/conversations/test/send')throw Error('unexpected voice target');
        return new Promise(resolve=>{window.voiceReceipt=resolve;});
      };
      let replyClock;
      eval(js);
      const send=eval('('+voice+')');
      window.queueVoice=()=>{
        window.voiceReceipt=null;
        window.voiceResult=send('test',{blob:new Blob(),duration:1}).then(()=>true,()=>false);
      };
    },[source.slice(source.indexOf('function installReplyClock('),source.indexOf('let replyClock;'))+
      source.slice(source.indexOf("const clock=document.createElement('button');"),source.indexOf("  document.addEventListener('bt-reply-jump'")),voiceHandler]);
    const clockButton=page.locator('#replyClockBtn'),timerPanel=page.locator('#bt-reply-clock');
    const startClock=async()=>{
      await clockButton.click();
      await timerPanel.getByText('开始',{exact:true}).click();
      assert.equal(await clockButton.getAttribute('aria-pressed'),'true');
    };
    await startClock();
    for(const mode of ['restart','failed','mismatch','confirmed']){
      await page.evaluate(()=>window.queueVoice());
      await page.waitForFunction(()=>!!window.voiceReceipt);
      if(mode==='restart'){
        await timerPanel.getByText('关闭',{exact:true}).click();
        await startClock();
      }
      const ok=await page.evaluate(mode=>{
        window.voiceReceipt({ok:mode!=='failed',conversationId:mode==='mismatch'?'other':'test'});
        return window.voiceResult;
      },mode);
      assert.equal(ok,mode==='restart'||mode==='confirmed',mode);
      assert.equal(await clockButton.getAttribute('aria-pressed'),String(mode!=='confirmed'),mode);
    }
    console.log('PASS prepared voice receipts preserve restarted and unconfirmed timers');
    await page.evaluate(async js=>{
      const {el}=await import('/picker-dom.js'),{contactClickMatches}=await import('/recipient-guard.js');
      const state={activeId:'a'},openConversation=id=>window.opened=id,traceRecipient=()=>{};
      const typingVisible=()=>false,typingReady=false,typingReceivedAt=null,listReceiptStatus=()=>false,previewText=()=>'Hello';
      const colorFor=()=>'blue',initials=t=>t[0],chatZones={clock:()=>({list:()=>'01:00'})};
      const list=document.querySelector('#conversationList');
      eval(js+'\nfor(const c of [{id:"a",title:"Alice"},{id:"b",title:"Bob",unreadCount:12},{id:"c",title:"Carol",markedUnread:true}])list.append(buildConversationRow(c));');
    },source.slice(source.indexOf('function avatarEl('),source.indexOf('// Contact time zones'))+
      source.slice(source.indexOf('function buildConversationRow('),source.indexOf('let conversationsLoading'))+
      source.slice(source.indexOf('// Keep the native conversation rows'),source.indexOf('})();',source.indexOf('// Keep the native conversation rows'))+5));
    const side=page.locator('#app > .sidebar'),handle=side.locator('.bt-side-resize');
    const dragSide=async dx=>{
      const b=await handle.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
      await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y,{steps:8});await page.mouse.up();
    };
    const defaultWidth=(await side.boundingBox()).width;
    await dragSide(66);
    assert.equal((await side.boundingBox()).width,defaultWidth+66);
    await dragSide(70-defaultWidth-66);
    assert.equal((await side.boundingBox()).width,64);
    assert.equal(await page.evaluate(()=>localStorage.getItem('bt-signal-sidebar-w')),'64');
    const rows=side.locator('.conv');
    assert.equal(await rows.locator('.conv-avatar:visible').count(),3);
    assert.equal(await rows.locator('.conv-preview:visible').count(),0);
    assert.equal(await rows.locator('.conv-badge:visible').count(),2);
    assert.equal(await rows.nth(1).getAttribute('title'),'Bob');
    const badge=await rows.nth(1).locator('.conv-badge').boundingBox();
    assert.ok(badge.x>0 && badge.x+badge.width<=64);
    await rows.nth(1).locator('.conv-avatar').click();
    assert.equal(await page.evaluate(()=>window.opened),'b');
    await side.locator('.bt-side-find').click();
    assert.ok(await page.locator('#search').evaluate(n=>n===document.activeElement));
    await handle.press('Home');
    await page.setViewportSize({width:750,height:600});
    assert.equal(await handle.isVisible(),false);
    assert.notEqual(await page.locator('.search-wrap').evaluate(n=>getComputedStyle(n).display),'none');
    await page.setViewportSize({width:1280,height:720});
    assert.equal((await side.boundingBox()).width,64);
    await dragSide(170);
    assert.equal((await side.boundingBox()).width,234);
    assert.equal(await rows.locator('.conv-preview:visible').count(),3);
    await handle.dblclick();
    assert.equal((await side.boundingBox()).width,defaultWidth);
    assert.equal(await page.evaluate(()=>localStorage.getItem('bt-signal-sidebar-w')),null);
    console.log('PASS Signal contact sidebar drag, avatars, unread, search and drawer');
    const rail=page.locator('#bt-rail');
    const target=rail.locator('.bt-rail-brand');
    assert.equal(await target.locator('strong').innerText(),'EN');
    await target.click();
    const sendLanguage=page.locator('#signalTranslationBar select').filter({has:page.locator('option[value="zh-CN"]')}).first();
    await sendLanguage.selectOption('tr');
    assert.equal(await rail.locator('.bt-rail-language').textContent(),'土');
    assert.equal(await target.locator('span').innerText(),'土耳其语');
    await sendLanguage.selectOption('zh-CN');
    assert.equal(await target.getAttribute('data-language'),'zh-CN');
    assert.equal(await target.locator('span').innerText(),'中文');
    await sendLanguage.selectOption('en');
    await page.locator('#bt-dock header button').click();
    assert.deepEqual(await rail.locator('[data-bt-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.btAction)),['translate','googleTranslate','replies','crm','media','replyClock','tools','more','settings','appearance','collapse']);
    const google=rail.locator('[data-bt-action=googleTranslate]');
    await page.evaluate(()=>{
      window.savedOpen=window.open;
      window.miniCalls=[];
      window.open=(url,name,features)=>{
        const popup={url,name,features,closed:false,close(){this.closed=true;}};
        window.miniCalls.push(popup);
        return popup;
      };
    });
    await google.click();
    await target.click();
    await page.locator('#bt-dock header button').click();
    assert.deepEqual(await page.evaluate(()=>window.miniCalls.map(p=>[p.url,p.closed,p.opener])),
      [['https://translate.google.com/?hl=zh-CN&sl=auto&tl=en&op=translate',false,null]]);
    await google.click();
    assert.deepEqual(await page.evaluate(()=>window.miniCalls.map(p=>p.closed)),[true]);
    const more=rail.locator('[data-bt-action=more]');
    const menu=page.locator('#bt-more-tools');
    const cdp=await page.context().newCDPSession(page);
    const {frameTree}=await cdp.send('Page.getFrameTree');
    const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const evaluate=async expression=>{
      const {result,exceptionDetails}=await cdp.send('Runtime.evaluate',{expression,contextId,awaitPromise:true,returnByValue:true});
      assert.equal(exceptionDetails,undefined,exceptionDetails?.exception?.description);
      return result.value;
    };
    const inject=process.argv[3]||'payload/resources/app/patch/inject';
    await evaluate(fs.readFileSync(path.resolve(inject,'bundle-isolated.js'),'utf8'));
    await google.evaluate(el=>el.click());
    await google.locator('svg').click();
    await google.click({button:'right'});
    await page.locator('#bt-rail-menu').getByText('取消固定').click();
    await more.click();
    await menu.getByText('谷歌',{exact:true}).click();
    const commands=await evaluate('Promise.race([__btPump(),new Promise(resolve=>setTimeout(()=>resolve([]),1500))])');
    assert.deepEqual(commands.filter(c=>c.op==='googleTranslate').map(c=>c.data),[{},{}]);
    for(const c of commands)if(c.id)await evaluate('__btReply('+c.id+',true,null)');
    assert.equal(await page.evaluate(()=>window.miniCalls.length),1);
    await page.evaluate(()=>{window.open=window.savedOpen;delete window.savedOpen;delete window.miniCalls;});
    await more.click();
    await menu.getByRole('button',{name:'固定谷歌',exact:true}).click();
    await page.keyboard.press('Escape');
    console.log('PASS Signal web Google mini browser fallback, host rail and More menu');
    await more.click();
    assert.equal(await page.locator('[data-bt-action=han],.han-toggle').count(),0);
    assert.equal(await menu.getByText(/放中文|拦中文/).count(),0);
    await menu.getByText('收起',{exact:true}).click();
    await rail.getByRole('button',{name:'展开侧边栏'}).click();
    await rail.locator('#translationFold summary').click({button:'right'});
    await page.locator('#bt-rail-menu').getByText('取消固定').click();
    assert.equal(await rail.locator('#translationFold summary').isVisible(),false);
    await more.click();
    await menu.getByText('翻译',{exact:true}).click();
    await page.locator('#bt-dock').waitFor();
    await page.locator('#bt-dock header button').click();
    await more.click();
    await menu.getByText('编辑侧栏布局…').click();
    const layout=page.locator('#bt-rail-menu');
    await layout.locator('select').selectOption('compact');
    await layout.getByRole('button',{name:'上移回复'}).click();
    await layout.getByRole('button',{name:'上移回复'}).click();
    assert.equal(await rail.getAttribute('data-bt-size'),'compact');
    assert.equal(await rail.locator('[data-bt-action]').first().getAttribute('data-bt-action'),'replies');
    await layout.getByText('恢复默认').click();
    await page.keyboard.press('Escape');
    for(const name of ['偏好','外观','收起','术语']){
      if(!await menu.isVisible())await more.click();
      await menu.getByRole('button',{name:'固定'+name,exact:true}).click();
    }
    await page.keyboard.press('Escape');
    const fold=page.locator('#translationFold');
    const bar=page.locator('#signalTranslationBar');
    const dialog=page.locator('#signalTranslationPanel');
    const box=selector=>page.locator(selector).boundingBox();
    for(const [width,height] of [[1280,800],[760,540],[390,620]]){
      await page.setViewportSize({width,height});
      const originalTheme=await page.evaluate(()=>document.documentElement.dataset.theme);
      for (const theme of ['light','dark']){
        await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
        const title=page.locator('#threadTitle');
        assert.equal(await title.innerText(),'测试联系人');
        assert.ok(await title.evaluate(el=>el.clientWidth>0 && el.scrollWidth<=el.clientWidth),'recipient visible alongside account and expanded rail');
        const badge=await box('.thread-header .bt-workspace-badge');
        assert.ok(badge.width>0 && badge.x+badge.width<=(await box('#bt-rail')).x);
        await rail.locator('[data-bt-action=collapse]').click();
        const tab=rail.getByRole('button',{name:'展开侧边栏'});
        const rect=await tab.boundingBox(),view=await box('#conversationView');
        assert.equal(await tab.textContent(),'英');
        assert.equal(rect.width,22);
        assert.equal(rect.height,72);
        assert.ok(Math.abs(rect.y+rect.height/2-view.y-view.height/2)<1);
        assert.ok(Math.abs(rect.x+rect.width-view.x-view.width)<2);
        assert.equal(await page.locator('#conversationView').evaluate(n=>getComputedStyle(n).paddingInlineEnd),'0px');
        await tab.click();
      }
      await page.evaluate(t=>document.documentElement.dataset.theme=t,originalTheme);
      const timer=page.locator('#replyClockBtn');
      const [mic,tick,send]=await Promise.all(['#voiceBtn','#replyClockBtn','#sendBtn'].map(box));
      assert.ok(mic.x+mic.width<=send.x+1 && tick.x>=send.x+send.width-1 && tick.x+tick.width<=width+1,JSON.stringify({mic,tick,send}));
      const [emoji,gif]=await Promise.all(['#emojiBtn','#gifBtn'].map(box));
      assert.ok(Math.abs((mic.x-gif.x)-(gif.x-emoji.x))<2,'no empty media slot');
      await timer.click();
      const clock=page.locator('#bt-reply-clock');
      await clock.getByText('开始',{exact:true}).click();
      await clock.getByText('关闭',{exact:true}).click();
      await clock.waitFor({state:'hidden'});
      await fold.locator('summary').click();
      await bar.waitFor();
      const header=await box('.thread-header');
      const controls=await bar.boundingBox();
      assert.ok(controls.x+controls.width<=tick.x && controls.width<=360 && controls.height>controls.width && controls.y<header.y+65,'translation controls dock vertically');
      const composer=await box('#composerInput');
      assert.equal(await page.locator('.composer-safety').count(),0);
      const sendRect=await box('#sendBtn');
      assert.ok(composer.y+composer.height<=height+1 && sendRect.x>=0 && sendRect.x+sendRect.width<=width+1);
      await rail.locator('[data-bt-action=replies]').click();
      const replies=page.locator('#bt-dock .bt-reply-pane');
      await replies.getByRole('searchbox').waitFor();
      assert.equal(await replies.getByText('填入并发送').count(),0);
      assert.equal(await dialog.isVisible(),false);
      // A delayed search focus can steal the next composer keystroke.
      const replyButton=rail.locator('[data-bt-action=replies]');
      await replyButton.click();
      await replies.getByRole('searchbox').waitFor({state:'hidden'});
      assert.equal(await replyButton.evaluate(button=>{
        button.click();
        const focused=document.activeElement===document.querySelector('#bt-dock .bt-reply-pane input[type=search]');
        document.querySelector('#composerInput').focus();
        return focused;
      }),true);
      assert.equal(await page.locator('#composerInput').evaluate(el=>el===document.activeElement),true);
      await page.locator('#composerInput').fill('Before');
      assert.equal(await page.locator('#composerInput').inputValue(),'Before');
      await replies.getByRole('searchbox').fill('问候');
      await replies.getByRole('option').click();
      assert.match(await page.locator('#composerInput').inputValue(),/^Before\s*Hello!$/);
      assert.deepEqual(await page.evaluate(()=>window.sent),[]);
      await replies.getByRole('button',{name:'管理快捷回复'}).click();
      await dialog.getByText('翻译工具箱',{exact:true}).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      await fold.locator('summary').click();
      await bar.waitFor();
      for(const title of ['翻译偏好','术语库','气泡外观']){
        const open=()=>rail.getByRole('button',{name:title,exact:true}).click();
        await open();
        await dialog.waitFor();
        const rect=await dialog.boundingBox();
        const bubble=title==='气泡外观';
        if(title!=='术语库'){
          assert.ok(Math.abs(rect.x+rect.width+Math.min(70,width*.1)-width)<2);
          assert.ok(rect.height<=height-19);
        }else{
          assert.ok(rect.width<=Math.min(760,width-32)+1);
          assert.ok(rect.height<=height-30);
          await dialog.getByText('新建术语',{exact:true}).waitFor();
          assert.ok(Math.abs(rect.height-(await box('.bp-dialog')).height)<4,'toolbox fits content');
        }
        assert.ok(rect.x>=0 && rect.y>=0 && rect.height>90);
        assert.equal(await dialog.locator(':scope > :visible').count(),1);
        assert.deepEqual(await box('#composerInput'),composer);
        assert.deepEqual(await box('#sendBtn'),sendRect);
        assert.equal(await dialog.evaluate(d=>[...d.querySelectorAll('*')].some(n=>
          !n.matches('textarea,select,input') && n.scrollHeight>n.clientHeight+1 &&
          ['auto','scroll'].includes(getComputedStyle(n).overflowY))),false);
        const close=dialog.locator(bubble?'button.primary':'.settings-heading > button:visible,.bp-head > button:visible');
        if(!bubble)assert.deepEqual(await close.evaluate(b=>{
          const s=getComputedStyle(b);return [s.height,s.fontSize,s.fontWeight,s.padding,s.borderRadius];
        }),['28px','12px','500','0px 10px','8px']);
        await close.click();
        await dialog.waitFor({state:'hidden'});
        await open();
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        await open();
        await page.mouse.click(3,3);
        await dialog.waitFor({state:'hidden'});
        assert.ok(await bar.isVisible());
      }
      await rail.getByRole('button',{name:'气泡外观'}).click();
      await fold.evaluate(n=>n.open=false);
      await dialog.waitFor({state:'hidden'});
      await bar.waitFor({state:'hidden'});
      await more.click();
      await menu.getByText('18禁',{exact:true}).click();
      const media=page.locator('.gif-panel.adult-mode');
      await media.getByText('暂无可显示的热门动图').waitFor();
      const mediaBox=await media.boundingBox();
      assert.ok(mediaBox.width<=421&&mediaBox.x>=0&&Math.abs(mediaBox.x+mediaBox.width+Math.min(70,width*.1)-width)<2,JSON.stringify(mediaBox));
      if(width===390){
        await media.getByText('常用',{exact:true}).click();
        await media.locator('.gif-cell').click();
        const remove=media.locator('.adult-gif-forget');
        await remove.click();
        await media.getByText('移除失败，点击重试',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>window.recentRemovals),1);
        await remove.click();
        await media.getByText(/还没有常用的/).waitFor();
        assert.equal(await page.evaluate(()=>window.recentRemovals),2);
        console.log('PASS recent selections retry from narrow Signal picker');
      }
      await media.locator('.gif-close').click();

      console.log('PASS Signal translation panels',width,height);
    }
    await page.setViewportSize({width:1360,height:830});
    const collapse=rail.locator('[data-bt-action=collapse]');
    await collapse.click();
    assert.equal(await rail.locator('[data-bt-action]:visible').count(),0);
    await rail.getByRole('button',{name:'展开侧边栏'}).click();
    await rail.locator('[data-bt-action=tools]').click();
    await dialog.waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    const input=page.locator('#composerInput');
    const lock=source.slice(source.indexOf('function installSignalInputLock('),source.indexOf('\ninstallSignalInputLock(()=>'));
    await page.evaluate(code=>{
      const install=eval('('+code+')');
      window.connectionReady=false;
      install(()=>window.connectionReady,()=>{window.paused=true;});
      document.body.insertAdjacentHTML('beforeend','<input class="gif-caption" id="test-caption"><div role="dialog" id="test-popup"><button onclick="window.ok=true">确认</button></div>');
    },lock);
    for(const box of [input,page.locator('#test-caption')]){
      await box.focus();
      const previous=await box.inputValue();
      await page.keyboard.type('AB');
      await page.keyboard.insertText('中文');
      assert.equal(await box.inputValue(),previous);
    }
    await page.locator('#test-popup button').click();
    assert(await page.evaluate(()=>window.ok && window.paused));
    await page.evaluate(()=>{window.connectionReady=true;document.querySelector('#test-popup').remove();});
    await page.locator('#test-caption').fill('Recovered');
    assert.equal(await page.locator('#test-caption').inputValue(),'Recovered');
    await page.locator('#test-caption').evaluate(n=>n.remove());
    await input.fill('Back in chat');
    assert.equal(await input.inputValue(),'Back in chat');
    await page.evaluate(()=>switchChat('second',''));
    await page.evaluate(()=>switchChat('test','Back in chat'));
    const prompts=[];
    page.on('dialog',async d=>{prompts.push(d.message());await d.dismiss();});
    await page.locator('#replyClockBtn').click();
    const countdown=page.locator('#bt-reply-clock');
    await countdown.locator('select').selectOption('custom');
    await countdown.locator('input[type=number]').fill('5');
    await countdown.getByText('开始',{exact:true}).click();
    await countdown.waitFor({state:'hidden',timeout:9000});
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    assert.equal(await input.inputValue(),'Back in chat');
    await input.dispatchEvent('keydown',{key:'Enter',code:'Enter'});
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    await input.press('Enter');
    assert.deepEqual(prompts,[]);
    assert.deepEqual(await page.evaluate(()=>sent),['Back in chat']);
    const app=read('app.js');
    const recoveryPage=await browser.newPage();
    await recoveryPage.setContent('<textarea id="composerInput"></textarea><div id="attachTray"></div>');
    await recoveryPage.addScriptTag({content:[
      read('picker-dom.js').replace('export function el','function el'),
      read('recipient-guard.js').replaceAll('export function ','function '),
      "const $=s=>document.querySelector(s),state={activeId:'a',loadedId:'a',headerId:'a',composerId:'a',pendingAttachments:[]};",
      "const workspaceTools=null,toast=()=>{},autoGrow=()=>{},updateSendEnabled=()=>{},renderReplyBanner=()=>{},iconForKind=()=>'',isEditableImage=()=>false;",
      app.slice(app.indexOf('const conversationDrafts = new Map();'),app.indexOf('function messageBelongsToActive(')),
      app.slice(app.indexOf('function viewOnceEligible()'),app.indexOf('function updateSendEnabled('))
    ].join('\n')});
    const composer=recoveryPage.locator('#composerInput');
    await composer.fill('Next message');
    await recoveryPage.evaluate(()=>recoverFailedDraft('a','',[
      {id:1,kind:'image',fileName:'photo.png',contentType:'image/png',viewOnce:true}
    ]));
    const recover=recoveryPage.getByRole('button',{name:/恢复未确认草稿/});
    await recover.click();
    assert.equal(await composer.inputValue(),'Next message');
    await composer.fill('');
    await recover.click();
    assert.equal(await recoveryPage.locator('.attach-prev-viewonce').getAttribute('aria-pressed'),'true');
    assert.equal(await recover.count(),0);
    await recoveryPage.close();
    console.log('PASS Signal recovery button keeps the next draft and restores view-once after explicit click');
    const picker=app.slice(app.indexOf('function insertEmoji(ch)'),app.indexOf('function renderEmojiPicker('));
    await page.evaluate(source=>{
      const $=selector=>document.querySelector(selector),bumpEmojiFreq=()=>{};
      const pick=document.createElement('button');
      pick.textContent='😃';pick.id='pickFace';
      pick.onclick=eval('('+source+')').bind(null,'😃');
      document.body.append(pick);
    },picker);
    await page.evaluate(()=>switchChat('second',''));
    await page.evaluate(()=>switchChat('test','Hello'));
    await input.press('Control+End');
    await page.locator('#pickFace').click();
    assert.equal(await input.inputValue(),'Hello😃');
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(()=>sent),['Back in chat','Hello😃']);
    await page.evaluate(()=>switchChat('test','Hello '));
    await input.press('Control+End');
    await page.locator('#pickFace').click();
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(()=>sent),['Back in chat','Hello😃','Hello 😃']);
    await page.evaluate(()=>{switchChat('test','');quoteMessage('reply-1');});
    await input.fill('Sounds good ');
    await page.waitForTimeout(110); // A later picker action has its own input event.
    await input.press('Control+End');
    await page.locator('#pickFace').click();
    assert.equal(await input.inputValue(),'Sounds good 😃');
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(()=>sent.slice(3)),['Sounds good 😃'],'fresh reply plus site emoji');
    await input.fill('Reply 😊');
    await page.evaluate(()=>quoteMessage('reply-2'));
    await input.press('Enter');
    assert.deepEqual(await page.evaluate(()=>sent),['Back in chat','Hello😃','Hello 😃','Sounds good 😃','Reply 😊']);
    assert.deepEqual(prompts,[]);
    // Drive the packaged edit and conversation-draft functions. Record the
    // request locally so an edit can never be mistaken for a new message.
    await page.evaluate(code=>{
      const {state,tools:workspaceTools}=workspaceFixture;
      const $=s=>document.querySelector(s),noop=()=>{};
      const messageBelongsToActive=m=>m.conversationId===state.activeId;
      const toMarkdown=t=>t,cancelReply=()=>{state.replyTo=null;state.replyRevision++};
      const autoGrow=noop,updateSendEnabled=noop,closeEmojiPop=noop,renderPending=noop,renderReplyBanner=noop;
      const requireSendTarget=()=>state.composerId===state.activeId,blockChinese=t=>/\p{Script=Han}/u.test(t);
      const rowByMid=()=>null,parseFormatting=text=>({text}),validateOutgoingDraft=()=>true;
      const scheduleRefreshActive=noop,toast=noop;
      window.editedRequests=[];
      const api=async(path,{body})=>{editedRequests.push([path,JSON.parse(body).text]);return {ok:true}};
      window.editFixture=eval(code+'\n;({startEdit,cancelEdit,submitEdit,captureComposerDraft,restoreComposerDraft})');
      window.editOriginal=()=>editFixture.startEdit({id:'m1',conversationId:'test',text:'Before 😄'});
    },app.slice(app.indexOf('const conversationDrafts = new Map();'),app.indexOf('function recoverFailedDraft('))+
      app.slice(app.indexOf('function startEdit(msg)'),app.indexOf('// ----- delete -----',app.indexOf('async function submitEdit()'))));
    await page.evaluate(()=>{switchChat('test','Keep this draft 😄');editOriginal();});
    assert.equal(await input.inputValue(),'Before 😄');
    await input.fill('Cancelled');
    await page.evaluate(()=>editFixture.cancelEdit());
    assert.equal(await input.inputValue(),'Keep this draft 😄');
    await page.evaluate(()=>{editOriginal();editFixture.captureComposerDraft('test');editFixture.cancelEdit(false);
      switchChat('other','');switchChat('test','');editFixture.restoreComposerDraft('test');});
    assert.equal(await input.inputValue(),'Keep this draft 😄');
    await page.evaluate(()=>editOriginal());
    await input.fill('编辑后再翻译');await input.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#composerInput').value==='Revised');
    assert.deepEqual(await page.evaluate(()=>editedRequests),[]);
    await input.fill('New line\nNice 😊');
    await input.press('Enter');
    await page.waitForFunction(()=>editedRequests.length===1);
    assert.deepEqual(await page.evaluate(()=>editedRequests),[['/api/conversations/test/messages/m1/edit','New line\nNice 😊']]);
    assert.equal(await input.inputValue(),'Keep this draft 😄');
    assert.equal(await page.evaluate(()=>sent.length),5);
    console.log('PASS Signal Web edit, cancel, switch, restore and save');
    // The fixture loads the packaged workspace without the outer app. Bind
    // the same final callbacks to real controls and force a response mid-press.
    await page.evaluate(()=>{
      const {tools}=workspaceFixture;
      window.confirmedGestures=[];
      const send=document.querySelector('#sendBtn');
      send.disabled=false;
      send.addEventListener('click',event=>{
        if(tools.authorize(event) && !tools.beforeSend())confirmedGestures.push('draft');
      });
      const preview=document.createElement('div');
      preview.id='gesture-preview';
      preview.style.cssText='position:fixed;left:20px;top:20px;z-index:2147483647;background:white';
      preview.innerHTML='<input class="gif-caption" id="gesture-caption"><button type="button">GIF</button>';
      document.body.append(preview);
      const button=preview.querySelector('button');
      const approve=tools.protectCaption(preview.querySelector('input'),[button]);
      button.onclick=e=>{if(approve(e))confirmedGestures.push('caption');};
    });
    const confirmed=[];
    for(const [kind,source,selector,target] of [
      ['draft','核对正文','#composerInput','#sendBtn'],
      ['caption','核对配文','#gesture-caption','#gesture-preview button']
    ]){
      const box=page.locator(selector),button=page.locator(target);
      await page.evaluate(()=>window.releaseGesture=null);
      await box.fill(source);
      await box.press('Enter');
      await page.waitForFunction(()=>!!window.releaseGesture);
      await button.hover();
      await page.mouse.down();
      await page.evaluate(()=>window.releaseGesture());
      await page.waitForFunction(sel=>document.querySelector(sel).value==='Review',selector);
      assert(await button.evaluate(n=>n.matches(':hover')),kind+' held control moved');
      await page.mouse.up();
      assert.deepEqual(await page.evaluate(()=>confirmedGestures),confirmed,kind+' release confirmed unseen content');
      await button.click();
      confirmed.push(kind);
      assert.deepEqual(await page.evaluate(()=>confirmedGestures),confirmed,kind+' fresh confirmation');
    }
    await page.locator('#gesture-preview').evaluate(n=>n.remove());
    console.log('PASS Signal held pointer cannot confirm draft or caption before review');
    await page.setViewportSize({width:1000,height:720});
    await page.evaluate(async()=>{
      const {editImage}=await import('/image-editor.js');
      const canvas=document.createElement('canvas');canvas.width=360;canvas.height=640;
      const blob=await new Promise(ok=>canvas.toBlob(ok));
      window.edited=editImage(new File([blob],'fixture.png',{type:'image/png'}));
    });
    const apple=page.getByRole('button',{name:'苹果截屏'});
    await apple.click();
    const phone=page.getByRole('dialog',{name:'手机截屏'});
    const details=phone.locator('details').filter({hasText:'高级设置'});
    assert.equal(await details.evaluate(n=>n.open),false);
    await details.locator('summary').click();
    for(const text of ['电量 %','信号格数','运营商'])assert.equal(await details.getByLabel(text,{exact:true}).isVisible(),true);
    await phone.getByRole('button',{name:'关闭',exact:true}).click();
    await apple.click();
    await phone.getByText('插入聊天框').click();
    assert.equal(await page.evaluate(async()=>(await window.edited).name),'手机截屏.png');
    // A stored chat can use a different service from the previously displayed one.
    await page.evaluate(()=>switchChat('test',''));
    await target.click();
    const lane=bar.locator('label').filter({has:page.locator('[data-lane=draft]')});
    const draft=lane.locator('select');
    await draft.selectOption('google');
    await page.evaluate(()=>switchChat('second',''));
    await draft.selectOption('hymt');
    await page.evaluate(()=>switchChat('test',''));
    assert.equal(await draft.inputValue(),'google');
    const destination=await lane.locator('.ct-dest').innerText();
    const serviceTitle=await draft.getAttribute('title');

    await draft.selectOption('openai');
    await input.fill('重试成功');
    await input.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#composerInput').value==='Retry OK');
    const retryHint=await lane.locator('[data-lane=draft]').getAttribute('title');
    const report=await page.evaluate(async()=>{
      const {failureReport}=await import('/translation-failures.js');
      return failureReport().text;
    });
    await page.locator('#bt-dock header button').click();

    // Read the packaged Node service with a fake geocoder. No request leaves the fixture.
    const {localInfo}=await import(require('node:url').pathToFileURL(path.join(pub,'../src/local-info.js')));
    const tokyo=await localInfo('Tokyo',async url=>url.includes('geocoding-api.')?
      Response.json({results:[{name:'Tokyo',latitude:35.68,longitude:139.69,timezone:'Asia/Tokyo'}]}):
      new Response('',{status:503}));
    await rail.locator('[data-bt-action=crm]').click();
    const contact=page.locator('.followup-panel');
    const city=contact.getByLabel('城市',{exact:true});
    const query=contact.getByRole('button',{name:/当地动态/});
    const zone=contact.locator('[data-chat-time-zone]');
    await city.fill('Paris');
    await query.click();
    await city.fill('Tokyo');
    await page.evaluate(()=>cityQueries[0].resolve({place:'Paris',tz:'Europe/Paris'}));
    const stale=await zone.inputValue();
    const staleLabel=await contact.locator('.followup-city').innerText();
    await query.click();
    await query.click();
    await page.evaluate(result=>cityQueries[2].resolve(result),tokyo);
    await contact.locator('.fc-place').filter({hasText:'Tokyo'}).waitFor();
    const views=await contact.locator('.followup-city a').allTextContents();
    await page.evaluate(()=>cityQueries[1].reject(Error('stale failure')));
    assert.deepEqual({
      destination,serviceTitle,retryHint,
      stale,staleLabel,zone:await zone.inputValue(),views,
      current:await contact.locator('.followup-city .fc-place').allTextContents(),
      staleSave:await page.evaluate(()=>savedCities.some(row=>row.city==='Tokyo' && row.timezone==='Europe/Paris'))
    },{
      destination:'要翻译的内容会发给谷歌（第三方服务）',serviceTitle:'要翻译的内容会发给谷歌（第三方服务）',
      retryHint:'同一通道重试成功\nopenai：模型没有翻译',
      stale:'',staleLabel:'',zone:'Asia/Tokyo',views:['查看实时实景 · 东京'],current:['📍 Tokyo'],staleSave:false
    });
    assert.match(report,/同一通道重试成功/);
    assert.doesNotMatch(report,/微软免费 → 谷歌免费|改走后备通道/);
    console.log('PASS Signal per-chat destinations, same-service retry, city change and local views');
    assert.deepEqual(errors,[]);
    await checkSignalWebSend(browser,'http://127.0.0.1:'+server.address().port);
  } finally { server.close(); server.closeAllConnections(); await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

// Load the complete packaged app and stop at the loopback bridge boundary.
// The real picker, input handlers, clock and send completion all share state.
async function checkSignalWebSend(browser,origin){
  const page=await browser.newPage();
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'signal-file-'));
  const sample=path.join(temp,'sample.txt');
  page.setDefaultTimeout(5000);
  const errors=[],requests=[],typing=[];
  const edits=[],editUrl=origin+'/api/conversations/b/messages/previous/edit';
  const conversations=['a','b'].map(id=>({id,title:'Thread '+id,isMe:true,type:'direct'}));
  page.on('pageerror',e=>errors.push(e.message));
  let pending;
  await page.route(origin+'/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    const [,id,action]=url.pathname.match(/^\/api\/conversations\/([ab])\/(\w+)$/)||[];
    let json={};
    if(url.pathname==='/api/events')return route.continue();
    if(url.pathname==='/api/status')json={status:'ready',desktop:{state:'online'}};
    if(url.pathname==='/api/conversations')json={conversations};
    if(url.pathname==='/api/workspace')json={account:'fixture'};
    if(action==='messages')json={conversation:conversations.find(c=>c.id===id),messages:id==='b'?[{
      id:'previous',conversationId:id,direction:'outgoing',text:'Earlier message',
      timestamp:Date.now()-1000,attachments:[],reactions:[]
    }]:[]};
    if(action==='typing'){typing.push([id,request.postDataJSON().isTyping]);json={ok:true};}
    if(request.url()===editUrl){
      edits.push(request.postDataJSON().text);
      json=pending?await pending.promise:{ok:true};
    }
    if(action==='send'){
      const body=request.postDataJSON();
      requests.push([id,body.expectedConversationId,body.text]);
      json=pending?await pending.promise:{ok:true,conversationId:id};
    }
    await route.fulfill({json});
  });
  try{
    await page.goto(origin+'/full');
    await page.waitForFunction(()=>{
      const state=window.BTSignalSync492?.snapshot();
      return state?.transport==='open' && state.status==='ready' && state.desktop==='online';
    });
    const scans=await page.evaluate(async()=>{
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      await frame();
      const list=document.getElementById('conversationList');
      let count=0;
      const original=document.querySelectorAll;
      document.querySelectorAll=function(selector){
        if(selector==='.conv-preview[data-peek-id]')count++;
        return original.call(this,selector);
      };
      try{
        for(let i=0;i<16;i++){
          const marker=document.createComment('row change');
          list.append(marker);marker.remove();
          await Promise.resolve();
        }
        await frame();
        return count;
      }finally{delete document.querySelectorAll;}
    });
    assert.equal(scans,1,'Signal list mutation bursts use one visible frame');
    const input=page.locator('#composerInput'),send=page.locator('#sendBtn'),trigger=page.locator('#replyClockBtn');
    const focused=element=>element.evaluate(n=>document.activeElement===n);
    const open=async id=>{
      const previous=await page.evaluate(()=>window.BTSignalSync492.snapshot().lastMessageReadAt);
      const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/conversations/'+id+'/messages');
      await page.locator('.conv').filter({hasText:'Thread '+id}).click();
      await (await response).finished();
      await page.waitForFunction(previous=>window.BTSignalSync492.snapshot().lastMessageReadAt>previous,previous);
    };
    const waitForResponses=n=>page.waitForFunction(n=>JSON.parse(sessionStorage.getItem('sb.recipientTrace.v1')||'[]')
      .filter(row=>row.event==='send-response').length===n,n);
    const waitForPulse=active=>page.waitForResponse(r=>r.url()===origin+'/api/conversations/a/typing' &&
      r.request().postDataJSON().isTyping===active);
    await open('a');
    await input.fill('Hi there');
    await input.evaluate(n=>n.setSelectionRange(3,8));
    await page.locator('#emojiBtn').click();
    await page.locator('#emojiPicker input').fill('😃');
    await page.locator('#emojiPicker button[aria-label="插入表情 😃"]').click();
    assert.equal(await input.inputValue(),'Hi 😃');
    assert(await focused(input));
    await trigger.click();
    await Promise.all([waitForPulse(true),page.locator('#bt-reply-clock').getByText('开始',{exact:true}).click()]);
    await page.waitForFunction(()=>document.querySelector('#replyClockBtn').ariaPressed==='true');
    await Promise.all([waitForPulse(false),input.press('Enter')]);
    await page.waitForFunction(()=>document.querySelector('#replyClockBtn').ariaPressed==='false');
    assert.deepEqual(requests,[['a','a','Hi 😃']]);
    assert(await focused(input),'Enter should retain composer focus');
    await page.keyboard.insertText('Next');
    assert.equal(await input.inputValue(),'Next');
    assert.deepEqual(typing,[['a',true],['a',false]]);
    console.log('PASS Signal packaged emoji picker, Enter, immediate follow-up typing and countdown shutdown');
    await send.click();
    await waitForResponses(2);
    assert(await focused(input),'Send click should return focus');
    assert.deepEqual(requests.at(-1),['a','a','Next']);
    const begin=async()=>{
      await trigger.click();
      await Promise.all([waitForPulse(true),page.locator('#bt-reply-clock').getByText('开始',{exact:true}).click()]);
      assert.equal(await trigger.getAttribute('aria-pressed'),'true');
    };
    await begin();
    pending=Promise.withResolvers();
    await input.fill('Still here');
    await Promise.all([page.waitForRequest(origin+'/api/conversations/a/send'),send.click()]);
    await Promise.all([waitForPulse(false),page.locator('#bt-reply-clock').getByText('关闭',{exact:true}).click()]);
    await begin();
    const search=page.locator('#search');
    await search.click();
    pending.resolve({ok:true,conversationId:'a'});
    await waitForResponses(3);
    assert(await focused(search),'late send completion must leave deliberate search focus alone');
    assert.equal(await trigger.getAttribute('aria-pressed'),'true','late confirmation stopped the next timer');
    assert.equal(requests.length,3,'a timer restart cannot replay the message');
    assert.deepEqual(requests.at(-1),['a','a','Still here']);
    console.log('PASS Signal button focus recovery and deliberate focus change during send');
    pending=Promise.withResolvers();
    await input.fill(' First draft\n');
    await Promise.all([page.waitForRequest(origin+'/api/conversations/a/send'),input.press('Enter')]);
    await input.fill('Second draft');
    await open('b');
    await input.fill('For B');
    pending.resolve({ok:false,error:'offline'});
    await waitForResponses(4);
    const recover=page.getByRole('button',{name:/恢复未确认草稿/});
    assert.equal(await input.inputValue(),'For B');
    assert.equal(await recover.count(),0);
    await open('a');
    await page.waitForFunction(()=>document.querySelector('#replyClockBtn').ariaPressed==='true');
    await Promise.all([waitForPulse(false),page.locator('#bt-reply-clock').getByText('关闭',{exact:true}).click()]);
    await recover.click();
    assert.equal(await input.inputValue(),'Second draft');
    await input.fill('');
    await recover.click();
    assert.equal(await input.inputValue(),' First draft\n');
    await open('b');
    assert.equal(await input.inputValue(),'For B');
    assert.equal(requests.length,4,'draft restoration must not send');
    console.log('PASS Signal late failure keeps two conversations and the next draft separate until manual recovery');
    pending=undefined;
    // Hold the actual file reader across edit/cancel and across both send
    // gestures. A real path gives Chromium a trusted change event. An in-memory
    // Playwright FilePayload dispatches a synthetic event instead.
    await page.evaluate(()=>{
      const read=FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL=function(file){
        if(!['sample.txt','手机截屏.png'].includes(file.name))return read.call(this,file);
        window.finishRead=()=>{delete window.finishRead;read.call(this,file);};
      };
    });
    const upload=page.locator('#fileInput'),tray=page.locator('#attachTray');
    const file={name:path.basename(sample),buffer:Buffer.from('demo')};
    fs.writeFileSync(sample,file.buffer);
    const choose=async()=>{
      await upload.setInputFiles(sample);
      await page.waitForFunction(()=>typeof window.finishRead==='function');
    };
    const toast=text=>page.locator('.toast.show').filter({hasText:text}).waitFor();
    await input.fill('');
    await choose();
    await input.press('ArrowUp');
    await page.locator('#editBanner').waitFor();
    assert.equal(await input.inputValue(),'Earlier message');
    await page.evaluate(()=>window.finishRead());
    await toast('附件已加入草稿');
    assert.equal(await tray.isVisible(),false);
    await upload.setInputFiles(sample);
    await toast('编辑消息只能修改文字');
    assert.equal(await page.evaluate(()=>typeof window.finishRead),'undefined');
    await input.press('Escape');
    await tray.getByText(file.name,{exact:true}).waitFor();
    assert.equal(await input.inputValue(),'');
    await tray.locator('.attach-prev-remove').click();
    await input.fill('Caption for my file');
    await choose();
    await input.press('Enter');
    await toast('正在读取附件');
    await send.click();
    assert.equal(requests.length,4,'caption cannot leave before its attachment');
    assert.equal(await input.inputValue(),'Caption for my file');
    await page.evaluate(()=>window.finishRead());
    await tray.getByText(file.name,{exact:true}).waitFor();
    const [posted]=await Promise.all([page.waitForRequest(origin+'/api/conversations/b/send'),input.press('Enter')]);
    await waitForResponses(5);
    assert.deepEqual(requests.slice(4),[['b','b','Caption for my file']]);
    assert.deepEqual(posted.postDataJSON().attachments.map(a=>[a.fileName,a.base64]),[[file.name,file.buffer.toString('base64')]]);
    assert.equal(await tray.isVisible(),false);
    assert.equal(await input.inputValue(),'');
    console.log('PASS Signal delayed file stays with its draft through editing and is sent once with its caption');
    await input.fill('Another caption');
    await upload.evaluate(node=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File(['synthetic'],'synthetic.txt',{type:'text/plain'}));
      node.files=transfer.files;
      node.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await tray.getByText('synthetic.txt',{exact:true}).waitFor();
    await input.press('Enter');
    await page.locator('.draft-status').filter({hasText:'附件或说明已变化'}).waitFor({state:'attached'});
    assert.equal(requests.length,5,'a synthetic change cannot authorize the previous caption');
    assert.equal(await input.inputValue(),'Another caption');
    console.log('PASS Signal synthetic file selection does not revalidate an existing caption');
    await tray.locator('.attach-prev-remove').click();
    await input.fill('');
    await input.press('ArrowUp');
    await page.locator('#editBanner').waitFor();
    await page.locator('#gifBtn').click();
    await toast('请先结束消息编辑');
    assert.equal(await page.locator('.gif-overlay').count(),0);
    await page.locator('#bt-rail [data-bt-action=more]').click();
    await page.locator('#bt-more-tools').getByText('18禁',{exact:true}).click();
    assert.equal(await page.locator('.gif-overlay').count(),0);
    assert.equal(await input.inputValue(),'Earlier message');
    await input.fill('First revision');
    pending=Promise.withResolvers();
    await Promise.all([page.waitForRequest(editUrl),input.press('Enter')]);
    await input.fill('Earlier message');
    pending.resolve({ok:true});
    await toast('新的修改已保留');
    pending=undefined;
    assert.equal(await input.inputValue(),'Earlier message');
    assert.equal(await page.locator('#editBanner').isVisible(),true);
    await Promise.all([page.waitForRequest(editUrl),send.click()]);
    await page.locator('#editBanner').waitFor({state:'hidden'});
    assert.deepEqual(edits,['First revision','Earlier message']);
    assert.equal(await input.inputValue(),'');
    assert.equal(requests.length,5,'an edit cannot turn into a new message');
    console.log('PASS Signal delayed edit receipt keeps a newer edit, including reverting to the original');
    await input.press('ArrowUp');
    await page.locator('#editBanner').waitFor();
    await input.fill('Retry this edit');
    pending=Promise.withResolvers();
    await Promise.all([page.waitForRequest(editUrl),send.click()]);
    pending.resolve({ok:false,error:'offline'});
    await toast('编辑失败');
    pending=undefined;
    assert.equal(await input.inputValue(),'Retry this edit');
    await Promise.all([page.waitForRequest(editUrl),input.press('Enter')]);
    await page.locator('#editBanner').waitFor({state:'hidden'});
    assert.deepEqual(edits,['First revision','Earlier message','Retry this edit','Retry this edit']);
    assert.equal(requests.length,5);
    console.log('PASS Signal failed edit retry requires a new gesture and cannot send a GIF from the editor');

    const originalImage=await page.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=360;canvas.height=640;
      return canvas.toDataURL().split(',')[1];
    });
    await upload.setInputFiles({name:'before.png',mimeType:'image/png',buffer:Buffer.from(originalImage,'base64')});
    await tray.locator('.attach-prev-edit').click();
    await page.getByRole('button',{name:'苹果截屏'}).click();
    await page.getByRole('dialog',{name:'手机截屏'}).getByText('插入聊天框').click();
    await page.waitForFunction(()=>typeof window.finishRead==='function');
    await input.press('Enter');
    await toast('正在读取附件');
    await send.click();
    assert.equal(requests.length,5,'do not send the original while the edited image is still encoding');
    await page.evaluate(()=>window.finishRead());
    await tray.getByText('手机截屏.png',{exact:true}).waitFor();
    const [imagePost]=await Promise.all([page.waitForRequest(origin+'/api/conversations/b/send'),send.click()]);
    await waitForResponses(6);
    const images=imagePost.postDataJSON().attachments;
    assert.equal(images.length,1);
    assert.ok(images[0].base64 && images[0].base64!==originalImage,'only the newly encoded image can leave');
    assert.deepEqual(requests.slice(5),[['b','b','']]);
    console.log('PASS Signal native image editor blocks both sends during encoding and releases the edited image once');
    assert.deepEqual(errors,[]);
  }catch(error){
    console.error('Signal full app',errors,requests,typing,await page.evaluate(()=>[document.activeElement?.id,window.BTSignalSync492?.snapshot(),sessionStorage.getItem('sb.recipientTrace.v1')]));
    throw error;
  }finally{
    pending?.resolve({ok:false});
    await page.close();
    fs.rmSync(sample,{force:true});
    fs.rmdirSync(temp);
  }
}
