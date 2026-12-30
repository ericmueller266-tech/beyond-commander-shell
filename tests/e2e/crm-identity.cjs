'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {attach,store,hooks}=require('./inject-host.cjs');
const table='gm:crm:wa-crm-data', legacy='wa:name:Alex';
const key=n=>'wa:1555123456'+n+'@c.us';
const record=notes=>({notes,name:'Alex',siteLabel:'Alex',records:[]});
const errors=[];
(async()=>{
  store[table]={[legacy]:record('legacy only'),[key(1)]:record('first'),[key(2)]:record('second')};
  store['bt:wa-name-bind']={Alex:true};
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1400,height:900}});
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:
      '<!doctype html><meta charset="utf-8"><div id="app"><div id="side"></div><div id="main">'+
      '<header><span title="Alex" dir="auto">Alex</span><a id="identity"></a></header>'+
      '<div data-id="bare"></div><footer><div contenteditable="true" role="textbox"></div></footer></div></div>'}):r.abort());
    await attach(await page.context().newCDPSession(page),[]);
    await page.goto('https://web.whatsapp.com/');
    await page.locator('#wa-crm-toggle').evaluate(el=>el.click());
    const field='.crm-sec-profile textarea';
    await page.waitForFunction(selector=>document.querySelector(selector) ||
      document.querySelector('#wa-crm-body')?.innerText.includes('没有读到客户编号'),field,{timeout:10000});
    assert.equal(await page.locator(field).count(),0,'name-only binding exposed another customer');
    assert.equal(await page.getByRole('button',{name:'查看所有客户',exact:true}).count()>0,true);
    const identify=n=>page.locator('#identity').evaluate((el,id)=>{el.href='https://wa.me/1555123456'+id;},n);
    const expectNotes=notes=>page.waitForFunction(([selector,text])=>document.querySelector(selector)?.value===text,[field,notes],{timeout:8000});
    await identify(1);await expectNotes('first');
    let writes=0;
    hooks.beforeStorageSet=async items=>{if(table in items)writes++;};
    await page.locator(field).evaluate(el=>{
      el.focus();el.value='edited first';el.dispatchEvent(new Event('input',{bubbles:true}));
      el.blur();
      if(!document.querySelector('#wa-crm-status').textContent.includes('正在保存'))throw Error('edit still debounced at focus loss');
    });
    await identify(2);await expectNotes('second');
    assert.equal(store[table][key(1)].notes,'edited first');
    assert.equal(store[table][key(2)].notes,'second');
    assert.equal(store[table][legacy].notes,'legacy only');
    assert.equal(writes,1);
    delete hooks.beforeStorageSet;
    // WhatsApp updates its header and its message history in separate renders.
    // Neither the old record nor a newly learned alias is safe during that gap.
    await page.locator('#main [data-id]').evaluate(el=>{
      el.dataset.id='false_15551234562@c.us_prev';
      el.insertAdjacentHTML('afterend','<div id="oldLid" data-id="true_88888888@lid_prev"></div>');
      document.querySelector('#identity').href='https://wa.me/15551234561';
    });
    const unbound=()=>page.waitForFunction(selector=>!document.querySelector(selector) &&
      document.querySelector('#wa-crm-body')?.innerText.includes('没有读到客户编号'),field,{timeout:6000});
    await unbound();
    assert.equal(store['bt:wa-lid-alias']?.['88888888@lid'],undefined);
    await page.locator('#oldLid').evaluate(el=>el.remove());
    await page.locator('#main [data-id]').evaluate(el=>el.dataset.id='false_15551234561@c.us_now');
    await expectNotes('edited first');
    await page.locator('#identity').evaluate(el=>{const link=el.cloneNode();link.id='other';link.href='https://wa.me/15551234562';el.after(link);});
    await unbound();
    await page.locator('#other').evaluate(el=>el.remove());
    await expectNotes('edited first');
    // A recycled history may contain the next contact's private ID while
    // the header and first message still agree on the previous phone.
    await page.locator('#main [data-id]').evaluate(el=>{
      el.insertAdjacentHTML('afterend','<div id="nextLid" data-id="true_99999999@lid_next"></div>');
    });
    const deadline=Date.now()+6000;
    while(Date.now()<deadline && await page.locator(field).count()){
      assert.equal(store['bt:wa-lid-alias']?.['99999999@lid'],undefined,'mixed message rows must not link two customers');
      await page.waitForTimeout(50);
    }
    await unbound();
    await page.locator('#nextLid').evaluate(el=>el.remove());
    await expectNotes('edited first');
    assert.equal(store['bt:wa-lid-alias']?.['99999999@lid'],undefined);
    await page.locator('#main [data-id]').evaluate(el=>el.dataset.id='bare');
    await page.locator('#identity').evaluate(el=>el.removeAttribute('href'));
    await unbound();
    assert.equal(store[table][key(2)].notes,'second');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error('::error::'+e.message.split('\n')[0]);process.exitCode=1;});
