// Chromium 设备像素比只验证网页渲染，Windows 跨显示器 DPI 切换由原生窗口验收。
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {html,mount}=require('../fixtures/safe-editors.cjs');
const panel=require('../fixtures/safe-panel.cjs');
const {attach,store,hooks}=require('./inject-host.cjs');
const path=require('node:path');

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  const errors=[];
  hooks.sharedReplies=async()=>({revision:1,phrases:[],terms:[]});
  store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com']={draft:'edge',lang:'en',sendMode:'quick',
    livePreview:false,reverse:'off',bubble:'off',btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
  try{
    for(const colorScheme of ['light','dark'])for(const scale of [1,1.25,1.5,1.75,2]){
      const page=await browser.newPage({viewport:{width:720,height:530},deviceScaleFactor:scale,colorScheme,serviceWorkers:'block'});
      page.on('pageerror',e=>errors.push(e.message));
      const dark='<style>@media(prefers-color-scheme:dark){body,footer,header{background:#202c33;color:white}#entry,button{background:#2a3942;color:#e9edef}}</style>';
      await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html;charset=utf-8',body:html+dark}):r.abort());
      const cdp=await page.context().newCDPSession(page);
      await attach(cdp,[]);
      await page.goto('https://web.whatsapp.com/');
      await mount(page);
      const ui=await panel(page,cdp,true);
      await ui.until(s=>s.shield.visible&&s.field.clickable);
      const sizes=[];
      for(const [name,value] of [['short','早安 😊'],['emoji','🥹😁😄🫶🏽🫡🫨👩‍💻'],['multi','Hello\n\n测试🙂\n'],['long','测试 abc 123\n'.repeat(550)],['reset','Next']]){
        await ui.fill('field',value);
        if(name==='emoji')await page.waitForFunction(()=>[...document.fonts].some(f=>f.family.includes('Commander Pictographs') && f.status==='loaded'));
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
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
