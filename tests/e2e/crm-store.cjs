// 客户跟进防丢：合并不覆盖、原资料进回收站、删除可恢复、旧记录被改过时不合并。
// 用法：node tests/e2e/crm-store.cjs <patch 目录（已跑过 tools/crm-no-loss.cjs）>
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
  console.log('PASS CRM no-loss: lossless merge, recycle bin, restore, stale-merge refusal');
})().catch(e => { console.error(e); process.exit(1); });
