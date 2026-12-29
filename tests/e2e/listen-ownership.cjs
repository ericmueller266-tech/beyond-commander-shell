// 宿主只保留一份录音状态，各注入页的通道偏好独立。
const assert = require('node:assert/strict');
const {attach, hooks, store} = require('./inject-host.cjs');

module.exports = async function checkRecordingOwner(browser, pageBody) {
  let status = {state:'idle', run:10};
  const calls = [];
  const inputs = [];
  hooks.listenStatus = async () => status;
  hooks.listenStart = async () => status = {state:'recording', run:status.run+1, heard:true};
  hooks.listenStop = async () => status = {state:'transcribing', run:status.run};
  hooks.fetch = async ({url,body}) => {
    const host = new URL(url).hostname;
    if (host==='127.0.0.1') return {status:503, url, body:''};
    calls.push(host);
    inputs.push(host==='translate.googleapis.com' ? new URL(url).searchParams.get('q') : JSON.parse(body)[0]);
    const data = host==='translate.googleapis.com' ? [[['主页面译文']]] : [{translations:[{text:'另一页译文'}]}];
    return {status:200, url, headers:{'content-type':'application/json'}, body:Buffer.from(JSON.stringify(data)).toString('base64')};
  };
  const pages=[];
  async function open(bubble) {
    store['gm:translate:chat-tr-all-v3:https://web.whatsapp.com'] = {
      draft:'off', reverse:'off', bubble, btFreeDefaultV4:true, btLaneFixV1:true, btLocalGoneV1:true
    };
    const page = await browser.newPage();
    pages.push(page);
    await page.route('**/*', route => route.request().url()==='https://web.whatsapp.com/'
      ? route.fulfill({contentType:'text/html; charset=utf-8',body:pageBody}) : route.abort());
    await attach(await page.context().newCDPSession(page),[]);
    await page.goto('https://web.whatsapp.com/');
    await page.locator('#bt-rail [data-bt-action="listen"]').click();
    await page.locator('.bt-listen-main').waitFor();
    return page;
  }
  try {
    const first=await open('google'), other=await open('edge');
    await first.getByRole('button',{name:'开始录制'}).click();
    await other.getByRole('button',{name:'停止',exact:true}).waitFor();
    await first.getByRole('button',{name:'停止',exact:true}).click();
    await first.getByText('正在转成文字').waitFor();
    status={state:'done',run:11,text:'Synthetic voice eleven'};
    await first.locator('.bt-listen-zh',{hasText:'主页面译文'}).waitFor({timeout:8000});
    await other.locator('.bt-listen-zh',{hasText:/^(?!翻译中).+/}).waitFor({timeout:8000});
    const late=await open('edge');
    await late.locator('.bt-listen-zh',{hasText:/^(?!翻译中).+/}).waitFor({timeout:8000});
    console.log('::notice title=Recording::automatic google='+calls.filter(x=>x==='translate.googleapis.com').length+
      ' edge='+calls.filter(x=>x==='edge.microsoft.com').length+' total='+calls.length);
    assert.deepEqual(calls,['translate.googleapis.com']);
    for(const page of [other,late]) {
      assert.equal(await page.locator('.bt-listen-text').innerText(),status.text);
      assert.match(await page.locator('.bt-listen-zh').innerText(),/未自动翻译/);
    }
    await other.getByRole('button',{name:'重新翻译'}).click();
    await other.locator('.bt-listen-zh',{hasText:'另一页译文'}).waitFor();
    assert.deepEqual(calls,['translate.googleapis.com','edge.microsoft.com']);
    assert.deepEqual(inputs,[status.text,status.text]);
    // 当前窗口保持不变，先切换通道，再在同一个编辑器上切换会话。
    for (const change of ['channel','thread']) {
      await first.getByRole('button',{name:'开始录制'}).click();
      await first.getByRole('button',{name:'停止',exact:true}).click();
      await first.getByText('正在转成文字').waitFor();
      if (change==='channel') {
        await first.locator('#bt-rail [data-bt-action="translate"]').click();
        await first.getByLabel('消息翻译通道',{exact:true}).selectOption('edge');
        await first.locator('#bt-rail [data-bt-action="listen"]').click();
      } else {
        await first.evaluate(()=>{
          history.pushState({},'', '/?thread=second');
          document.querySelector('#main header span').title='Second';
        });
      }
      status={state:'done',run:status.run,text:'Synthetic voice after '+change};
      const row=first.locator('.bt-listen-card',{hasText:status.text});
      await row.getByText(/未自动翻译/).waitFor({timeout:8000});
      assert.deepEqual(calls,['translate.googleapis.com','edge.microsoft.com']);
      await row.getByRole('button',{name:'重新翻译'}).click();
      await row.locator('.bt-listen-zh',{hasText:'另一页译文'}).waitFor({timeout:8000});
      assert.equal(inputs.pop(),status.text);
      assert.equal(calls.pop(),'edge.microsoft.com');
    }
    assert.equal(calls.length,2);
    console.log('PASS shared transcript uses only the recording page for automatic translation');
  } finally {
    for (const page of pages) await page.close();
  }
};
