const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {compositionFilter}=require('../fixtures/frontend.cjs');
const {attach}=require('./inject-host.cjs');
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
  const app=require('node:path').resolve(process.argv[2],'..');
  const translated=fs.readFileSync(app+'/contentscript/wbx-translate.js','utf8');
  const runtime=fs.readFileSync(app+'/inject/bt-runtime.js','utf8');
  const voice=['secondary','google-voice'].map(name=>fs.readFileSync('frontend/adapters/'+name+'.js','utf8')).join('\n');
  await page.addScriptTag({content:voice+'\nconst clean=t=>t; window.readVoiceBody=googleVoice().messages().voiceBody;'});
  await page.setContent('<div id="msg"><span class="cdk-visually-hidden">Your message</span><img><span>Hi</span><time>11:30</time><div data-tr-owned>译文</div></div><div id="photo"><img><span class="attachment">Photo</span></div>');
  assert.equal(await page.locator('#msg').evaluate(el=>window.readVoiceBody(el)),'Hi');
  assert.equal(await page.locator('#photo').evaluate(el=>window.readVoiceBody(el)),'');
  await page.setContent('<div id="body"><div>First</div><div>Second</div><span style="display:none">Private hint</span><time>11:30</time></div><div id="two">See <span class="attachment">Photo<img><span class="caption">my photo</span></span></div>');
  assert.equal(await page.locator('#body').evaluate(el=>window.readVoiceBody(el)),'First\nSecond');
  assert.equal(await page.locator('#two').evaluate(el=>window.readVoiceBody(el)),'See\nmy photo');
  console.log('PASS composition and Google Voice text with media');
  // 用实际生成的消息判断函数覆盖二次过滤，并在 Chromium 中触发完整的输入法事件序列。
  const gv=await browser.newPage();
  await gv.route('https://voice.google.com/**',r=>r.fulfill({contentType:'text/html',body:'<main></main><textarea></textarea>'}));
  await gv.goto('https://voice.google.com/u/0/messages');
  const declarations=translated.split('\n').filter(line=>/const (UI_LABEL|clean) =/.test(line)).join('\n');
  const readers=translated.slice(translated.indexOf('function defaultContactKey(el)'),translated.indexOf('    const composerAdapter ='));
  const original=translated.slice(translated.indexOf('    const original = el =>'),translated.indexOf('    function paintedBubble'));
  await gv.evaluate('(()=>{const $=(sel,el)=>[...el.querySelectorAll(sel)],own=()=>false,genericListEl=null;'+declarations+'\n'+voice+'\nconst btSite=googleVoice();\n'+readers+'\n'+original+'\n;window.messages=()=>[...document.querySelectorAll(EXTRA_TEXT+",div[dir=auto]")].filter(el=>isMessageText(el,true)).map(original)})()');
  const texts=await gv.evaluate(()=>{
    document.querySelector('main').innerHTML='<gv-text-message-item><div class="content"><div dir="auto">First</div><div dir="auto">Second</div></div></gv-text-message-item><gv-text-message-item><div class="content"><div class="attachment"><img><div class="caption" dir="auto">Hello</div></div></div></gv-text-message-item>';
    return window.messages();
  });
  assert.deepEqual(texts,['First\nSecond','Hello']);
  const counter=runtime.slice(runtime.indexOf('if(any && TOP'),runtime.indexOf("if (any) post({ id: 0, op: 'hello'"));
  await gv.evaluate('(()=>{const any=true,TOP=true;window.counts=[];window.ime=[];const post=m=>(m.op==="imeState"?ime:counts).push(m.data);'+counter+'})()');
  await gv.focus('textarea');
  const cdp=await gv.context().newCDPSession(gv);
  await cdp.send('Input.imeSetComposition',{text:'好',selectionStart:1,selectionEnd:1});
  await cdp.send('Input.insertText',{text:'好'});
  await gv.keyboard.insertText('!');
  await gv.waitForFunction(()=>window.counts.length>0,null,{timeout:6000});
  assert.equal(await gv.inputValue('textarea'),'好!');
  assert.deepEqual(await gv.evaluate(()=>window.counts),[{count:2}]);
  assert.deepEqual(await gv.evaluate(()=>window.ime),[{active:true},{active:false}]);
  await gv.close();
  assert(!runtime.includes('正在加速下载'));
  const downloads=[];
  const server=require('node:http').createServer((req,res)=>{
    if(req.url==='/archive.zip'||req.url==='/README'){
      downloads.push([req.method,req.headers.range||'',req.url]);
      res.writeHead(200,{'Content-Disposition':'attachment; filename='+req.url.slice(1),'Content-Type':'application/zip'});
      res.end('native download');
    }else{
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<a download href="/archive.zip">download</a><a download href="/README">plain</a><button onclick="this.textContent=String(+this.textContent+1)">0</button>');
    }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
  await attach(await page.context().newCDPSession(page),[]);
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const [download]=await Promise.all([page.waitForEvent('download',{timeout:6000}),page.getByText('download',{exact:true}).click()]);
  assert.equal(download.suggestedFilename(),'archive.zip');
  assert.equal(fs.readFileSync(await download.path(),'utf8'),'native download');
  assert.deepEqual(downloads,[['GET','','/archive.zip']]);
  const second=await browser.newPage();
  await attach(await second.context().newCDPSession(second),[]);
  await second.goto(page.url());
  await Promise.all([page,second].map(async tab=>{
    const [plain]=await Promise.all([tab.waitForEvent('download',{timeout:6000}),tab.getByText('plain',{exact:true}).click()]);
    assert.equal(plain.suggestedFilename(),'README');
    assert.equal(fs.readFileSync(await plain.path(),'utf8'),'native download');
    await tab.locator('button').click({timeout:3000});
    assert.equal(await tab.locator('button').textContent(),'1');
    await plain.delete();
    await tab.locator('button').click({timeout:3000});
    assert.equal(await tab.locator('button').textContent(),'2');
  }));
  assert.deepEqual(downloads.slice(1),[['GET','','/README'],['GET','','/README']]);
  await second.close();
  // Only exercise the menu's selection contract. Never open a real download.
  const menu=await browser.newPage();
  const ui=require('node:path').resolve(app,'..','ui');
  await menu.addInitScript(()=>{
    window.choices=[];
    window.menuApi={on:fn=>window.show=fn,pick:id=>choices.push(id),size:()=>{}};
  });
  await menu.route('**/*',route=>{
    const name=new URL(route.request().url()).pathname.slice(1);
    return ['menu.html','menu.js','app.css','glass.css','menu.css'].includes(name)?
      route.fulfill({path:require('node:path').join(ui,name)}):route.abort();
  });
  await menu.goto('https://beyond.ui/menu.html');
  await menu.evaluate(()=>{
    window.rows=['inProgress','saving','canceled','failed','completed'].map((state,i)=>
      ({state,id:String(i),name:i===4?'README':'sample '+i+'.txt',received:5,total:10}));
    show({downloads:rows,available:true});
  });
  assert.equal(await menu.locator('.download-row:disabled').count(),4);
  const ready=menu.locator('.download-row:enabled');
  await ready.hover();
  await menu.mouse.down();
  await menu.evaluate(()=>{rows[0].received++;show({downloads:rows,available:true,update:true});});
  await menu.mouse.up();
  assert.deepEqual(await menu.evaluate(()=>choices),['4']);
  await menu.evaluate(()=>show({downloads:rows,available:true}));
  await menu.keyboard.press('Escape');
  assert.deepEqual(await menu.evaluate(()=>choices),['4',null]);
  await menu.close();
  await page.bringToFront();
  await page.locator('button').click({timeout:3000});
  assert.equal(await page.locator('button').textContent(),'3');
  console.log('PASS native browser download with injected patch, no extra requests');
  }finally{server.close();}
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
