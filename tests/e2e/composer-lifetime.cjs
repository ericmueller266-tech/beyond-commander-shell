'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {attach,store,hooks}=require('./inject-host.cjs');
const {fixture,mountEditor}=require('./sites-send-safety.cjs');

// Use browser MutationRecords, including the interval before the observer callback.
async function membership(page){
  const code=fs.readFileSync(path.join(process.argv[2],'../contentscript/wbx-translate.js'),'utf8');
  const end=code.indexOf('const composerAdapter = createBTComposerAdapter(messageRules);');
  const start=code.lastIndexOf('function resolveAdapter()',end);
  assert(start>=0 && end>start);
  await page.setContent('<main><footer><textarea placeholder="Message"></textarea></footer></main>');
  const result=await page.evaluate(async source=>{
    const adapter=new Function('location',source+'\nreturn createBTComposerAdapter(messageRules);')(
      new URL('https://www.messenger.com/t/123'));
    let queries=0;
    const query=document.querySelectorAll.bind(document);
    document.querySelectorAll=s=>{queries++; return query(s);};
    const field=document.querySelector('textarea');
    const current=()=>adapter.editors()[0];
    const dialog=()=>adapter.dialogs()[0];
    const ok=[current()===field,!dialog()];
    const initial=queries;
    ok.push(current()===field,!dialog(),queries===initial);
    const footer=field.parentElement;
    let boxes=0;
    const rects=field.getClientRects.bind(field);
    field.getClientRects=()=>{boxes++;return rects();};
    const check=Object.getOwnPropertyDescriptor(Element.prototype,'checkVisibility');
    try{
      for(const fast of [true,false]){
        if(!fast)delete Element.prototype.checkVisibility;
        boxes=0;
        for(let i=0;i<20;i++)ok.push(current()===field);
        ok.push(fast?boxes===0:boxes>=20);
        // Parent styles and accessibility can change without remounting.
        for(const [key,value] of [['visibility','hidden'],['display','none']]){
          footer.style[key]=value;
          ok.push(!current());
          footer.style[key]='';
          ok.push(current()===field);
        }
        for(const name of ['inert','aria-hidden']){
          footer.setAttribute(name,'true');
          ok.push(!current());
          footer.removeAttribute(name);
          ok.push(current()===field);
        }
      }
    }finally{
      Object.defineProperty(Element.prototype,'checkVisibility',check);
      delete field.getClientRects;
    }
    for(let i=0;i<40;i++){
      field.textContent='draft '+i;
      ok.push(current()===field,!dialog(),queries===initial);
    }
    field.textContent='';
    await Promise.resolve();
    ok.push(current()===field,!dialog(),queries===initial);
    // Scrolling a virtual list changes many rows during a single send.
    // A real input or popup inside a replacement row must still count immediately.
    const history=document.createElement('div');
    document.querySelector('main').prepend(history);
    history.innerHTML='<div>row</div>'.repeat(700);
    current();dialog();
    const before=queries;
    for(let i=0;i<40;i++){
      const row=document.createElement('div');
      row.innerHTML='<span>new row</span>';
      history.firstChild.replaceWith(row);
      row.className='highlight';
      row.setAttribute('role','listitem');
      if(i%2)await Promise.resolve();
      ok.push(current()===field,!dialog());
    }
    const extra=queries-before;
    const nested=document.createElement('div');
    nested.innerHTML='<section><div role="dialog"><textarea placeholder="Message"></textarea></div></section>';
    history.append(nested);
    const popup=nested.querySelector('[role=dialog]'),inner=nested.querySelector('textarea');
    ok.push(dialog()===popup,adapter.editors().includes(inner));
    nested.remove();
    nested.replaceChildren();
    ok.push(!dialog(),current()===field,adapter.editors().length===1);
    history.remove();
    field.readOnly=true;
    ok.push(!current());
    field.readOnly=false;
    field.hidden=true;
    ok.push(!current());
    const next=document.createElement('input');
    next.placeholder='Message';
    field.replaceWith(next);
    ok.push(current()===next);
    next.type='search';
    ok.push(!current());
    next.type='text';
    ok.push(current()===next);
    for (const label of ['Search','Verification code','Phone number','Recipient']) {
      next.placeholder=label;
      ok.push(!current());
      next.placeholder='Message';
      ok.push(current()===next);
    }
    const modal=document.createElement('div');
    document.body.append(modal);
    ok.push(!dialog());
    modal.setAttribute('role','dialog');
    ok.push(dialog()===modal);
    modal.removeAttribute('role');
    ok.push(!dialog());
    modal.className='gif-overlay';
    ok.push(dialog()===modal);
    modal.remove();
    ok.push(!dialog());
    const send=document.createElement('button');
    send.ariaLabel='Send';
    send.innerHTML='<svg width="24" height="24"><path/></svg>';
    next.after(send);
    const find=send.querySelectorAll.bind(send);
    let scans=0;
    send.querySelectorAll=s=>{if(s.includes('svg title'))scans++;return find(s);};
    ok.push(adapter.buttonFor(next)===send,scans===1);
    send.ariaLabel='Send a like';
    ok.push(!adapter.buttonFor(next));
    send.ariaLabel='Send';
    send.disabled=true;
    ok.push(!adapter.buttonFor(next));
    send.disabled=false;
    const replacement=send.cloneNode(true);
    send.replaceWith(replacement);
    ok.push(adapter.buttonFor(next)===replacement,adapter.route(replacement.querySelector('path'))?.editor===next);
    const other=next.cloneNode();
    next.after(other);
    other.focus();
    ok.push(adapter.findComposer(null,next)===other,adapter.findComposer(next,other)===next);
    other.readOnly=true;
    ok.push(adapter.findComposer(other,other)===next);
    next.hidden=true;
    ok.push(!adapter.findComposer(other,next));
    return {ok,extra};
  },code.slice(start,end));
  assert.deepEqual(result.ok,result.ok.map(()=>true),'live editor and blocking dialog identity');
  assert.equal(result.extra,0,'unrelated virtual rows must not rescan the document for fields and dialogs');
  const platforms=await page.evaluate(source=>{
    const adapterFor=new Function('location',source+'\nreturn createBTComposerAdapter(messageRules);');
    const ok=[];
    for(const [url,markup] of [
      ['https://usc1.badoo.com/pt/messages/123','<form class="csms-chat-composer-frame"><textarea class="csms-chat-controls-base-input-message__field"></textarea></form>'],
      ['https://web.telegram.org/a/','<main id="MiddleColumn"><section class="Composer"><div role="textbox" contenteditable="true" data-testid="message-input">hi</div></section></main>'],
      ['https://web.telegram.org/k/','<main class="chat active"><section class="chat-input-main"><div role="textbox" contenteditable="true" data-chat-input-editor="tiptap" class="input-message-input">hi</div></section></main>']
    ]){
      document.body.innerHTML=markup;
      const field=document.querySelector('textarea,[contenteditable]'), parent=field.parentElement;
      const adapter=adapterFor(new URL(url));
      const query=document.querySelectorAll.bind(document);
      let scans=0;
      document.querySelectorAll=selector=>{scans++;return query(selector);};
      try{
        for(let i=0;i<50;i++)ok.push(adapter.editors()[0]===field);
        ok.push(scans===1);
        const cls=parent.className;
        parent.className='inactive';
        ok.push(adapter.editors().length===0);
        parent.className=cls;
        ok.push(adapter.editors()[0]===field,scans===1);
        const replacement=field.cloneNode(true);
        field.replaceWith(replacement);
        ok.push(adapter.editors()[0]===replacement,scans===2);
        const file=document.createElement('input');
        file.type='file';
        const button=document.createElement('button');
        button.append(document.createElement('img'),file);
        parent.append(button);
        const list=parent.querySelectorAll.bind(parent);
        let previews=0;
        parent.querySelectorAll=s=>{previews++;return list(s);};
        for(let i=0;i<50;i++)ok.push(!adapter.hasPreview(parent));
        ok.push(previews===1);
        const transfer=new DataTransfer();
        transfer.items.add(new File(['test'],'file.png',{type:'image/png'}));
        file.files=transfer.files;
        ok.push(adapter.hasPreview(parent));
        file.value='';
        ok.push(!adapter.hasPreview(parent),previews===1);
        const picture=document.createElement('img');
        parent.append(picture);
        ok.push(adapter.hasPreview(parent));
        picture.dataset.emoji='true';
        ok.push(!adapter.hasPreview(parent));
        picture.remove();
        const container=document.createElement('div'),item=document.createElement('input');
        container.append(item);parent.append(container);
        for(const [name,value] of [['class','Attachment'],['role','img'],['data-testid','attachment-preview'],['data-icon','ptt-stop']]){
          item.setAttribute(name,value);
          ok.push(adapter.hasPreview(parent));
          container.dataset.trOwned='1';
          ok.push(!adapter.hasPreview(parent));
          delete container.dataset.trOwned;
          ok.push(adapter.hasPreview(parent));
          item.removeAttribute(name);
          ok.push(!adapter.hasPreview(parent));
        }
        // Reading the same DataTransfer.files again can repopulate the first
        // input's live FileList, even after its value was cleared.
        const second=new DataTransfer();
        second.items.add(new File(['second'],'second.png',{type:'image/png'}));
        item.type='file';item.files=second.files;
        ok.push(file.files.length===0,item.files.length===1,adapter.hasPreview(parent));
        item.remove();
        ok.push(file.files.length===0,!adapter.hasPreview(parent));
        container.append(item);
        file.files=second.files;
        item.remove();
        ok.push(file.files.length===1,adapter.hasPreview(parent));
        file.value='';
        ok.push(!adapter.hasPreview(parent));
        delete parent.querySelectorAll;
      }finally{document.querySelectorAll=query;}
    }
    return ok;
  },code.slice(start,end));
  assert.deepEqual(platforms,platforms.map(()=>true),'reuse field candidates but reread platform owner and current files');
  const history=await page.evaluate(async source=>{
    const select=new Function('location','$$',source+'\nreturn messageElements;')(
      new URL('https://voice.google.com/u/0/messages'),(s,root)=>[...root.querySelectorAll(s)]);
    const parent=document.createElement('section'),list=document.createElement('article');
    parent.append(list);document.body.append(parent);
    list.innerHTML='<span dir="auto">before</span><div></div>';
    const read=()=>Array.from(select(list),el=>el.textContent);
    const result=[read()];
    parent.setAttribute('role','row');
    result.push(read());
    const row=list.firstElementChild, previous=select(list);
    row.firstChild.data='中文';
    await Promise.resolve();
    result.push(select(list)===previous,read());
    row.removeAttribute('dir');
    list.lastElementChild.className='msg-text';
    result.push(read());
    list.innerHTML='<div dir="auto">replacement</div>';
    result.push(read());
    list.replaceChildren();
    await Promise.resolve();
    result.push(read());
    return result;
  },code.slice(start,end));
  assert.deepEqual(history,[[],['before'],true,['中文'],[''],['replacement'],[]],
    'scroll reuses selector results, never text or rows from a recycled history');
  const reused=await page.evaluate(async source=>{
    const {select,check}=new Function('location',source+'\nreturn {select:messageElements,check:mayNeedWarning};')(
      new URL('https://www.instagram.com/direct/t/123/'));
    const box=document.createElement('section');
    box.innerHTML='<span dir="auto">Hi</span>'+'<div>History</div>'.repeat(700);
    document.body.append(box);
    const first=box.firstElementChild;
    const values=[select(box).length,check(box)];
    box.dataset.pagelet='IGDMessagesList';
    const index=select(box);
    first.textContent='新';
    values.push(index.length,index===select(box),check(box));
    first.firstChild.data='Hi';
    values.push(check(box));
    delete box.dataset.pagelet;
    values.push(select(box).length);
    box.dataset.messageId='42';
    values.push(select(box).length);
    const img=document.createElement('img');
    first.append(img);
    values.push(check(box));
    img.alt='表情';
    values.push(check(box));
    img.remove();
    values.push(check(box));
    first.textContent='𠀀';
    await Promise.resolve();
    values.push(check(box));
    return values;
  },code.slice(start,end));
  assert.deepEqual(reused,[0,false,1,true,true,false,0,1,false,true,false,true],
    'history selector dependencies and same-turn Han, emoji and recycled rows');
}

async function history(browser){
  const page=await browser.newPage({serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const site='www.messenger.com/t/123';
  await page.route('**/*',route=>route.request().isNavigationRequest()?
    route.fulfill({contentType:'text/html',body:fixture(site,true)}):route.abort());
  store['gm:translate:chat-tr-all-v3:https://www.messenger.com']={bubble:'off',draft:'edge',reverse:'off',
    lang:'en',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
  const session=await page.context().newCDPSession(page);
  await session.send('Page.enable');
  await session.send('Page.addScriptToEvaluateOnNewDocument',{worldName:'bt_patch',source:`
    Object.defineProperty(document,'hidden',{get:()=>document.documentElement?.hasAttribute('data-background')});
    globalThis.IntersectionObserver=class extends IntersectionObserver {
      observe(el){super.observe(el);if(el.dataset.probe)el.dataset.watched='yes';}
      unobserve(el){super.unobserve(el);if(el.dataset.probe)el.dataset.watched='no';}
    };`});
  await attach(session,[]);
  await page.goto('https://'+site);
  await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
  await page.locator('#entry').evaluate(mountEditor,'lexical');
  await page.locator('#conversation-message-list').evaluate(list=>{
    window.probes=Array.from({length:40},(_,i)=>{
      const el=document.createElement('div');
      el.className='msg-text';
      el.dataset.probe='history';
      el.textContent='Synthetic message '+i;
      list.append(el);
      return el;
    });
  });
  await page.waitForFunction(()=>probes.every(el=>el.dataset.watched==='yes'));
  await page.evaluate(()=>{
    document.documentElement.setAttribute('data-background','');
    const list=probes[0].parentElement;
    list.replaceChildren(probes[0]);
  });
  await page.waitForFunction(()=>probes.slice(1).every(el=>el.dataset.watched==='no'),null,{timeout:5000});
  assert.equal(await page.evaluate(()=>probes[0].dataset.watched),'yes');
  await page.evaluate(()=>{
    document.documentElement.removeAttribute('data-background');
    probes[0].parentElement.append(probes[1]);
  });
  await page.waitForFunction(()=>probes[1].dataset.watched==='yes');
  assert.deepEqual(errors,[]);
}

// A virtual list can remove just the original and leave the sibling that
// owns the translation buttons mounted. No foreground scan follows.
async function orphanHistory(browser){
  const page=await browser.newPage({serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    const site='www.messenger.com/t/123', key='gm:translate:chat-tr-all-v3:https://www.messenger.com';
    await page.route('**/*',r=>r.request().isNavigationRequest()
      ?r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
    store[key]={...store[key],bubble:'edge',persistCache:false};
    hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'测试译文',to:'zh-Hans'}]}])).toString('base64')});
    const session=await page.context().newCDPSession(page);
    await session.send('Page.enable');
    await session.send('Page.addScriptToEvaluateOnNewDocument',{worldName:'bt_patch',source:
      "Object.defineProperty(document,'hidden',{get:()=>document.documentElement?.hasAttribute('data-background')})"});
    await attach(session,[]);
    await page.goto('https://'+site);
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    await page.locator('#entry').evaluate(mountEditor,'lexical');
    await page.locator('#conversation-message-list').evaluate(list=>{
      list.dataset.scope='messages_table';
      list.innerHTML=['A','B'].map(id=>'<div role="row" data-message-id="'+id+'"><div class="msg-text" dir="auto">Synthetic message '+id+'</div></div>').join('');
    });
    await page.waitForFunction(()=>['A','B'].every(id=>
      document.querySelector('[data-message-id="'+id+'"] .msg-text + .ct-row')));
    await page.evaluate(()=>{
      const [a,b]=document.querySelectorAll('[data-message-id] .msg-text');
      window.removedSource=a;
      window.removedTranslation=a.nextElementSibling;
      window.movedTranslation=b.nextElementSibling;
      document.documentElement.setAttribute('data-background','');
      a.remove();
      b.parentElement.parentElement.prepend(b.parentElement);
    });
    try{
      await page.waitForFunction(()=>!removedTranslation.isConnected,null,{timeout:5000});
    }catch(error){
      const retained=await page.evaluate(()=>Number(removedTranslation.isConnected));
      console.log('::notice title=Hidden history::orphan rows retained='+retained);
      throw error;
    }
    assert.equal(await page.evaluate(()=>movedTranslation.isConnected),true,'same-document move keeps the other row');
    await page.evaluate(()=>{
      document.documentElement.removeAttribute('data-background');
      document.querySelector('[data-message-id="A"]').append(removedSource);
    });
    await page.waitForFunction(()=>removedSource.nextElementSibling?.matches('.ct-row'));
    assert.equal(await page.locator('[data-message-id="A"] .ct-row').count(),1);
    assert.deepEqual(errors,[]);
    console.log('::notice title=Hidden history::orphan rows retained=0, move and remount passed');
  }finally{
    delete hooks.fetch;
    await page.close();
  }
}

// Track observer ownership independently of GC timing and the test's own DOM handles.
async function removedFooter(browser){
  const page=await browser.newPage({serviceWorkers:'block'});
  try{
    const site='www.messenger.com/t/123';
    await page.route('**/*',r=>r.request().isNavigationRequest()?
      r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
    const key='gm:translate:chat-tr-all-v3:https://www.messenger.com';
    store[key]={...store[key],draft:'edge',reverse:'off',bubble:'off',lang:'en'};
    const session=await page.context().newCDPSession(page);
    await session.send('Page.enable');
    await session.send('Page.addScriptToEvaluateOnNewDocument',{worldName:'bt_patch',source:`
      globalThis.ResizeObserver=class extends ResizeObserver {
        track=new Set();
        observe(el,...options){
          super.observe(el,...options);
          if(el.id==='entry'&&!this.track.has(el)){
            this.track.add(el);
            el.dataset.watches=String(Number(el.dataset.watches||0)+1);
          }
        }
        unobserve(el){
          super.unobserve(el);
          if(this.track.delete(el))el.dataset.watches=String(Number(el.dataset.watches)-1);
        }
        disconnect(){for(const el of this.track)this.unobserve(el);super.disconnect();}
      };`});
    await attach(session,[]);
    await page.goto('https://'+site);
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    await page.locator('#entry').evaluate(mountEditor,'lexical');
    const ui=await require('../fixtures/safe-panel.cjs')(page,session);
    await ui.until(s=>s.field.clickable);
    await ui.fill('field','Preserve draft');
    await page.waitForFunction(()=>Number(document.querySelector('#entry').dataset.watches)>=2);
    await page.evaluate(()=>{
      window.oldFooter=document.querySelector('footer');
      oldFooter.remove();
      dispatchEvent(new Event('resize'));
    });
    await ui.until(s=>!s.field.visible);
    const retained=await page.evaluate(()=>Number(oldFooter.querySelector('#entry').dataset.watches));
    console.log('::notice::detached editor observer count='+retained);
    assert.equal(retained,0,'removed toolbar retains a composer observer');
    await page.evaluate(()=>{
      document.querySelector('main').append(oldFooter);
      dispatchEvent(new Event('resize'));
    });
    await ui.until(s=>s.field.visible && s.field.clickable);
    await page.waitForFunction(()=>Number(document.querySelector('#entry').dataset.watches)>=2);
    assert.deepEqual(await page.evaluate(()=>sent),[]);
  }finally{await page.close();}
}

// Identical platform and recipient keys in two documents must not share
// drafts, focus ownership or permission to submit a translated result.
async function independentComposers(browser){
  const site='www.messenger.com/t/123',key='gm:translate:chat-tr-all-v3:https://www.messenger.com';
  const saved=store[key],previous=hooks.fetch,context=await browser.newContext({serviceWorkers:'block'});
  const errors=[];
  try{
    store[key]={bubble:'off',draft:'edge',reverse:'off',lang:'en',sendMode:'quick',livePreview:false,
      btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'Approved text',to:'en'}]}])).toString('base64')});
    await context.route('**/*',r=>r.request().isNavigationRequest()
      ?r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
    async function tab(){
      const page=await context.newPage();
      page.on('pageerror',e=>errors.push(e.message));
      const session=await context.newCDPSession(page);
      await attach(session,[]);
      await page.goto('https://'+site);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await page.locator('#entry').evaluate(mountEditor,'lexical');
      const ui=await require('../fixtures/safe-panel.cjs')(page,session);
      await ui.until(s=>s.field.visible && s.field.clickable);
      return {page,ui};
    }
    const a=await tab();
    const original='第一行\n第二行 🥹';
    await a.ui.fill('field',original);
    const b=await tab();
    await b.ui.fill('field','Second tab');
    await b.ui.click('send');
    await b.ui.until(s=>s.field.value==='' && !s.field.busy);
    assert.deepEqual(await b.page.evaluate(()=>sent),[['click','Second tab']]);
    await a.page.bringToFront();
    await a.ui.until(s=>s.field.value===original && s.field.clickable);
    await a.ui.click('field');
    await a.page.keyboard.press('Enter');
    await a.ui.until(s=>s.field.value==='Approved text' && !s.field.busy);
    assert.deepEqual(await a.page.evaluate(()=>[sent,draft]),[[],'']);
    await a.ui.click('field');
    await a.page.keyboard.press('Enter');
    await a.ui.until(s=>s.field.value==='' && !s.field.busy);
    assert.deepEqual(await a.page.evaluate(()=>sent),[['click','Approved text']]);
    assert.deepEqual(await b.page.evaluate(()=>sent),[['click','Second tab']]);
    assert.deepEqual(errors,[]);
    console.log('PASS two same-chat tabs, multiline original blocked and explicit translation confirmed');
  }finally{
    await context.close();
    if(previous)hooks.fetch=previous;else delete hooks.fetch;
    if(saved)store[key]=saved;else delete store[key];
  }
}

// A translated Voice draft also watches the absence of pending uploads.
// Parking the text must not keep the previous input row or its FileList alive.
async function parkedReviews(browser){
  const site='https://voice.google.com',key='gm:translate:chat-tr-all-v3:'+site;
  const original=store[key],fetch=hooks.fetch,errors=[];
  const page=await browser.newPage({serviceWorkers:'block'});
  page.on('pageerror',error=>errors.push(error.message));
  try{
    store[key]={draft:'edge',lang:'en',sendMode:'quick',livePreview:false,reverse:'off',bubble:'off',
      btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'Reviewed',to:'en'}]}])).toString('base64')});
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
      '<!doctype html><main data-conversation-id="0"><div class="message-entry-container"><gv-message-entry>'+
      '<textarea placeholder="Message" style="width:380px;height:40px"></textarea>'+
      '<button aria-label="Send">Send</button></gv-message-entry></div></main>'}):r.abort());
    const session=await page.context().newCDPSession(page);
    await attach(session,[]);
    await page.goto(site+'/u/0/messages?itemId=synthetic');
    const ui=await require('../fixtures/safe-panel.cjs')(page,session);
    await page.evaluate(()=>{
      window.detached=[];
      window.sent=[];
      document.addEventListener('click',e=>{if(e.target.matches('button[aria-label=Send]'))sent.push('click');});
      window.visit=id=>{
        const row=document.querySelector('.message-entry-container');
        row.fixtureId=id;
        detached.push(new WeakRef(row));
        document.querySelector('main').dataset.conversationId=String(id);
        row.replaceWith(row.cloneNode(true));
        dispatchEvent(new Event('resize'));
      };
    });
    for(let id=0;id<8;id++){
      await ui.until(s=>s.field.clickable && !s.field.value);
      await ui.fill('field','测试翻译');
      await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value==='Reviewed' && !s.field.busy);
      await page.evaluate(next=>visit(next),id+1);
    }
    await ui.until(s=>s.field.clickable && !s.field.value);
    await session.send('HeapProfiler.collectGarbage');
    const retained=await page.evaluate(()=>detached.filter(ref=>ref.deref()).length);
    console.log('::notice title=Parked Voice reviews::detached rows retained='+retained+'/8');
    await page.evaluate(()=>visit(0));
    await ui.until(s=>s.field.value==='Reviewed');
    await ui.click('field');
    await page.keyboard.press('Enter');
    await ui.until(s=>s.field.value==='测试翻译' && s.status.value.includes('附件已变化'));
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    assert.deepEqual(errors,[]);
    assert.equal(retained,0,'parked text must not retain detached composers');
  }finally{
    await page.close();
    if(fetch)hooks.fetch=fetch;else delete hooks.fetch;
    if(original)store[key]=original;else delete store[key];
  }
}

// The library is data, but a closed tool's last list and its handlers can be discarded.
async function closedToolbox(browser){
  const page=await browser.newPage({serviceWorkers:'block'});
  const key='gm:translate:chat-tr-all-v3:https://www.messenger.com';
  const original=store[key], errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  try{
    const site='www.messenger.com/t/123';
    await page.route('**/*',r=>r.request().isNavigationRequest()?
      r.fulfill({contentType:'text/html',body:fixture(site,true)}):r.abort());
    const terms=Array.from({length:300},(_,i)=>({id:'term'+i,source:'Term '+i,target:'Value '+i,language:'en'}));
    store[key]={...original,bubble:'off',draft:'edge',reverse:'off',lang:'en',
      productivity:{version:1,phrases:[{id:"phrase",title:"Example",body:"Synthetic reply"}],terms,autoReview:false}};
    const session=await page.context().newCDPSession(page);
    await attach(session,[]);
    await page.goto('https://'+site);
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    await page.locator('#entry').evaluate(mountEditor,'lexical');
    const ui=await require('../fixtures/safe-panel.cjs')(page,session);
    await ui.until(s=>s.field.clickable);
    await ui.fill('field','Keep this draft');
    await page.locator('#bt-rail [data-bt-action="more"]').click();
    await page.getByRole('button',{name:'固定术语',exact:true}).click();
    const toggle=page.locator('#bt-rail [data-bt-action="tools"]');
    const box=page.locator('#bt-translation-productivity');
    const body=box.locator('.bp-body');
    const samples=[];
    for(const way of ['escape','button','insert']){
      await toggle.click();
      await box.waitFor({state:'visible'});
      const count=await body.locator('.bp-card').count();
      const before=await body.locator('*').count();
      console.log('::notice::tool '+way+' list='+count+' open='+before);
      assert.equal(count,300,'reopening should render the complete library');
      assert.equal(await body.getByText('Term 299 → Value 299',{exact:true}).count(),1);
      if(way==='escape')await page.keyboard.press('Escape');
      else if(way==='button')await box.locator('.bp-head button').click();
      else {
        await box.getByRole('button',{name:'常用回复',exact:true}).click();
        await body.getByRole('button',{name:'填入草稿',exact:true}).click();
      }
      await box.waitFor({state:'hidden'});
      if(way!=='insert')assert.ok(await toggle.evaluate(b=>document.activeElement===b),'restore toolbox focus');
      if(way!=='insert')await ui.until(s=>s.field.value==='Keep this draft');
      samples.push(await body.locator('*').count());
    }
    console.log('::notice::closed toolbox child counts='+samples.join(','));
    assert.deepEqual(samples,[0,0,0],'closed toolbox retained a rendered library');
    await ui.until(s=>s.field.value==='Keep this draft\nSynthetic reply' && s.field.focused);
    // Closing one modal must not allow appending through a different active dialog.
    await toggle.click();
    await box.getByRole('button',{name:'常用回复',exact:true}).click();
    await page.evaluate(()=>{
      const overlay=document.createElement('div');
      overlay.id='second-dialog';
      overlay.setAttribute('role','dialog');
      overlay.textContent='Synthetic blocker';
      document.body.append(overlay);
    });
    await body.getByRole('button',{name:'填入草稿',exact:true}).click();
    await box.waitFor({state:'hidden'});
    await page.locator('#ct-toast').filter({hasText:'安全框未接管'}).waitFor({state:'visible'});
    await page.evaluate(()=>{
      document.getElementById('second-dialog').remove();
      dispatchEvent(new Event('resize'));
    });
    await ui.until(s=>s.field.clickable && s.field.visible);
    assert.equal((await ui.snapshot()).field.value,'Keep this draft\nSynthetic reply','unrelated modal must keep the draft unchanged');
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    assert.deepEqual(errors,[]);
  }finally{
    store[key]=original;
    await page.close();
  }
}

(async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({offline:true});
    await membership(page);
    await page.close();
    await history(browser);
    await orphanHistory(browser);
    await removedFooter(browser);
    await independentComposers(browser);
    await parkedReviews(browser);
    await closedToolbox(browser);
    console.log('PASS live composer candidates and detached history cleanup');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
