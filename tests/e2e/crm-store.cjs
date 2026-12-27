// 客户跟进防丢：合并不覆盖、原资料进回收站、删除可恢复、旧记录被改过时不合并。
// 用法：node tests/e2e/crm-store.cjs <patch 目录>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const patch = process.argv[2];
const ctx = { globalThis: null, JSON, Error, Object, Array, Set, Map, Number, String, Date, Promise };
ctx.globalThis = ctx;
vm.runInNewContext(fs.readFileSync(path.join(patch, 'background/bt-store.js'), 'utf8'), ctx);
const data = {};
const storage = {
  async get(keys) { const out = {}; for (const k of [].concat(keys)) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k])); return out; },
  async set(v) { Object.assign(data, JSON.parse(JSON.stringify(v))); },
};
const store = ctx.BTStorage.create(storage);
const CRM = 'gm:crm:wa-crm-data';
(async () => {
  const lid = { name: 'Anna', city: 'Austin', notes: 'likes cats', siteLabel: 'Anna B', records: [{ id: 'r1', time: 1, content: 'first chat' }] };
  const phone = { name: 'Anna Brown', city: 'Austin', siteLabel: 'Anna B', records: [{ id: 'r2', time: 2, content: 'second chat' }] };
  data[CRM] = { 'wa:111@lid': lid, 'wa:222@c.us': phone, 'msgr:9': { name: 'Bob', records: [] } };
  // 旧记录刚被改过：不合并
  await assert.rejects(store.request({ op: 'crm-merge', from: 'wa:111@lid', into: 'wa:222@c.us', fromBase: { name: 'other' } }), /修改/);
  const r = await store.request({ op: 'crm-merge', from: 'wa:111@lid', into: 'wa:222@c.us', fromBase: lid });
  const c = r.contact;
  assert.equal(c.name, 'Anna Brown', 'current name kept');
  assert.match(c.notes, /likes cats/, 'empty current notes take the old notes');
  assert.match(c.notes, /【合并自 Anna】\n资料姓名：Anna/, 'differing old name is kept in the notes');
  assert.doesNotMatch(c.notes, /城市/, 'equal fields are not repeated');
  assert.equal(c.records.map(x => x.id).join(), 'r2,r1', 'all follow-up records kept');
  assert.ok(!('wa:111@lid' in data[CRM]), 'old key removed after merge');
  assert.equal(data['bt:crm:trash'][0].reason, 'merged');
  // 删除进回收站，能恢复到当前客户
  await store.request({ op: 'crm-delete', key: 'msgr:9', base: data[CRM]['msgr:9'] });
  const t = await store.request({ op: 'crm-trash' });
  assert.equal(t.trash.map(e => e.reason).join(), 'deleted,merged');
  const del = t.trash[0];
  const save=storage.set;
  storage.set=async v=>{if(CRM in v)throw Error('simulated write failure');return save(v);};
  await assert.rejects(store.request({op:'crm-restore',key:del.key,at:del.at,into:'msgr:10'}),/simulated write failure/);
  assert.equal(data['bt:crm:trash'][0].key,del.key);
  assert.ok(!data[CRM]['msgr:10']);
  storage.set=save;
  const back = await store.request({ op: 'crm-restore', key: del.key, at: del.at, into: 'msgr:10' });
  assert.equal(back.contact.name, 'Bob');
  assert.equal(data['bt:crm:trash'].length, 1, 'restored entry leaves the bin');
  await assert.rejects(store.request({ op: 'crm-restore', key: del.key, at: del.at, into: 'msgr:10' }), /回收站/);
  // 合并过的旧资料也能从回收站恢复
  const merged = data['bt:crm:trash'][0];
  await store.request({ op: 'crm-restore', key: merged.key, at: merged.at, into: 'wa:111@lid' });
  assert.equal(data[CRM]['wa:111@lid'].name, 'Anna');
  // 回收站最多 200 份
  for (let i = 0; i < 205; i++) { data[CRM]['x:' + i] = { name: 'n' + i, records: [] }; await store.request({ op: 'crm-delete', key: 'x:' + i, base: data[CRM]['x:' + i] }); }
  assert.equal(data['bt:crm:trash'].length, 200);
  // 导入客户和设置必须共用同一个撤销点。模拟设置配额失败，保留上一次撤销点。
  const local={},undo='bt:data:before-import',origin='https://fixture.test',settings='gm:translate:chat-tr-all-v3:'+origin;
  local[CRM]={old:{name:'Existing'}};local[settings]={lang:'fr',token:'fixture'};local[undo]={at:99};
  let fail=true,writes=0,listener;
  const area={
    get:async keys=>structuredClone(keys==null?local:Object.fromEntries([].concat(keys).filter(k=>k in local).map(k=>[k,local[k]]))),
    set:async items=>{
      writes++;
      if(fail&&settings in items)throw Error('simulated settings quota');
      Object.assign(local,structuredClone(items));
    },
    remove:async keys=>{for(const key of [].concat(keys))delete local[key];}
  };
  const runtime={id:'fixture',getURL:name=>'chrome-extension://fixture/'+name,onMessage:{addListener:fn=>listener=fn}};
  ctx.chrome={runtime,storage:{local:area}};ctx.self=ctx;ctx.__btStore=ctx.BTStorage.create(area);
  for(const file of ['beyond-shell-v2/bt-pack.js','background/bt-data.js']){
    vm.runInNewContext(fs.readFileSync(path.join(patch,file),'utf8'),ctx);
  }
  const send=message=>new Promise(resolve=>assert.equal(listener({channel:'__bt_data_v1',...message},
    {id:runtime.id,url:runtime.getURL('beyond-shell-v2/data.html')},resolve),true));
  const request={op:'import',crm:{mode:'replace',data:{new:{name:'Replacement'}}},settings:{[origin]:{lang:'es'},'https://new.test':{lang:'ja'}}};
  const before=structuredClone(local);
  // 撤销点只有时间、缺少设置或客户行损坏，都不能按空表恢复。
  for(const broken of [{at:99},{at:99,crm:{}},{at:99,crm:null,settings:{}},
      {at:99,crm:{old:{records:[null]}},settings:{}},{at:99,crm:{},settings:[]}]) {
    local[undo]=broken;
    const original=structuredClone(local);
    assert.equal((await send({op:'undo-import'})).ok,false);
    assert.deepEqual(local,original);
    assert.equal(writes,0);
  }
  local[undo]=before[undo];
  // 能导入的撤销点才有意义。原表含同号跟进时，整表替换也必须先停下来。
  local[CRM]={old:{records:[{id:'r',content:'甲'},{id:'r',content:'乙'}]}};
  const damaged=structuredClone(local);
  assert.equal((await send({op:'import',crm:request.crm})).ok,false);
  assert.deepEqual(local,damaged);
  assert.equal(writes,0);
  local[CRM]=before[CRM];
  for(const records of [{},[null],[{id:'r',content:'甲'},{id:'r',content:'乙'}]]){
    const invalid=await send({op:'import',crm:{mode:'replace',data:{old:{records}}}});
    assert.equal(invalid.ok,false);
    assert.equal(writes,0);
    assert.deepEqual(local,before);
  }
  const result=await send(request);
  assert.equal(result.ok,false);
  assert.match(result.error,/simulated settings quota/);
  assert.deepEqual(local,before,'rejected settings must not replace CRM or the prior undo point');
  fail=false;writes=0;
  const invalid=await send({...request,settings:{invalid:{}}});
  assert.equal(invalid.ok,false);assert.equal(writes,0);assert.deepEqual(local,before);
  const success=await send(request);
  assert.equal(success.ok,true);
  assert.equal(writes,1);
  assert.equal(local[CRM].new.name,'Replacement');assert(!local[CRM].old);
  assert.deepEqual(local[settings],{lang:'es',token:'fixture'});
  assert.deepEqual(local['bt:crm:before-replace'].data,before[CRM]);
  assert.deepEqual(local[undo].crm,before[CRM]);
  assert.deepEqual(local[undo].settings[origin],before[settings]);
  const imported=structuredClone(local);
  fail=true;
  assert.equal((await send({op:'undo-import'})).ok,false);
  assert.deepEqual(local,imported);
  fail=false;
  assert.equal((await send({op:'undo-import'})).ok,true);
  assert.equal(local[CRM].old.name,'Existing');assert(!local[CRM].new);
  assert.deepEqual(local[settings],before[settings]);
  assert(!(undo in local));
  assert(!('gm:translate:chat-tr-all-v3:https://new.test' in local));
  console.log('PASS import and undo keep settings, customers and recovery data together');
  console.log('PASS CRM no-loss: lossless merge, recycle bin, restore, stale-merge refusal');
})().catch(e => { console.error(e); process.exit(1); });
