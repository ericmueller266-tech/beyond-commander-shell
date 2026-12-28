'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {attach,store}=require('./inject-host.cjs');
const {fixture,mountEditor}=require('./sites-send-safety.cjs');

// Use browser MutationRecords, including the interval before the observer callback.
async function membership(page){
  const code=fs.readFileSync(path.join(process.argv[2],'../contentscript/wbx-translate.js'),'utf8');
  const end=code.indexOf('const composerAdapter = createBTComposerAdapter(messageRules);');
  const start=code.lastIndexOf('function resolveAdapter()',end);
  assert(start>=0 && end>start);
  await page.setContent('<main><footer><textarea placeholder="Message"></textarea></footer></main>');
  const result=await page.evaluate(source=>{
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
    return ok;
  },code.slice(start,end));
  assert.deepEqual(result,result.map(()=>true),'live editor and blocking dialog identity');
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

(async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({offline:true});
    await membership(page);
    await page.close();
    await history(browser);
    console.log('PASS live composer candidates and detached history cleanup');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
