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
  // 从同一个客户的历史副本恢复时，保留修改前后的正文；原样恢复不能再复制一条。
  const record=(id,content)=>({id,time:42,content});
  const archived={records:[record('shared','prior'),record('unchanged','same')]};
  const active={records:[record('shared','revised'),record('unchanged','same'),record('shared:copy:1','occupied')]};
  data[CRM].customer={...active,name:'local'};
  const merge={op:'crm-import',mode:'merge',data:{customer:{...archived,name:'other',city:'Paris'}}};
  await store.request(merge);
  await store.request(merge);
  const customer=data[CRM].customer;
  assert.equal(customer.name,'local');
  assert.equal(customer.city,'Paris');
  assert.deepEqual(customer.records.map(r=>r.content).sort(),['occupied','prior','revised','same']);
  assert.equal(new Set(customer.records.map(r=>r.id)).size,4);
  console.log('PASS merge import keeps both versions of a follow-up across repeated imports');
  data[CRM].live=active;
  data[CRM].old=archived;
  await store.request({op:'crm-merge',from:'old',into:'live',fromBase:archived});
  const versions=()=>data[CRM].live.records;
  assert.deepEqual(versions().map(r=>r.content).sort(),['occupied','prior','revised','same']);
  assert.equal(new Set(versions().map(r=>r.id)).size,4);
  const trash=data['bt:crm:trash'];
  const restore={op:'crm-restore',key:'old',at:trash[0].at,into:'live'};
  await store.request(restore);
  assert.equal(versions().length,4);
  assert.equal(data['bt:crm:trash'].length,0);
  data['bt:crm:trash']=[{key:'old',value:{records:[record('shared','earlier')]},at:restore.at}];
  await store.request(restore);
  assert.deepEqual(versions().map(r=>r.content).sort(),['earlier','occupied','prior','revised','same']);
  const healthy=data[CRM].live;
  data[CRM].live={records:[null]};
  data['bt:crm:trash']=[{key:'old',value:archived,at:restore.at}];
  const snapshot=structuredClone(data);
  await assert.rejects(store.request(restore),/跟进/);
  assert.deepEqual(data,snapshot);
  data[CRM].live=healthy;
  for(const broken of [{records:[null]},{records:[record('a','one'),record('a','two')]},null]){
    data['bt:crm:trash']=[{key:'old',value:broken,at:restore.at}];
    const saved=structuredClone(data);
    await assert.rejects(store.request(restore),/资料|跟进|客户/);
    assert.deepEqual(data,saved);
  }
  data['bt:crm:trash']=[];
  console.log('PASS same ID preserves both versions, damaged trash retained, repeat recovery deduplicated');
  data['bt:crm:trash']={damaged:[{key:'old',value:archived}]};
  for(const op of ['crm-delete','crm-merge','crm-trash']){
    const before=structuredClone(data);
    await assert.rejects(store.request({op,from:'live',into:'target',key:'live',base:healthy,fromBase:healthy}),/回收站/);
    assert.deepEqual(data,before);
  }
  data['bt:crm:trash']=[];
  data[CRM].bad={records:[record('a','one'),record('a','two')]};
  const visible={records:[record('a','one')]};
  for(const change of [
    {op:'crm-delta',key:'bad',base:visible,next:{...visible,notes:'change'}},
    {op:'crm-sync',base:{bad:visible},next:{bad:{...visible,notes:'sync'}}},
    {op:'crm-import',mode:'merge',data:{bad:{city:'new city'}}},
    {op:'crm-delete',key:'bad',base:visible},
    {op:'crm-delta',key:'live',base:healthy,next:data[CRM].bad},
    {op:'crm-sync',base:{live:healthy},next:{live:data[CRM].bad}},
    {op:'crm-sync',base:{live:healthy},next:{live:[]}},
    {op:'crm-sync',base:{},next:{'':healthy}},
  ]){
    const before=structuredClone(data);
    await assert.rejects(store.request(change),/跟进|客户/);
    assert.deepEqual(data,before);
  }
  delete data[CRM].bad;
  const base={name:'Before'};
  assert.equal(ctx.BTStorage.applyContactDelta(base,base,{name:'After'}).name,'After');
  assert.equal(base.name,'Before');
  await store.request({op:'crm-delta',key:'new',base:{},next:base});
  await store.request({op:'crm-sync',base:{new:base},next:{new:{name:'After'}}});
  assert.equal(data[CRM].new.name,'After');
  await store.request({op:'crm-sync',base:{new:{name:'After'}},next:{new:null}});
  assert.equal(Object.hasOwn(data[CRM],'new'),false);
  console.log('PASS corrupt trash or follow-up records cannot be overwritten during edits, imports, deletes or sync');
  // 旧扩展仅有一个后台队列，但备份和整体替换是两个分开的队列任务。
  const staleBackup=await store.request({op:'crm-backup'});
  await store.request({op:'crm-delta',key:'between',base:{},next:{name:'saved after backup'}});
  const afterEdit=structuredClone(data);
  const replace={op:'crm-import',mode:'replace',data:{replacement:{name:'new'}}};
  await assert.rejects(store.request({...replace,backup:staleBackup.value}),/备份后已变化/);
  assert.deepEqual(data,afterEdit);
  const freshBackup=await store.request({op:'crm-backup'});
  await store.request({...replace,backup:freshBackup.value});
  assert.deepEqual(Object.keys(data[CRM]),['replacement']);
  assert.deepEqual(data['bt:crm:before-replace'].data,afterEdit[CRM]);
  console.log('PASS extension replacement requires the current backup and preserves a concurrent edit');
  const goodTable=data[CRM];
  data[CRM]=null;
  for(const m of [{op:'crm-trash'},{op:'crm-delta',key:'live',base:{},next:base},
                  {op:'crm-sync',base:{},next:{live:base}}]){
    await assert.rejects(store.request(m),/客户/);
    assert.equal(data[CRM],null);
  }
  data[CRM]=goodTable;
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
  for (const broken of [null,[],false,'']) {
    assert.throws(()=>ctx.BTPack.build({[CRM]:broken},{crm:true}),/客户/);
    assert.throws(()=>ctx.BTPack.build({[settings]:broken},{settings:true}),/设置/);
  }
  assert.deepEqual(Object.keys(ctx.BTPack.build({},{crm:true}).crm),[]);
  assert.deepEqual(Object.keys(ctx.BTPack.build({[CRM]:{}},{crm:true}).crm),[]);
  console.log('PASS export distinguishes empty or absent data from damaged tables');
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
  // 两个注入页各有一条队列。第一张表恢复完成之后，另一页在回执返回前写入新的撤销点。
  const added='gm:translate:chat-tr-all-v3:https://new.test';
  let packAction='import';
  ctx.__btRuntime={host:async(op,data)=>{
    if(op==='storage.get'){
      assert.equal(data.all,true,'a data pack needs the entire settings and CRM snapshot');
      assert.equal(data.withCrmRevision,true);
      return {snapshot:await area.get(null),crmRevision:packAction+'.preferences'};
    }
    assert.equal(op,'storage.set');
    assert.equal(data.crmRevision,packAction+'.preferences');
    assert.deepEqual(Array.from(data.remove),packAction==='import'?[]:[added,undo]);
    await area.set(data.items);
    if(packAction==='import')return;
    await area.remove(data.remove);
    const saved=structuredClone(local[CRM]);
    local[undo]={at:777,crm:saved,settings:{}};
    local[added]={lang:'ko'};
  }};
  assert.equal((await send(request)).ok,true);
  packAction='undo';
  assert.equal((await send({op:'undo-import'})).ok,true);
  assert.equal(local[undo]?.at,777,'cleanup must not delete the next import undo point');
  assert.equal(local[added]?.lang,'ko','cleanup must not remove newer settings');
  delete ctx.__btRuntime;
  console.log('PASS delayed undo reply preserves another page’s new import and settings');
  console.log('PASS import and undo keep settings, customers and recovery data together');
  console.log('PASS CRM no-loss: lossless merge, recycle bin, restore, stale-merge refusal');
})().catch(e => { console.error(e); process.exit(1); });
