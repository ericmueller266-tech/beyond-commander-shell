// 输入框热键只翻译。使用模拟聊天、真实键盘事件和假网络，不连接客户环境。
const assert=require('node:assert/strict');
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
// 原生输入回归直接操作网页编辑器。安全模式另由 safe-composer.cjs 验证。
store['gm:translate:inline-composer:https://web.whatsapp.com']=false;
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
  draft: 'edge', reverse: 'off', bubble: 'off', btFreeDefaultV4: true,
  btLaneFixV1: true, btLocalGoneV1: true
};
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const PAGE = `<!doctype html><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs" data-id="false_123456789@c.us_ABC"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px;border:1px solid #ccc"></div>
<button type="button" aria-label="Send" id="send">send</button></footer></div></div>`;
const b64 = s => Buffer.from(s).toString('base64');
const reply = (url, status, body) => ({ status, statusText: '', headers: { 'content-type': 'application/json' }, url, body: b64(body) });
let edgeMode = 'ok', seen = [];
hooks.fetch = async d => {
  const u = new URL(d.url); seen.push({ host: u.host, path: u.pathname, search: u.search, method: d.method, body: d.body });
  if (u.host === 'edge.microsoft.com' && u.pathname === '/translate/translatetext')
    return edgeMode === 'ok' ? reply(d.url, 200, JSON.stringify([{ translations: [{ text: 'Hello, see you tomorrow', to: 'en' }] }])) : reply(d.url, 500, 'busy');
  if (u.host === 'translate.googleapis.com') return reply(d.url, 200, JSON.stringify([[['See you tomorrow (google)', '你好，明天见']]]));
  return reply(d.url, 502, 'unreachable');   // 腾讯混元（本机没启动）等
};
(async () => {
  const browser = await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.route('https://web.whatsapp.com/**', r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: PAGE }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); await attach(s, []);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const box = () => page.evaluate(() => document.getElementById('box').innerText.trim());

  try{
    const widget=require('../../tools/draft-shortcut.cjs');
    const sig=await ctx.newPage();
    await sig.goto('https://web.whatsapp.com/');
    await sig.addScriptTag({content:[widget.draftChord,widget.setupShortcut,widget.signalWidget].join('\n')});
    await sig.evaluate(()=>{
      const input=document.createElement('textarea'),bar=document.createElement('div');document.body.replaceChildren(input,bar);
      window.gateEnters=window.translations=0;
      input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();window.gateEnters++;}});
      window.signalWidget(input,bar,(_,parent,options,v,change)=>{
        const sel=document.createElement('select');
        for(const [id,label] of options)sel.add(new Option(label,id));sel.value=v;
        sel.onchange=()=>change(sel.value);parent.append(sel);return sel;
      },()=>window.translations++,()=>{},()=>false);
    });
    await sig.locator('select').selectOption('shortcut');
    await sig.locator('textarea').focus();
    await sig.keyboard.press('Enter');await sig.keyboard.press('F8');await sig.keyboard.press('Enter');
    assert.deepEqual(await sig.evaluate(()=>[window.gateEnters,window.translations]),[2,1]);
    await sig.keyboard.press('Shift+Enter');assert.equal(await sig.locator('textarea').inputValue(),'\n');
    await sig.locator('select').selectOption('default');await sig.locator('textarea').press('Enter');
    assert.equal(await sig.evaluate(()=>window.gateEnters),3);
    await sig.close();
    page.setDefaultTimeout(8000);
    await page.goto('https://web.whatsapp.com/');
    await page.locator('#bt-rail [data-bt-action="translate"]').click();
    await page.getByLabel('回车发送方式').selectOption('shortcut');
    await page.getByLabel('设置翻译快捷键').click();
    await page.keyboard.press('Alt+t');
    await page.getByText('快捷键　Alt+T',{exact:true}).waitFor();
    await page.evaluate(()=>{
      const box=document.getElementById('box');
      window.sent=[];
      document.getElementById('send').onclick=()=>{window.sent.push(box.innerText);box.replaceChildren();};
      box.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing)window.sent.push('raw Enter')});
    });
    await page.click('#box');await page.keyboard.insertText('你好，明天见');
    await page.locator('#box').dispatchEvent('compositionstart');
    await page.keyboard.press('Alt+t');
    await page.locator('#box').dispatchEvent('compositionend');
    await page.keyboard.press('Enter');await page.waitForTimeout(420);
    assert.equal(await box(),'你好，明天见');
    assert.deepEqual(await page.evaluate(()=>window.sent),[]);
    await page.keyboard.down('Alt');await page.keyboard.down('t');await page.keyboard.down('t');await page.keyboard.up('t');await page.keyboard.up('Alt');
    await page.waitForFunction(()=>document.getElementById('box').innerText.includes('Hello, see you tomorrow'));
    await page.getByText('已翻译，再按 Enter 或点击发送',{exact:true}).waitFor();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.sent.length===1);
    await page.locator('#ct-toast').waitFor({state:'hidden'});
    await page.click('#box');await page.keyboard.insertText('你好，明天见');
    await page.keyboard.press('Alt+t');
    await page.waitForFunction(()=>document.getElementById('box').innerText==='Hello, see you tomorrow');
    await page.getByText('已翻译，再按 Enter 或点击发送',{exact:true}).waitFor();
    await page.locator('#send').click();
    await page.waitForFunction(()=>window.sent.length===2);
    await page.click('#box');await page.keyboard.insertText('What?');await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.sent.length===3);
    assert.deepEqual(await page.evaluate(()=>window.sent),['Hello, see you tomorrow','Hello, see you tomorrow','What?']);
    const saved=store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'];
    assert.equal(saved.sendMode,'shortcut');assert.equal(saved.translateShortcut,'Alt+T');
    await page.reload();await page.locator('#bt-rail').waitFor();await page.locator('#box').click();await page.keyboard.insertText('你好，明天见');
    assert.equal(await box(),'你好，明天见');await page.keyboard.press('Enter');await page.waitForTimeout(600);assert.equal(await box(),'你好，明天见');
    await page.keyboard.press('Alt+t');await page.waitForFunction(()=>document.getElementById('box').innerText.includes('Hello, see you tomorrow'));
    assert.deepEqual(errors,[]);
    console.log('PASS custom shortcut translates and Enter sends translated draft while blocking untranslated Chinese');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
