// 客户跟进防丢（真的补丁注入，假的 WhatsApp / Messenger 页面）：
// 1. WhatsApp：旧记录记在隐私编号（@lid）下，后来聊天显示手机号，已知是同一个人 → 打开面板就自动并过来，原资料进回收站
// 2. Messenger 换成加密聊天（编号变了）：同名旧记录提示合并，确认后合并
// 3. 「找回记录」：能看到同网站的其他客户和回收站，恢复到当前客户
// 用法：node tests/e2e/crm-no-loss.cjs <补丁 inject 文件夹>
const { chromium } = require('playwright');
const { attach, store, hooks } = require('./inject-host.cjs');
const CRM = 'gm:crm:wa-crm-data';
const failures = [];
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) failures.push(what); };
const doc = body => `<!doctype html><meta charset="utf-8"><title>page</title>${body}`;
const WA = `<div id="app"><div id="side"><div id="pane-side"><div role="row" data-id="15551234567@c.us"><span title="Anna">Anna</span></div></div></div>
  <div id="main"><header><span title="Anna New Name" dir="auto">Anna New Name</span></header>
  <div role="application"><div role="row"><div data-id="false_15551234567@c.us_3EB0AAAA" class="message-in"><span class="message-text">hi</span><time datetime="2026-01-01T10:15:00Z">10:15</time></div></div>
  <div role="row"><div data-id="true_15551234567@c.us_3EB0BBBB">hello</div></div></div>
  <footer><div contenteditable="true" role="textbox"></div></footer></div></div>`;
const MSGR = `<div role="navigation"><a href="/e2ee/t/777">Bob Smith</a></div>
  <div role="main"><h2 style="margin-left:40%">Bob Smith</h2><div role="textbox" contenteditable="true"></div></div>`;
async function briefRefresh(browser) {
  const code=require('node:fs').readFileSync(require('node:path').join(process.argv[2],'../contentscript/wbx-crm.js'),'utf8');
  const begin=code.indexOf('const briefRows='),end=code.indexOf('let rafPending',begin);
  if(begin<0 || end<=begin)throw Error('Missing packaged contact rows');
  const page=await browser.newPage({offline:true});
  try {
    const scheduled=await page.evaluate(source=>{
      const callbacks=[];
      let draws=0;
      const schedule=new Function('setTimeout','drawBriefs','applyMessageTimes','getCurrentName','updateToggleVisibility','currentChat',
        source+'\nreturn onDomChange;')(fn=>callbacks.push(fn),()=>draws++,()=>{},()=>'',()=>{},'');
      schedule();schedule();
      Object.defineProperty(document,'hidden',{value:true,configurable:true});
      callbacks.shift()();
      schedule();
      const hidden=[draws,callbacks.length];
      delete document.hidden;
      schedule();callbacks.shift()();
      return [...hidden,draws];
    },require('node:fs').readFileSync(require('node:path').join(__dirname,'../../frontend/crm/watch.js'),'utf8'));
    check(scheduled.join(',')==='0,0,1','CRM cancels deferred scans on hide and resumes after foreground');
    const result=await page.evaluate(source=>{
      let now=Date.parse('2026-03-08T06:59:59Z'),formats=0,reads=0;
      const rows={},anchors=[];
      for(let i=0;i<40;i++){
        const row=document.createElement('div');
        row.className='module-conversation-list__item--contact-or-conversation';
        row.dataset.id=i;
        row.innerHTML='<span class="module-conversation-list__item--contact-or-conversation__content__header">Example</span>';
        anchors.push(row.firstChild);
        document.body.append(row);
        rows['signal:'+i]={timezone:'America/New_York'};
      }
      const mockDate=class extends Date {constructor(){super(now);}};
      const factory=new Function('Date','Intl','CRM_SITE','loadAll','getCurrentName','GM_setClipboard',
        source+'\nreturn {drawBriefs,briefRows};');
      const {drawBriefs,briefRows}=factory(mockDate,{DateTimeFormat:class extends Intl.DateTimeFormat{
        constructor(...args){super(...args);formats++;}
      }},'signalDesktop',()=>rows,()=>'',()=>{throw Error('unexpected clipboard request');});
      const time=i=>briefRows.get(anchors[i]).clock.textContent;
      for(let i=0;i<10;i++)drawBriefs();
      const cold=formats,before=time(0);
      now+=1000;
      drawBriefs();
      const after=time(0);
      rows['signal:0'].timezone='UTC';
      drawBriefs();
      const changed=time(0),other=time(1);
      const row=anchors[0].parentElement,rects=row.getClientRects.bind(row);
      row.getClientRects=()=>{reads++;return rects();};
      for(const key of Object.keys(rows))delete rows[key];
      drawBriefs();
      return {cold,formats,reads,before,after,changed,other,left:document.querySelectorAll('[data-contact-brief]').length};
    },code.slice(begin,end));
    check(result.cold===2 && result.formats===6,'同一时区的 40 行客户摘要，每分钟仅创建一对时间格式器');
    check(result.before.endsWith('01:59') && result.after.endsWith('03:00') &&
      result.changed.endsWith('07:00') && result.other===result.after,'夏令时切换和单独修改时区后每行仍显示正确时间');
    check(!result.reads && !result.left,'清空资料后移除旧摘要，不测量空列表的客户行');
  }finally{await page.close();}
}
(async () => {
  Object.assign(store, {
    [CRM]: {
      'wa:88001122@lid': { name: 'Anna', notes: 'met in March', siteLabel: 'Anna', records: [{ id: 'old1', time: 1700000000000, content: 'asked about prices' }] },
      'wa:15551234567@c.us': { name: 'Anna Brown', timezone:'America/New_York', siteLabel: 'Anna', records: [{ id: 'new1', time: 1710000000000, content: 'sent catalog' }] },
      'msgr:123': { name: '', siteLabel: 'Bob Smith', records: [{ id: 'm1', time: 1700000000000, content: 'old thread note' }] },
      'msgr:555': { name: 'Carol', siteLabel: 'Carol', records: [{id:'m1',time:1700000000000,content:'different details'}] },
      'msgr:888': { name: '', siteLabel: 'Bob Smith', records: [{ id: 'z1', time: 1600000000000, content: 'another bob' }] },
    },
    'bt:wa-lid-alias': { '88001122@lid': '15551234567@c.us' },
  });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  await briefRefresh(browser);
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  let html = '';
  for (const host of ['web.whatsapp.com', 'www.messenger.com'])
    await ctx.route('https://' + host + '/**', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
  const page = await ctx.newPage();
  const s = await ctx.newCDPSession(page); const log = []; await attach(s, log);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  let importMode = '1';
  page.on('dialog', d => d.type()==='prompt' ? d.accept(importMode) : d.accept());
  async function openPanel(url, body) {
    html = doc(body); await page.goto(url);
    await page.waitForSelector('#wa-crm-toggle', { state: 'attached', timeout: 15000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('wa-crm-toggle').click());
    await page.waitForTimeout(2500);
  }

  // Run the host's actual storage expressions in the injected isolated world.
  // An absent key initializes a window. An explicit empty table represents deletions.
  const hostSource=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../src/Core/Core.D2_Crm.cs'),'utf8');
  const hostRead=async name=>{
    const raw=hostSource.match(new RegExp('string '+name+' = \\$"([^"]+)";'))[1];
    const expression=raw.replaceAll('{CRM_DATA_KEY}',CRM).replaceAll('{{','{').replaceAll('}}','}');
    const {frameTree}=await s.send('Page.getFrameTree');
    const {executionContextId}=await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const result=await s.send('Runtime.evaluate',{contextId:executionContextId,expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
    return result.result.value;
  };
  await openPanel('https://web.whatsapp.com/', WA);
  await page.waitForFunction(()=>document.querySelectorAll('[data-contact-brief]').length===2);
  check(await page.locator('.message-in time').innerText()==='05:15','客户时区换算');
  check(await page.locator('.message-in time').getAttribute('datetime')==='2026-01-01T10:15:00Z','保留原时间');
  const search=page.getByLabel('搜索本客户的跟进内容或日期');
  const timeline=page.locator('#wa-crm-body .crm-timeline');
  const record=timeline.locator('.crm-rec2').last();
  check((await record.innerText()).includes('asked about prices'),'合并记录按时间排列');
  await record.getByRole('button',{name:'编辑',exact:true}).click();
  await record.locator('textarea').fill('unsaved edit');
  await search.fill('CATALOG 2024-03');
  check(await record.isHidden() && await timeline.getByText('sent catalog').isVisible(),'按月份和关键词筛选');
  await search.fill('not found');
  check(await timeline.locator('.crm-rec2:visible').count()===0,'无匹配时不展示其他跟进');
  await search.fill('');
  check(await record.locator('textarea').inputValue()==='unsaved edit','清空筛选后仍可编辑原来的文字');
  await record.getByRole('button',{name:'取消',exact:true}).click();
  await page.evaluate(()=>{document.querySelector('#pane-side [data-id]').dataset.id='98888888888@c.us';});
  await page.waitForFunction(()=>!document.querySelector('#pane-side [data-contact-brief]'));
  const wa = store[CRM];
  check(!wa['wa:88001122@lid'], 'WhatsApp：旧编号（@lid）的记录已并走');
  const anna = wa['wa:15551234567@c.us'] || {};
  check((anna.records || []).map(r => r.id).join() === 'new1,old1', 'WhatsApp：两份跟进记录都在（' + (anna.records || []).map(r => r.id).join() + '）');
  check(anna.name === 'Anna Brown' && /met in March/.test(anna.notes) && /资料姓名：Anna/.test(anna.notes), 'WhatsApp：当前姓名不变，旧姓名和备注写进备注');
  check((store['bt:crm:trash'] || [])[0]?.key === 'wa:88001122@lid', 'WhatsApp：原资料进了回收站');
  check(await page.locator('#wa-crm-body').getByText('asked about prices').count() > 0, 'WhatsApp：面板里显示并过来的旧跟进');

  await openPanel('https://www.messenger.com/e2ee/t/777', MSGR);
  // 另一个同名但不是同一人的记录：点“不是同一个人”后不再提示
  check(await page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' }).count() === 2, 'Messenger：两条同名旧记录都提示');
  await page.locator('#wa-crm-body .crm-same-row').filter({ has: page.locator('[title*="another bob"]') }).getByRole('button', { name: '不是同一个人' }).click();
  await page.waitForTimeout(500);
  check(await page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' }).count() === 1, '不是同一个人：这条不再提示');
  check(!!store['bt:crm-not-same']?.['msgr:777|msgr:888'], '记住了“不是同一个人”');
  const suggest = page.locator('#wa-crm-body button', { hasText: '发现同名旧记录' });
  check(await suggest.count() === 1, 'Messenger 加密聊天换了编号：提示同名旧记录');
  await suggest.click(); await page.waitForTimeout(1500);
  check(!store[CRM]['msgr:123'] && (store[CRM]['msgr:777']?.records || []).some(r => r.id === 'm1') && !!store[CRM]['msgr:888'], 'Messenger：确认后旧记录合并到新会话，另一个同名的不动');

  await page.locator('#wa-crm-body button', { hasText: '找回记录' }).click();
  // The dialog exists before the asynchronous trash read populates its list.
  await page.waitForSelector('#crm-recover .crm-recover-head');
  const rec = page.locator('#crm-recover');
  check(await rec.getByText('[Messenger] Carol').count() === 1, '找回记录：列出同网站的其他客户');
  check(await rec.getByText('已删除 / 已合并（1）').count() === 1, '找回记录：只列同网站的回收站（Messenger 1 份）');
  await rec.locator('.crm-list-item', { hasText: 'Carol' }).getByRole('button', { name: '合并到当前' }).click();
  await page.waitForTimeout(1200);
  check(!store[CRM]['msgr:555'] && (store['bt:crm:trash'] || []).some(e => e.key === 'msgr:555'), '找回记录：合并其他客户，原资料进回收站');
  await page.locator('#wa-crm-body button', { hasText: '找回记录' }).click();
  // The dialog exists before the asynchronous trash read populates its list.
  await page.waitForSelector('#crm-recover .crm-recover-head');
  const versions=()=>store[CRM]['msgr:777'].records.map(r=>r.content);
  check(versions().includes('different details') && versions().includes('old thread note'),'合并客户时同号异文都保留');
  await page.locator('#crm-recover .crm-recover-search').fill('old thread');
  check(await page.locator('#crm-recover .crm-list-item').count() === 1, '找回记录：能搜跟进内容');
  await rec.getByRole('button',{name:'恢复到当前'}).click();
  await rec.waitFor({state:'hidden'});
  check(versions().filter(x=>x==='old thread note').length===1 && versions().includes('different details'),'再次恢复不会复制相同记录');

  // 每页都有自己的后台队列。让第二页在第一页读完、回写前提交，验证过期应答与输入恢复。
  const other=await ctx.newPage();
  const otherSession=await ctx.newCDPSession(other);
  await attach(otherSession,[]);
  await other.goto('https://www.messenger.com/e2ee/t/888');
  await other.waitForSelector('#wa-crm-toggle',{state:'attached'});
  await other.evaluate(()=>document.getElementById('wa-crm-toggle').click());
  const text=p=>p.locator('#wa-crm-body .crm-composer textarea');
  const add=p=>p.getByRole('button',{name:'添加记录',exact:true});
  await text(other).fill('other page');
  await text(page).fill('first page');
  hooks.beforeStorageSet=async items=>{
    if(!(CRM in items))return;
    delete hooks.beforeStorageSet;
    await add(other).click();
    await other.getByText('other page',{exact:true}).waitFor();
  };
  await add(page).click();
  await page.waitForFunction(()=>!document.querySelector('#wa-crm-body .crm-composer button').disabled);
  const otherRows=()=>store[CRM]['msgr:888'].records.filter(r=>r.content==='other page').length;
  check(otherRows()===1 && await text(page).inputValue()==='first page' &&
    (await page.locator('#wa-crm-status').innerText()).includes('保存失败'),'两页交错写入不得覆盖另一页，保留本页输入并报告冲突');
  await add(page).click();
  await page.getByText('first page',{exact:true}).waitFor();
  check(otherRows()===1 && versions().filter(x=>x==='first page').length===1,'读新表后重试，两个客户各保留一条新记录');

  // The old textarea remains reachable from the pending click handler even
  // after closing and reopening the panel has replaced the whole editor.
  const rebuild=async()=>{
    const prior=await text(page).elementHandle();
    await page.evaluate(()=>{
      const toggle=document.getElementById('wa-crm-toggle');
      toggle.click();toggle.click();
    });
    await page.waitForFunction(node=>!node.isConnected,prior);
    await prior.dispose();
    await text(page).waitFor();
  };
  for(const next of ['new draft after rebuild','same text after rebuild','']){
    const content=next==='same text after rebuild'?next:next?'saved before rebuild':'saved without new edits';
    await text(page).fill(content);
    const oldButton=await add(page).elementHandle();
    const pending=Promise.withResolvers(),started=Promise.withResolvers();
    hooks.beforeStorageSet=async items=>{
      if(!(CRM in items))return;
      delete hooks.beforeStorageSet;
      started.resolve();
      await pending.promise;
    };
    try{
      await add(page).click();
      await started.promise;
      await rebuild();
      check(await add(page).isDisabled(),'CRM 保存跟进时重建面板不能重复提交 '+content);
      if(next){
        await text(page).fill('');
        await text(page).fill(next);
      }
    }finally{pending.resolve();delete hooks.beforeStorageSet;}
    await page.waitForFunction(node=>!node.disabled,oldButton);
    await oldButton.dispose();
    check(await text(page).inputValue()===next && await add(page).isEnabled() &&
      await timeline.getByText(content,{exact:true}).count()===1,
      'CRM 回执只更新当前面板的已提交记录 '+content);
    await rebuild();
    check(await text(page).inputValue()===next && versions().filter(row=>row===content).length===1,
      'CRM 迟到的回执不能删除重建后输入的跟进草稿 '+content);
    await text(page).fill('');
  }

  // A new record receipt must not replace a different row's active IME.
  {
    const pending=Promise.withResolvers(),started=Promise.withResolvers();
    hooks.beforeStorageSet=async items=>{
      if(!(CRM in items))return;
      delete hooks.beforeStorageSet;
      started.resolve();
      await pending.promise;
    };
    let composing;
    try{
      await text(page).fill('arrival during composition');
      await add(page).click();
      await started.promise;
      await timeline.locator('.crm-rec2').filter({hasText:'saved before rebuild'})
        .getByRole('button',{name:'编辑',exact:true}).click();
      const box=timeline.locator('textarea');
      await box.focus();
      await box.selectText();
      composing=await box.elementHandle();
      await s.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
      check(await box.inputValue()==='ni','CRM 合成选字开始');
    }finally{pending.resolve();delete hooks.beforeStorageSet;}
    await page.waitForFunction(()=>!document.querySelector('#wa-crm-body .crm-composer button').disabled);
    check(await composing.evaluate(n=>n.isConnected && document.activeElement===n),
      'CRM 另一行回执不能替换正在选字的编辑器');
    await s.send('Input.insertText',{text:'你'});
    await composing.dispose();
    await timeline.getByText('arrival during composition',{exact:true}).waitFor();
    check(await timeline.locator('textarea').inputValue()==='你','CRM 选字提交后保留实际输入');
    await timeline.getByRole('button',{name:'取消',exact:true}).click();
  }

  // The record can remain on screen after its original row has been
  // detached. The receipt must update the replacement, including on delete.
  for(const deleting of [false,true]){
    const value=deleting?'edited before reopening':'saved without new edits';
    const row=timeline.locator('.crm-rec2').filter({hasText:value});
    const oldCard=await row.elementHandle();
    const index=await oldCard.evaluate(el=>[...el.parentElement.children].indexOf(el));
    const current=timeline.locator('.crm-rec2').nth(index);
    if(!deleting){
      await current.getByRole('button',{name:'编辑',exact:true}).click();
      await current.locator('textarea').fill('edited before reopening');
    }
    const pending=Promise.withResolvers(),started=Promise.withResolvers();
    hooks.beforeStorageSet=async items=>{
      if(!(CRM in items))return;
      delete hooks.beforeStorageSet;
      started.resolve();
      await pending.promise;
    };
    let liveCard;
    try{
      await current.getByRole('button',{name:deleting?'删除':'保存修改',exact:true}).click();
      await started.promise;
      await rebuild();
      liveCard=await current.elementHandle();
      check(await current.getByRole('button',{name:deleting?'编辑':'保存修改',exact:true}).isDisabled() &&
        await current.getByRole('button',{name:'删除',exact:true}).isDisabled(),
        'CRM 重建后同一条跟进不能再次操作 '+value);
    }finally{pending.resolve();delete hooks.beforeStorageSet;}
    await page.waitForFunction(([old,live])=>!old.parentNode || !live.isConnected,[oldCard,liveCard]);
    await oldCard.dispose();await liveCard.dispose();
    const count=deleting?0:1;
    check(await timeline.getByText('edited before reopening',{exact:true}).count()===count &&
      versions().filter(v=>v==='edited before reopening').length===count,
      'CRM 旧行回执应同步当前时间线 '+value);
    await rebuild();
  }

  // Visibility can resume while the newly reopened view awaits a profile
  // receipt. Count live clocks in the packaged isolated world, not ticks.
  {
    const {frameTree}=await s.send('Page.getFrameTree');
    const {executionContextId:contextId}=await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const inPage=async expression=>{
      const result=await s.send('Runtime.evaluate',{contextId,expression,returnByValue:true});
      if(result.exceptionDetails)throw Error(result.exceptionDetails.text);
      return result.result.value;
    };
    await inPage(`(()=>{
      const start=globalThis.setInterval,stop=globalThis.clearInterval,active=new Set();
      globalThis.setInterval=(fn,ms,...args)=>{
        const id=start.call(window,fn,ms,...args);
        if(ms===1000 && fn.name==='clock')active.add(id);
        return id;
      };
      globalThis.clearInterval=id=>{active.delete(id);stop.call(window,id);};
      globalThis.clockProbe={active,restore(){globalThis.setInterval=start;globalThis.clearInterval=stop;delete globalThis.clockProbe;}};
    })()`);
    const pending=Promise.withResolvers(),started=Promise.withResolvers();
    hooks.beforeStorageSet=async items=>{
      if(!(CRM in items))return;
      delete hooks.beforeStorageSet;
      started.resolve();
      await pending.promise;
    };
    try{
      await page.getByLabel('职业',{exact:true}).fill('clock fixture');
      const reopening=rebuild();
      await started.promise;
      await inPage(`(()=>{
        Object.defineProperty(document,'hidden',{value:true,configurable:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      })()`);
      check(await inPage('clockProbe.active.size')===1,'CRM 等待回执期间回到前台，客户时钟恢复');
      pending.resolve();
      await reopening;
      const open=await inPage('clockProbe.active.size');
      await page.evaluate(()=>document.getElementById('wa-crm-toggle').click());
      const closed=await inPage('clockProbe.active.size');
      check(open===1 && closed===0,'CRM 重建后只保留一个客户时钟，关闭后全部释放 '+open+' / '+closed);
    }finally{
      pending.resolve();
      delete hooks.beforeStorageSet;
      await inPage('clockProbe.restore()');
    }
    await page.evaluate(()=>document.getElementById('wa-crm-toggle').click());
    await text(page).waitFor();
  }

  const fixtureBytes=data=>Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
  const invalidBytes=data=>{
    const bytes=fixtureBytes(data);
    const index=bytes.indexOf('sample');
    if(index<0)throw Error('fixture label missing');
    bytes[index]=255;
    return bytes;
  };
  const importAll=async (mode, table)=>{
    importMode=mode;
    const backup=page.locator('#wa-crm-body .crm-backup');
    await backup.evaluate(el=>{el.open=true;});
    const chooser=page.waitForEvent('filechooser');
    await backup.getByText('导入全部备份',{exact:true}).click();
    const result=page.waitForEvent('dialog',{predicate:d=>d.type()==='alert'});
    await (await chooser).setFiles(typeof table==='string' ? table :
      {name:'fixture.json',mimeType:'application/json',buffer:fixtureBytes(table)});
    return (await result).message();
  };
  const intact=structuredClone(store[CRM]);
  const fs=require('node:fs/promises'),path=require('node:path');
  const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'crm-size-'));
  const large=path.join(dir,'large.json');
  try {
    await fs.writeFile(large,'{}');
    await fs.truncate(large,60*1024*1024+1);
    const previous=JSON.stringify(store['bt:crm:before-replace']);
    const message=await importAll('2',large);
    check(message.includes('60 MiB') && JSON.stringify(store[CRM])===JSON.stringify(intact) &&
      previous===JSON.stringify(store['bt:crm:before-replace']),'CRM oversized backup refused before decode or replacement');
  } finally { await fs.unlink(large);await fs.rmdir(dir); }
  for (const mode of ['1','2']) {
    const previous=JSON.stringify(store['bt:crm:before-replace']);
    const message=await importAll(mode,invalidBytes({'msgr:1234':{name:'sample'}}));
    check(message.includes('编码') && JSON.stringify(store[CRM])===JSON.stringify(intact) &&
      previous===JSON.stringify(store['bt:crm:before-replace']),'CRM invalid bytes preserve table and rollback '+mode);
    store[CRM]=structuredClone(intact);
  }
  for(const [mode,bad] of [['1',{records:[null]}],['2',null],['2',{records:[{id:'one',content:'a'},{id:'one',content:'b'}]}]]){
    store[CRM]=structuredClone(intact);
    const message=await importAll(mode,{'msgr:11':{name:'new'},'msgr:12':bad});
    check(message.includes('失败') && JSON.stringify(store[CRM])===JSON.stringify(intact),
      '面板导入全部备份拒绝损坏客户或记录，不写入过滤后的表，模式 '+mode);
  }
  store[CRM]=structuredClone(intact);
  const good={'msgr:11':{name:'new',records:[{time:1,content:'old version'}]}};
  const legacyTable=JSON.stringify({'msgr:1234':{name:'示例'}});
  for(const swap of [false,true]){
    const utf16=Buffer.from('\uFEFF'+legacyTable,'utf16le');
    const result=await importAll('1',swap?utf16.swap16():utf16);
    check(result.includes('成功') && store[CRM]['msgr:1234']?.name==='示例','CRM legacy UTF-16 with BOM '+swap);
  }
  store[CRM]=structuredClone(intact);
  hooks.legacyStorage=true;
  check((await importAll('1',good)).includes('成功') && store[CRM]['msgr:11'].records.length===1 &&
    !!store[CRM]['msgr:777'],'旧宿主仍可合并无编号的旧版跟进');
  delete hooks.legacyStorage;
  const current=structuredClone(store[CRM]);
  const backupPanel=page.locator('#wa-crm-body .crm-backup');
  await backupPanel.evaluate(el=>{el.open=true;});
  const download=page.waitForEvent('download');
  await backupPanel.getByText('导出全部备份',{exact:true}).click();
  const exported=JSON.parse(await require('node:fs/promises').readFile(await (await download).path(),'utf8'));
  check(JSON.stringify(exported)===JSON.stringify(current),'面板直接导出的文件只含完整客户表');
  check((await importAll('2',good)).includes('成功') && Object.keys(store[CRM]).length===1 &&
    JSON.stringify(store['bt:crm:before-replace'].data)===JSON.stringify(current),'面板整体替换保留完整前一版');
  check((await importAll('2',exported)).includes('成功') && versions().includes('first page'),'面板备份可重新导入');
  // 导出时读到的表和后台执行替换时读到的表之间，另一页可能已保存了新跟进。
  const rollback=JSON.stringify(store['bt:crm:before-replace']);
  for(const legacy of [false,true]){
    hooks.legacyStorage=legacy;
    const note=legacy?'legacy after backup':'after backup';
    let acknowledged;
    await text(other).fill(note);
    hooks.afterStorageGet=async request=>{
      if(request.keys?.length!==1 || request.keys[0]!==CRM)return;
      delete hooks.afterStorageGet;
      await add(other).click();
      await other.getByText(note,{exact:true}).waitFor();
      acknowledged=JSON.stringify(store[CRM]);
    };
    const conflict=await importAll('2',good);
    check(conflict.includes('备份后已变化') && store[CRM]['msgr:888']?.records.filter(r=>r.content===note).length===1 &&
      JSON.stringify(store[CRM])===acknowledged && JSON.stringify(store['bt:crm:before-replace'])===rollback,
      '面板备份后另一页已保存的跟进不得被整体替换，原恢复点不变，'+(legacy?'旧宿主':'版本化宿主'));
  }
  delete hooks.legacyStorage;
  await other.close();
  const rows=store[CRM]['msgr:777'].records;
  rows.push({...rows[0],content:'unreadable duplicate'});
  const saved=JSON.stringify(store[CRM]);
  await openPanel('https://www.messenger.com/e2ee/t/777', MSGR);
  const edit=page.locator('#wa-crm-body .crm-rec2').first();
  await edit.getByRole('button',{name:'编辑',exact:true}).click();
  await edit.locator('textarea').fill('keep this change');
  await edit.getByRole('button',{name:'保存修改'}).click();
  await page.locator('#wa-crm-status').filter({hasText:'保存失败'}).waitFor();
  check(await edit.locator('textarea').inputValue()==='keep this change' && JSON.stringify(store[CRM])===saved,
        '损坏的跟进记录不被普通编辑覆盖，保留正在编辑的文字');
  const sig=()=>hostRead('CRM_SIG_JS'), snapshot=()=>hostRead('CRM_READ_JS');
  check(JSON.stringify((await snapshot())[CRM])===saved,'宿主读取时保留损坏行供核验');
  delete store[CRM];
  const absent=await sig();
  check(!!absent && !Object.hasOwn(await snapshot(),CRM),'宿主区分本机从未创建的客户表');
  store[CRM]={};
  const cleared=await sig();
  check(!!cleared && absent!==cleared && JSON.stringify((await snapshot())[CRM])==='{}','明确清空仍能同步');
  store[CRM]=null;
  check((await snapshot())[CRM]===null && (await sig())!==cleared,'异常空值不会映射为清空指令');
  store[CRM]={'msgr:777':{name:'Bob',records:[{content:' old note '}]}};
  await openPanel('https://www.messenger.com/e2ee/t/777',MSGR);
  const legacy=page.locator('#wa-crm-body .crm-rec2').first();
  await legacy.getByRole('button',{name:'编辑',exact:true}).click();
  await legacy.locator('textarea').fill('edited legacy');
  await legacy.getByRole('button',{name:'保存修改'}).click();
  await page.waitForFunction(()=>document.querySelector('#wa-crm-status').textContent.includes('保存失败') ||
    document.querySelector('#wa-crm-body .crm-rec2 div')?.textContent==='edited legacy');
  check(versions().length===1 && versions()[0]==='edited legacy','无时间或编号且带空格的历史跟进仍能原位编辑');
  const singleFile=async data=>{
    const chooser=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'导入到当前联系人',exact:true}).click();
    await (await chooser).setFiles({name:'contact.json',mimeType:'application/json',buffer:fixtureBytes(data)});
  };
  const originalContact=JSON.stringify(store[CRM]);
  const firstDialog=page.waitForEvent('dialog');
  await singleFile(invalidBytes({fields:{job:'sample'}}));
  const alert=await firstDialog;
  check(alert.type()==='alert' && alert.message().includes('编码') && JSON.stringify(store[CRM])===originalContact,
    'CRM invalid bytes refused before contact merge');
  await singleFile({fields:{name:'',city:'Paris'},note:'fixture',records:[{id:'imported',time:1,content:'from file'}]});
  await page.getByText('from file',{exact:true}).waitFor();
  const merged=store[CRM]['msgr:777'];
  check(merged.name==='Bob' && merged.city==='Paris' && merged.notes==='fixture' &&
    merged.records.some(r=>r.id==='imported' && r.content==='from file'),'单客户导入补空字段，保留原姓名和跟进编号');
  const beforeSingle=JSON.stringify(store[CRM]);
  const failed=page.waitForEvent('dialog',{predicate:d=>d.type()==='alert'});
  await singleFile({fields:{job:'ignored'},records:[null]});
  check((await failed).message().includes('失败') && JSON.stringify(store[CRM])===beforeSingle,'单客户导入遇到坏记录不落半份资料');
  // 后台在另一个窗口提交，当前页仍在输入，不能拿后台新值当成已经展示过的基线。
  const saveProfile=async()=>{
    await page.getByRole('button',{name:'立即保存',exact:true}).click();
    await page.waitForFunction(()=>/保存失败|已保存|草稿尚未/.test(document.querySelector('#wa-crm-status').textContent));
  };
  await legacy.getByRole('button',{name:'编辑',exact:true}).click();
  await legacy.locator('textarea').fill('local revision');
  const external=store[CRM]['msgr:777'].records.find(r=>r.id==='imported');
  external.content='remote revision';
  await page.getByLabel('职业',{exact:true}).fill('local job');
  await saveProfile();
  check(store[CRM]['msgr:777'].job==='local job' && versions().includes('remote revision'),'独立字段保存保留其他窗口的新跟进');
  await legacy.getByRole('button',{name:'保存修改'}).click();
  await page.waitForFunction(()=>document.querySelector('#wa-crm-status').textContent.includes('保存失败') ||
    !document.querySelector('#wa-crm-body .crm-rec2 textarea'));
  check(versions().includes('remote revision') && !versions().includes('local revision') &&
    await legacy.locator('textarea').count()===1 && await legacy.locator('textarea').inputValue()==='local revision',
    '保存其他字段不得让旧跟进草稿覆盖并发修改');
  await openPanel('https://www.messenger.com/e2ee/t/777',MSGR);
  store[CRM]['msgr:777'].city='remote city';
  await text(page).fill('independent note');
  await add(page).click();
  await page.getByText('independent note',{exact:true}).waitFor();
  const city=page.getByLabel('城市',{exact:true});
  await city.fill('local city');
  await saveProfile();
  check(store[CRM]['msgr:777'].city==='remote city' && await city.inputValue()==='local city' &&
    (await page.locator('#wa-crm-status').innerText()).includes('保存失败'),'添加跟进后旧字段不能覆盖并发修改');
  check(!errors.length, '页面没有脚本错误' + (errors.length ? '：' + errors.join(' | ') : ''));
  await require('./crm-review.cjs')(browser);
  await browser.close();
  if (failures.length) { console.error(failures.length + ' failed'); process.exit(1); }
  console.log('PASS CRM no-loss on pages');
})().catch(e => { console.error(e); process.exit(1); });
