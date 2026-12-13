const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {compositionFilter,voiceBody}=require('../../tools/prepare-experience.cjs');
const install=require('../../tools/assets/parallel-download.js');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
  const page=await browser.newPage();
  page.setDefaultTimeout(12000);
  const count=compositionFilter(), target={};
  const event={target,type:'input',inputType:'insertText',timeStamp:100,data:'你好'};
  assert.equal(count({...event,isComposing:true}),0);
  assert.equal(count({...event,type:'compositionend'}),2);
  assert.equal(count({...event,timeStamp:101}),0);
  assert.equal(count({...event,timeStamp:140}),2);
  assert.equal(count({...event,type:'compositionend',timeStamp:142}),0);
  assert.equal(count({...event,timeStamp:155,data:'a'}),1);
  assert.equal(count({...event,timeStamp:156,data:'a'}),1);
  assert.equal(count({...event,type:'compositionend',timeStamp:200,data:'好'}),1);
  assert.equal(count({...event,timeStamp:220,data:'!'}),1,'punctuation after composition is distinct');
  assert.equal(count({...event,type:'compositionend',timeStamp:240,data:'你'}),1,'different one-character composition');
  await page.setContent('<div id="msg"><span class="cdk-visually-hidden">Your message</span><img><span>Hi</span><time>11:30</time><div data-tr-owned>译文</div></div><div id="photo"><img><span class="attachment">Photo</span></div>');
  assert.equal(await page.locator('#msg').evaluate(voiceBody),'Hi');
  assert.equal(await page.locator('#photo').evaluate(voiceBody),'');
  await page.setContent('<div id="body"><div>First</div><div>Second</div><span style="display:none">Private hint</span><time>11:30</time></div><div id="two">See <span class="attachment">Photo<img><span class="caption">my photo</span></span></div>');
  assert.equal(await page.locator('#body').evaluate(voiceBody),'First\nSecond');
  assert.equal(await page.locator('#two').evaluate(voiceBody),'See\nmy photo');
  console.log('PASS composition and Google Voice text with media');
  // 用实际生成的消息判断函数覆盖二次过滤，并在 Chromium 中触发完整的输入法事件序列。
  const app=require('node:path').resolve(process.argv[2]||'payload/resources/app/patch');
  const translated=fs.readFileSync(app+'/contentscript/wbx-translate.js','utf8');
  const runtime=fs.readFileSync(app+'/inject/bt-runtime.js','utf8');
  const gv=await browser.newPage();
  await gv.route('https://voice.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main></main><textarea></textarea>'}));
  await gv.goto('https://voice.google.com/u/0/messages');
  const declarations=translated.split('\n').filter(line=>/const (EXTRA_TEXT|EXTRA_ROW|UI_LABEL|clean) =/.test(line)).join('\n');
  const extract=name=>{
    const at=translated.indexOf(name);assert.notEqual(at,-1);
    return translated.slice(at,translated.indexOf('\n    }',at)+6);
  };
  const body=translated.slice(translated.indexOf('const gvBubbleSelector='),translated.indexOf('const original = el =>'));
  await gv.evaluate('(()=>{const $$=(sel,el)=>[...el.querySelectorAll(sel)],own=()=>false,POF=false,IG=false,WA=false,META=false,EXTRA=true,genericListEl=null,pofWhole=new WeakSet();'+declarations+body+extract('const original = el =>')+';'+extract('function isMessageText(el, keep')+';window.messages=()=>[...document.querySelectorAll(EXTRA_TEXT+",div[dir=auto]")].filter(el=>isMessageText(el,true)).map(original)})()');
  const texts=await gv.evaluate(()=>{
    document.querySelector('main').innerHTML='<gv-text-message-item><div class="content"><div dir="auto">First</div><div dir="auto">Second</div></div></gv-text-message-item><gv-text-message-item><div class="content"><div class="attachment"><img><div class="caption" dir="auto">Hello</div></div></div></gv-text-message-item>';
    return window.messages();
  });
  assert.deepEqual(texts,['First\nSecond','Hello']);
  const counter=runtime.slice(runtime.indexOf('if(any && TOP'),runtime.indexOf("if (any) post({ id: 0, op: 'hello'"));
  await gv.evaluate('(()=>{const any=true,TOP=true;window.counts=[];const post=m=>counts.push(m.data);'+counter+'})()');
  await gv.focus('textarea');
  const cdp=await gv.context().newCDPSession(gv);
  await cdp.send('Input.imeSetComposition',{text:'好',selectionStart:1,selectionEnd:1});
  await cdp.send('Input.insertText',{text:'好'});
  await gv.keyboard.insertText('!');
  await gv.waitForFunction(()=>window.counts.length>0,null,{timeout:6000});
  assert.equal(await gv.inputValue('textarea'),'好!');
  assert.deepEqual(await gv.evaluate(()=>window.counts),[{count:2}]);
  await gv.close();
  const file=Buffer.alloc(8*1024*1024+777);
  for(let i=0;i<file.length;i++)file[i]=(i*19)%251;
  let ranges=[],direct=0,change=false,oversize=false;
  await page.context().addCookies([{url:'https://files.test',name:'session',value:'account'}]);
  const cookies=[];
  await page.route('https://files.test/**',async route=>{
    const req=route.request();
    if(req.url()==='https://files.test/')return route.fulfill({contentType:'text/html',body:'<a download href="/doc.zip">file</a>'});
    const range=req.headers().range;
    if(!range){direct++;return route.fulfill({body:file,contentType:'application/octet-stream'});}
    const cookie=await req.headerValue('cookie');
    cookies.push(cookie);
    const [from,to]=range.slice(6).split('-').map(Number);
    ranges.push([from,to]);
    if(from===0&&to>0)await new Promise(resolve=>setTimeout(resolve,90));
    await route.fulfill({status:206,headers:{'content-range':'bytes '+from+'-'+to+'/'+(oversize?200*1024*1024:file.length),
      etag:change&&to>0?'"new"':'"old"','content-length':String(to-from+1)},
      contentType:'application/octet-stream',body:cookie==='session=account'?file.subarray(from,to+1):Buffer.alloc(to-from+1)}).catch(()=>{});
  });
  await page.goto('https://files.test/');
  await page.evaluate('('+install.toString()+')((op,d)=>{if(d.step==="start"){window.off=0;window.size=d.size;return Promise.resolve({token:"ok",workers:3})}if(d.step==="next"){const from=window.off;window.off+=4194304;return Promise.resolve(from>=window.size?{complete:true}:{from,to:Math.min(window.size,window.off)-1})}return Promise.resolve(true)})');
  async function download(){
    const [dl]=await Promise.all([page.waitForEvent('download'),page.locator('a').click()]);
    assert.equal(dl.suggestedFilename(),'doc.zip');
    assert(fs.readFileSync(await dl.path()).equals(file),'file bytes changed');
  }
  await download();assert.equal(direct,0);assert.equal(ranges.length,4);assert(cookies.every(c=>c==='session=account'));
  // Chromium's native download requests do not go through Playwright routing.
  await page.evaluate(()=>{
    window.fallback=[];
    HTMLAnchorElement.prototype.click=function(){window.fallback.push(this.href);};
  });
  change=true;await page.locator('a').click();
  await page.waitForFunction(()=>window.fallback.length);
  assert.deepEqual(await page.evaluate(()=>window.fallback),['https://files.test/doc.zip']);
  change=false;oversize=true;
  const before=ranges.length;
  await page.locator('a').click();
  await page.waitForFunction(()=>window.fallback.length===2);
  assert.equal(ranges.length,before+1,'oversize file falls back after probe');
  const total=ranges.length;
  await page.locator('a').evaluate(a=>a.href='/doc.zip?temporary=1');
  await page.evaluate(()=>window.addEventListener('click',e=>{window.wasPrevented=e.defaultPrevented;e.preventDefault();},{once:true}));
  await page.locator('a').click();
  assert.equal(await page.evaluate(()=>window.wasPrevented),false);
  assert.equal(ranges.length,total);
  // New page uses native navigation, without the fallback click stub above.
  const expired=await browser.newPage();
  await expired.route('https://expired.test/**',r=>r.fulfill({contentType:'text/html',
    body:r.request().url().endsWith('/')?'<a download="item.zip" href="/item.zip">expired</a>':'<h1>Sign in</h1>'}));
  let unexpected=0;
  expired.on('download',()=>unexpected++);
  await expired.goto('https://expired.test/');
  await expired.evaluate('('+install.toString()+')(()=>{})');
  await expired.locator('a').click();
  await expired.getByRole('heading',{name:'Sign in'}).waitFor({timeout:5000});
  assert.equal(unexpected,0,'login page must never be saved as a ZIP');
  await expired.close();
  console.log('PASS parallel file, out-of-order ranges, changed entity fallback, signed link bypass');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
