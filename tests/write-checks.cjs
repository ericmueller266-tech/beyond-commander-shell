'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../frontend/core/write-checks.js'),'utf8');
const create = vm.runInNewContext(source+'\ncreateWriteChecks');

function setup(onWait) {
  const el={value:'Approved'}, delays=[];
  const checks=create({
    sleep:async ms=>{delays.push(ms);onWait?.(el,ms);},
    same:(field,text)=>field.value===text
  });
  return {el,delays,checks,paste:(confirm,check=()=>{},handled=true)=>
    checks.waitForPaste(el,'Approved',check,handled,confirm)};
}

test('fresh writes overlap the host read but cannot finish before the editor settles',async()=>{
  let release,started=0,finished=false;
  const wait=new Promise(resolve=>{release=resolve;});
  const el={value:'Approved'};
  const checks=create({sleep:ms=>{assert.equal(ms,80);return wait;},same:(n,t)=>n.value===t});
  const write=checks.verifyWritten(el,'Approved',()=>{},async()=>{started++;return true;})
    .then(()=>{finished=true;});
  await Promise.resolve();
  assert.equal(started,1);
  assert.equal(finished,false);
  el.value='stale';
  release();
  await assert.rejects(write,/输入内容已变化/);
  const late=setup();
  let reads=0;
  assert(await late.paste(async()=>++reads===2));
  assert.deepEqual(late.delays,[80]);
});

test('only a synchronous paste with model evidence avoids the polling delay',async()=>{
  const quick=setup();
  assert.equal(await quick.paste(async()=>true),true);
  assert.deepEqual(quick.delays,[80]);
  const unconfirmed=setup();
  assert.equal(await unconfirmed.paste(async()=>false),true);
  assert.deepEqual(unconfirmed.delays,[80,60,160,240]);
  const ordinary=setup();
  assert.equal(await ordinary.paste(),true);
  assert.deepEqual(ordinary.delays,[60,80,160,240]);
  const clear=setup();
  clear.el.value='';
  await clear.checks.verifyWritten(clear.el,'');
  assert.deepEqual(clear.delays,[80,160,240]);
});

test('asynchronous and ignored pastes preserve polling and retry boundaries',async()=>{
  const late=setup((el,ms)=>{if(ms===120)el.value='Approved';});
  late.el.value='';
  assert.equal(await late.paste(async()=>true),true);
  assert.deepEqual(late.delays,[60,120,80]);
  const ignored=setup();
  ignored.el.value='';
  assert.equal(await ignored.paste(async()=>true),false);
  assert.deepEqual(ignored.delays,[60,120,200,300,400]);
  const native=setup();
  assert.equal(await native.paste(async()=>true,()=>{},false),true);
  assert.deepEqual(native.delays,[120,80]);
});

test('text and conversation must still match on both sides of the model check',async()=>{
  for(const moment of [80,60,160,240]){
    const t=setup((el,ms)=>{if(ms===moment)el.value='旧草稿';});
    await assert.rejects(t.paste(async()=>false),/输入内容已变化/);
  }
  const t=setup();
  await assert.rejects(t.paste(async()=>{t.el.value='edited';return true;}),/输入内容已变化/);
  let active=true;
  await assert.rejects(setup().paste(async()=>{active=false;return true;},
    ()=>{if(!active)throw Error('chat changed');}),/chat changed/);
});
