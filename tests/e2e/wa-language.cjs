// 输入框热键只翻译。使用模拟聊天、真实键盘事件和假网络，不连接客户环境。
const assert=require('node:assert/strict');
const { chromium } = require('playwright');
const { attach, hooks, store } = require('./inject-host.cjs');
store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
  draft: 'edge',sendMode:'shortcut',translateShortcut:'Alt+T', reverse: 'off', bubble: 'off', btFreeDefaultV4: true,
  btLaneFixV1: true, btLocalGoneV1: true
};
const PAGE = `<!doctype html><script>window.wid="111@c.us";window.require=()=>({ChatCollection:{getActive:()=>({id:{_serialized:window.wid}})}})</script><meta charset="utf-8"><title>WhatsApp</title>
<div id="app"><div id="side"><div id="pane-side"><div role="row">Alice</div></div></div>
<div id="main"><header><span title="Alice">Alice</span></header><div role="application" class="msgs"></div>
<footer><div contenteditable="true" role="textbox" aria-label="Type a message" id="box" style="min-height:24px;border:1px solid #ccc"></div>
<button type="button" aria-label="Send" id="send">send</button></footer></div></div>`;

const targets=[];
hooks.fetch=d=>{
 const url=new URL(d.url);
 if(url.hostname!=='edge.microsoft.com')return {status:404,url:d.url,body:''};
 const to=url.searchParams.get('to');targets.push(to);
 return {status:200,url:d.url,headers:{'content-type':'application/json'},body:Buffer.from(JSON.stringify([{translations:[{to,text:to==='ru'?'Привет':'Hello'}]}])).toString('base64')};
};
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BEYOND_TEST_BROWSER||undefined});
 try{
 const ctx=await browser.newContext({viewport:{width:1280,height:860}});
 await ctx.route('**/*',r=>r.fulfill({status:200,contentType:'text/html; charset=utf-8',body:PAGE}));
 const page=await ctx.newPage();page.setDefaultTimeout(5500);
 await attach(await ctx.newCDPSession(page),[]);
 await page.goto('https://web.whatsapp.com/');
 const sel=page.locator('select[aria-label="发送语言"]');
 await sel.waitFor({state:'attached'});
 await sel.selectOption('ru',{force:true});
 const editor=page.locator('#box');
 async function check(id,name,text,lang){
   await page.evaluate(([id,name])=>{window.wid=id;const n=document.querySelector('#main header span');n.textContent=n.title=name;history.replaceState({},'','/?test='+name);},[id,name]);
   await editor.fill(text);
   await page.waitForTimeout(350);
   await editor.press('Alt+t');
   await page.waitForFunction(value=>document.querySelector('#box').innerText.trim()===value,lang==='ru'?'Привет':'Hello');
   assert.equal(targets.at(-1),lang);
   assert.equal(await sel.inputValue(),lang);
 }
 await check('111@c.us','Alice','第一次','ru');
 await check('111@c.us','Renamed','第二次','ru');
 await check('222@c.us','Renamed','第三次','en');
 await check('111@c.us','Alice','第四次','ru');
 await page.reload();
 await sel.waitFor({state:'attached'});
 await check('111@c.us','Alice','第五次','ru');
 console.log('PASS WhatsApp target language survives consecutive requests, rename, same name, switch, reload');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
