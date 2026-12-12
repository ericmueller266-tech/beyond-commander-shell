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
  await page.setContent('<div id="msg"><span class="cdk-visually-hidden">Your message</span><img><span>Hi</span><time>11:30</time><div data-tr-owned>译文</div></div><div id="photo"><img><span class="attachment">Photo</span></div>');
  assert.equal(await page.locator('#msg').evaluate(voiceBody),'Hi');
  assert.equal(await page.locator('#photo').evaluate(voiceBody),'');
  console.log('PASS composition and Google Voice text with media');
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
  console.log('PASS parallel file, out-of-order ranges, changed entity fallback, signed link bypass');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
