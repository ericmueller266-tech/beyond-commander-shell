// Chromium 设备像素比只验证网页渲染，Windows 跨显示器 DPI 切换由原生窗口验收。
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const {attach,store,hooks}=require('./inject-host.cjs');
const path=require('node:path');

// Control the idle deadline without stalling a real renderer or relying on a timer race.
{
  const source=require('node:fs').readFileSync(path.join(process.argv[2],'../contentscript/wbx-translate.js'),'utf8');
  const start=source.indexOf('let pictographsRequested=false;');
  const end=source.indexOf('async function loadComposerPictographs',start);
  assert(start>=0 && end>start);
  let probes=0,loads=0,seq=0;
  const tasks=new Map();
  const create=new Function('requestIdleCallback','cancelIdleCallback','OffscreenCanvas','loadComposerPictographs',
    source.slice(start,end)+'\nreturn composerGlyphCheck;')(
    (fn,opts)=>{assert.equal(opts.timeout,80);tasks.set(++seq,fn);return seq;},id=>tasks.delete(id),
    class { constructor(){probes++;throw Error('no canvas');} },()=>loads++);
  const field={isConnected:true,value:'😁'};
  const check=create(field,()=>{});
  check.update();check.update();
  assert.equal(seq,1);
  assert.equal(probes,0);
  field.value='';
  const first=tasks.get(1);tasks.delete(1);first();
  assert.equal(probes,0,'never measure a cleared draft');
  field.value='😁';
  check.update();check.cancel();
  assert.equal(tasks.size,0,'dispose releases scheduled work');
  check.update();
  field.value='🫨';check.update();
  assert.equal(loads,1);
  assert.equal(tasks.size,0,'new emoji immediately supersedes pending coverage checks');

  let now=0,pending,measures=0,fallbacks=0;
  const queued=[];
  const timed=new Function('performance','requestIdleCallback','cancelIdleCallback','OffscreenCanvas','loadComposerPictographs',
    source.slice(start,end)+'\nreturn composerGlyphCheck;')(
    {now:()=>now},(fn,{timeout})=>{pending=fn;return queued.push(timeout);},()=>{pending=null;},
    class { constructor(){measures++;throw Error('no canvas');} },()=>fallbacks++);
  field.value='😁';
  const busy=timed(field,()=>{});
  const short={didTimeout:false,timeRemaining:()=>1};
  busy.update();
  now=30;pending(short);
  field.value='😄';busy.update();
  now=74;pending(short);
  assert.deepEqual(queued,[80,50,6]);
  assert.equal(measures,0,'a short idle slice must leave time for input');
  now=80;pending(short);
  assert.equal(measures,1,'continuous activity cannot starve font fallback');
  assert.equal(fallbacks,1);
  assert.equal(queued.length,3);
}

// Only count changes to the stable attributes inside the closed composer.
async function stableAttributes(session){
  const {root}=await session.send('DOM.getDocument');
  const {nodeId}=await session.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#bt-safe-composer'});
  const {node}=await session.send('DOM.describeNode',{nodeId,pierce:true});
  const {object}=await session.send('DOM.resolveNode',{backendNodeId:node.shadowRoots[0].backendNodeId});
  try{
    const {result,exceptionDetails}=await session.send('Runtime.callFunctionOn',{
      objectId:object.objectId,awaitPromise:true,returnByValue:true,
      functionDeclaration:`async function(){
        const paint=async()=>{
          window.dispatchEvent(new Event('resize'));
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        };
        await paint();
        let changes=0;
        const observer=new MutationObserver(list=>changes+=list.length);
        try{
          observer.observe(this,{subtree:true,attributes:true,
            attributeFilter:['title','aria-label','placeholder','data-error','hidden','readonly','disabled']});
          await paint();
        }finally{observer.disconnect();}
        const field=this.querySelector('[data-safe=field]');
        const hint=this.querySelector('[data-safe=status]');
        const text=hint.firstChild;
        field.value='@test';
        await paint();
        const shown=!hint.hidden && hint.textContent.includes('@');
        field.value='';
        await paint();
        return {changes,shown,cleared:hint.hidden && hint.textContent==='',stable:!!text && hint.firstChild===text};
      }`
    });
    assert(!exceptionDetails);
    return result.value;
  }finally{await session.send('Runtime.releaseObject',{objectId:object.objectId});}
}

// Observe the actual isolated runtime and font decoder without changing their deadlines.
async function fontFallback(browser,mode,errors){
  const page=await browser.newPage({serviceWorkers:'block'});
  page.on('pageerror',e=>errors.push(e.message));
  let release;
  const delayed=new Promise(done=>{release=done;});
  hooks.composerFont=async()=>{
    if(mode==='offline')throw Error('no font available');
    if(mode==='timeout')return delayed;
    return Buffer.from('invalid woff2').toString('base64');
  };
  try{
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html;charset=utf-8',body:html}):r.abort());
    const cdp=await page.context().newCDPSession(page),log=[];
    await attach(cdp,log);
    await page.goto('https://web.whatsapp.com/');
    await mount(page);
    const ui=await panel(page,cdp,true);
    await ui.until(s=>s.shield.visible&&s.field.clickable);
    const {frameTree}=await cdp.send('Page.getFrameTree');
    const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const watch=await cdp.send('Runtime.evaluate',{contextId,expression:`(()=>{
      const signal=tag=>document.documentElement.dataset.fontFailure=tag;
      const host=__btRuntime.host;
      __btRuntime.host=function(op,data,ms){
        const promise=host.apply(this,arguments);
        if(op==='composerFont')promise.catch(e=>signal(e.fromHost?'offline':ms===6000?'timeout':'unexpected'));
        return promise;
      };
      const load=FontFace.prototype.load;
      FontFace.prototype.load=function(){
        const promise=load.apply(this,arguments);
        if(this.family.includes('Commander Pictographs'))promise.catch(()=>signal('corrupt'));
        return promise;
      };
    })()`});
    assert(!watch.exceptionDetails);
    await ui.fill('field','Plain text');
    assert(!log.includes('composerFont'));
    await ui.fill('field','One 🫨');
    await page.waitForFunction(tag=>document.documentElement.dataset.fontFailure===tag,mode);
    assert.equal((await ui.snapshot()).field.value,'One 🫨');
    release(require('node:fs').readFileSync(path.resolve(__dirname,'../../frontend/fonts/Pictographs.woff2'),'base64'));
    await ui.fill('field','Next 🧑🏽‍💻');
    const state=await ui.until(s=>s.shield.visible&&s.field.clickable&&s.send.clickable);
    assert.equal(state.field.value,'Next 🧑🏽‍💻');
    assert.equal(log.filter(op=>op==='composerFont').length,1);
    assert.deepEqual(await page.evaluate(()=>[bodyText(),sent,[...document.fonts].some(f=>f.family.includes('Commander Pictographs'))]),['',[],false]);
    console.log('PASS composer font fallback',mode);
  }finally{
    release(null);
    delete hooks.composerFont;
    await page.close();
  }
}

async function placementReads(browser){
  const source=require('node:fs').readFileSync(path.join(process.argv[2],'../contentscript/wbx-translate.js'),'utf8');
  const start=source.indexOf('function createComposerPlacement('),end=source.indexOf('function createSafeComposer(',start);
  assert(start>=0 && end>start);
  const page=await browser.newPage();
  try{
    await page.setContent('<footer style="position:fixed;bottom:0;display:flex;align-items:center"><div style="width:270px;height:32px"></div><button style="width:32px;height:32px"></button></footer>');
    const metrics=await page.evaluate(code=>{
      const area=document.querySelector('footer'),[el,button]=area.children;
      const host=document.body.appendChild(document.createElement('div'));
      host.style.position='fixed';
      const field=host.appendChild(document.createElement('textarea'));
      field.style.cssText='width:160px;font:16px/21px sans-serif;padding:0;border:0';
      const send=host.appendChild(document.createElement('button'));
      send.style.position='fixed';
      const ui={host,field,send,tray:{hidden:true}};
      const layout=new Function(code+';return createComposerPlacement;')()(ui);
      let reads=0;
      for(const n of [el,button]){
        const raw=n.getBoundingClientRect.bind(n);
        n.getBoundingClientRect=()=>{reads++;return raw();};
      }
      const paint=()=>{
        reads=0;
        const ok=layout.place(el,getComputedStyle(el),area,false,false,()=>button);
        const calls=reads;
        return [ok,calls,host.getBoundingClientRect().top===el.getBoundingClientRect().top,
          send.getBoundingClientRect().top===button.getBoundingClientRect().top,el.offsetHeight];
      };
      paint();
      const stable=paint();
      field.value='one\ntwo\nthree';
      const grown=paint();
      field.value='';
      const reset=paint();
      area.style.bottom='52px';
      const moved=paint();
      area.style.cssText+=';max-height:80px;overflow:auto';
      let limits=0;
      const readHeight=Object.getOwnPropertyDescriptor(Element.prototype,'scrollHeight').get;
      Object.defineProperty(area,'scrollHeight',{get(){limits++;return readHeight.call(this);}});
      field.value='Short';
      const single=paint(),beforeGrowth=limits;
      field.value='one\ntwo\nthree\nfour\nfive';
      const capped=paint(),duringGrowth=limits;
      let heightReads=0;
      Object.defineProperty(field,'scrollHeight',{get(){heightReads++;return readHeight.call(this);}});
      paint();paint();
      const repeated=heightReads;
      field.style.width='90px';paint();
      field.style.fontFamily='monospace';paint();
      field.value='one two three four five';paint();
      const remeasured=heightReads;
      field.value='ok';paint();
      return {stable,single,beforeGrowth,grown,duringGrowth,capped,reset,moved,repeated,remeasured,short:field.style.height};
    },source.slice(start,end));
    assert.equal(metrics.repeated,0,'unchanged multiline paints keep their height');
    assert.equal(metrics.remeasured,3,'width, font and text independently invalidate wrapped lines');
    assert.equal(metrics.short,'21px','shortening a wrapped draft collapses the field');
    assert.deepEqual(metrics.stable,[true,2,true,true,32]);
    assert.deepEqual(metrics.single,metrics.stable);
    assert.equal(metrics.beforeGrowth,0,'a single row fits without measuring scroll limits');
    assert.equal(metrics.duringGrowth,1,'a wrapped draft still respects the native height limit');
    assert.deepEqual(metrics.capped.slice(2),[true,true,80]);
    assert.deepEqual(metrics.moved,metrics.stable,'a new paint must observe a moved footer');
    assert.deepEqual(metrics.grown.slice(2,4),[true,true]);
    assert(metrics.grown[0] && metrics.grown[4]>32);
    assert.deepEqual(metrics.reset.slice(2),[true,true,32]);
  }finally{await page.close();}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  const errors=[];
  hooks.sharedReplies=async()=>({revision:1,phrases:[],terms:[]});
  store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com']={draft:'edge',lang:'en',sendMode:'quick',
    livePreview:false,reverse:'off',bubble:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
  try{
    await placementReads(browser);
    for(const colorScheme of ['light','dark'])for(const scale of [1,1.25,1.5,1.75,2]){
      const page=await browser.newPage({viewport:{width:720,height:530},deviceScaleFactor:scale,colorScheme,serviceWorkers:'block'});
      page.on('pageerror',e=>errors.push(e.message));
      const dark='<style>@media(prefers-color-scheme:dark){body,footer,header{background:#202c33;color:white}#entry,button{background:#2a3942;color:#e9edef}}</style>';
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html;charset=utf-8',body:html+dark}):r.abort());
      const cdp=await page.context().newCDPSession(page);
      const operations=[];
      await attach(cdp,operations);
      await page.goto('https://web.whatsapp.com/');
      await mount(page);
      const ui=await panel(page,cdp,true);
      await ui.until(s=>s.shield.visible&&s.field.clickable);
      if(scale===1){
        const state=await page.evaluate(async()=>{
          const host=document.querySelector('#bt-safe-composer');
          const repaint=async()=>{
            window.dispatchEvent(new Event('resize'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          };
          const old=host.style.getPropertyValue('--composer-bg');
          host.style.removeProperty('--composer-bg');
          await repaint();
          const restored=host.style.getPropertyValue('--composer-bg');
          let changes=0;
          const watch=new MutationObserver(list=>changes+=list.length);
          watch.observe(host,{attributes:true,attributeFilter:['style','hidden']});
          await repaint();
          watch.disconnect();
          return {old,restored,changes};
        });
        assert.ok(state.old);
        assert.equal(state.restored,state.old);
        assert.equal(state.changes,0,'a stable repaint must leave the overlay style and visibility alone');
        const {changes:writes,...hint}=await stableAttributes(cdp);
        assert.deepEqual(hint,{shown:true,cleared:true,stable:true},'reuse the status node without retaining earlier text');
        console.log('::notice::repeated composer attributes='+writes);
        assert.equal(writes,0,'stable layout must not rewrite composer labels, visibility or input state');
        // Opacity does not remove layout boxes. A real input must pause
        // until its overlay is visible, keeping the same unsent draft.
        await ui.fill('field','Visibility probe');
        const overlay=page.locator('#bt-safe-composer');
        const native=page.locator('#entry');
        const variant=()=>native.evaluate(n=>n.style.getPropertyValue('font-variant-emoji'));
        assert.equal(await variant(),'text','covered editor avoids duplicate color glyphs');
        assert.notEqual((await ui.snapshot()).field.emojiVariant,'text');
        await overlay.evaluate(n=>{n.style.opacity='0';});
        await ui.until(s=>!s.field.visible && !s.send.visible);
        assert.equal(await variant(),'','paused overlay must return native emoji presentation');
        await native.evaluate(n=>n.style.setProperty('font-variant-emoji','emoji'));
        await overlay.evaluate(n=>{n.style.removeProperty('opacity');});
        await ui.until(s=>s.field.visible&&s.field.clickable&&s.field.value==='Visibility probe');
        assert.equal(await variant(),'emoji','site-defined presentation wins on resume');
        await native.evaluate(n=>n.style.removeProperty('font-variant-emoji'));
        await ui.click('field');
        await page.keyboard.press('Control+a');
        await page.keyboard.press('Backspace');
        await ui.until(s=>!s.field.value);
      }
      if(scale===1 && colorScheme==='dark'){
        // Exercise the pre-fromBase64 engine in the actual isolated world.
        const {frameTree}=await cdp.send('Page.getFrameTree');
        const {executionContextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
        const fallback=await cdp.send('Runtime.evaluate',{contextId:executionContextId,
          expression:'delete Uint8Array.fromBase64; typeof Uint8Array.fromBase64',returnByValue:true});
        assert.equal(fallback.result.value,'undefined');
      }
      // Real fonts vary by image. Exercise both normal coverage and a
      // full-width missing glyph in a fresh, isolated renderer for each case.
      const probe=scale===1.25 ? (colorScheme==='light'?'covered':'missing') :
        scale===1.5 ? (colorScheme==='dark'?'unavailable':'narrow') : null;
      if(probe){
        const {frameTree}=await cdp.send('Page.getFrameTree');
        const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
        const setup=await cdp.send('Runtime.evaluate',{contextId,expression:`(()=>{
          const mode=${JSON.stringify(probe)};
          globalThis.missingProbes=0;
          globalThis.OffscreenCanvas=class {
            getContext(){
              if(mode==='unavailable')throw Error('No metrics');
              return {measureText(c){
                if(c.codePointAt(0)===0x378||c.codePointAt(0)===0x10ffff)globalThis.missingProbes++;
                if(globalThis.missingProbes===2)document.documentElement.dataset.fontProbed='yes';
                const missing=mode==='missing'||c.codePointAt(0)===0x378||c.codePointAt(0)===0x10ffff;
                return {width:mode==='narrow'?18:32,actualBoundingBoxAscent:missing?20:25,actualBoundingBoxDescent:5};
              }};
            }
          };
        })()`});
        assert(!setup.exceptionDetails);
      }
      const sizes=[];
      assert.equal(operations.includes('composerFont'),false,'no font payload at startup');
      if(probe){
        const text='👩🏽‍💻 😊';
        await ui.fill('field',text);
        await ui.until(s=>s.field.value===text&&s.send.clickable);
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        if(probe!=='covered')await page.waitForFunction(()=>[...document.fonts].some(f=>f.family.includes('Commander Pictographs')));
        else await page.waitForFunction(()=>document.documentElement.dataset.fontProbed==='yes');
        assert.equal(operations.filter(op=>op==='composerFont').length,probe==='covered'?0:1,probe);
        if(probe==='covered'||probe==='narrow'){
          if(probe==='covered'){
            await ui.fill('field','😁😄');
            await ui.until(s=>s.field.value==='😁😄'&&s.send.clickable);
          }
          const {frameTree}=await cdp.send('Page.getFrameTree');
          const {executionContextId:contextId}=await cdp.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
          const checks=await cdp.send('Runtime.evaluate',{contextId,expression:'globalThis.missingProbes'});
          assert.equal(checks.result.value,probe==='narrow'?0:2,'only measure reference glyphs once and only for plausible full-width emoji');
        }
        assert.deepEqual(await page.evaluate(()=>[bodyText(),sent]),['',[]]);
      }
      for(const [name,value] of [['short','早安 😊'],['emoji','🥹😁😄🫶🏽🫡🫨👩‍💻'],['multi','Hello\n\n测试🙂\n'],['long','测试 abc 123\n'.repeat(550)],['reset','Next']]){
        await ui.fill('field',value);
        if(name==='emoji'){
          await page.waitForFunction(()=>[...document.fonts].some(f=>f.family.includes('Commander Pictographs') && f.status==='loaded'));
          assert.equal(operations.filter(op=>op==='composerFont').length,1);
          assert.equal(await page.evaluate(()=>[...document.fonts].filter(f=>f.family.includes('Commander Pictographs')).length),1);
        }
        const s=await ui.until(({field:f,send,shield})=>send.visible&&send.clickable&&shield.visible&&f.clickable&&
          Math.abs(f.nativeRect.right-shield.x-shield.width/2)<1&&
          (name==='long'?f.scrollHeight>f.height&&f.height>=60:name==='multi'?f.height>=63:f.height===21&&f.scrollHeight===21));
        const {field,shield,send}=s;
        assert.equal(field.value,value);
        if(name==='emoji')assert.match(field.fontFamily,/Segoe UI Emoji.*Commander Pictographs/);
        const rect=field.nativeRect;
        assert(field.width>0&&field.x+field.width/2<=shield.x-shield.width/2+1);
        assert(shield.x+shield.width/2<=rect.x+rect.width+1);
        assert(send.x-send.width/2>=rect.x+rect.width-1);
        assert(send.x+send.width/2<=720&&send.y+send.height/2<=530);
        assert.deepEqual(await page.evaluate(()=>[bodyText(),sent]),['',[]]);
        sizes.push([name,field.width,field.height,field.scrollHeight,send.width,send.height]);
        if(process.argv[3]&&name!=='reset'){
          const clip=await page.locator('#main > footer').boundingBox();
          await page.screenshot({path:path.join(process.argv[3],colorScheme+'-'+scale*100+'-'+name+'.png'),clip});
        }
      }
      // CSS zoom rescales fixed descendants. Unlike device scale it changes
      // the conversion between a layout coordinate and a viewport rectangle.
      if(scale===1){
        await ui.fill('field','First line\nSecond line');
        for(const zoom of [1.25,1.5,0.8,1]){
          await page.setViewportSize({width:Math.round(720*zoom),height:Math.round(530*zoom)});
          await page.evaluate(z=>{
            document.documentElement.style.zoom=z;
            document.querySelector('#main').style.right=z>1?'104px':'84px';
            window.scrollTo(0,90);
          },zoom);
          // The sidebar can reflow before a second CDP call. Compare the
          // microphone and the overlay in the same layout as the editor.
          const state=await ui.until(({field:f,shield,send})=>f.clickable&&send.clickable&&shield.visible&&
            Math.abs(f.nativeRect.right-shield.x-shield.width/2)<1&&
            Math.abs(f.y-f.nativeRect.top-f.nativeRect.height/2)<1&&
            send.x-send.width/2>=f.nativeRect.right-1&&
            send.nativeRect.width>0&&send.nativeRect.height>0&&
            Math.abs(send.x-send.nativeRect.x-send.nativeRect.width/2)<1&&
            Math.abs(send.y-send.nativeRect.y-send.nativeRect.height/2)<1);
          assert(Math.abs(state.send.width-state.send.nativeRect.width)<1&&
            Math.abs(state.send.height-state.send.nativeRect.height)<1);
          assert.equal(state.field.value,'First line\nSecond line');
          assert.deepEqual(await page.evaluate(()=>[bodyText(),sent]),['',[]]);
          console.log('PASS CSS zoom aligns composer, shield and send control',colorScheme,zoom);
        }
      }
      console.log('PASS',colorScheme,scale,JSON.stringify(sizes));
      await page.close();
    }
    for(const mode of ['offline','corrupt','timeout'])await fontFallback(browser,mode,errors);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
