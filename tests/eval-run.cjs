'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('evaluation preserves raw rows, checks resume identity and rejects invalid shards offline', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluation-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const core = path.join(root, 'bt-translate-core.js');
  fs.writeFileSync(core, require('../tools/frontend-source.cjs').read('contentscript/bt-translate-core.js'));
  const mock = path.join(root, 'offline.cjs');
  fs.writeFileSync(mock, "globalThis.fetch=async()=>new Response(JSON.stringify([[['fixture']]]));");
  const file = path.join(root, 'raw.data');
  const run = (...args) => spawnSync(process.execPath, [
    '--require', mock, 'eval/run.mjs', '--channel', 'google', '--version', 'before',
    '--out', file, '--core', core,
    '--limit', '1', '--pace', '0', ...args
  ], {encoding:'utf8', cwd:path.resolve(__dirname,'..')});
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(JSON.parse(raw).out, 'fixture');
  assert.equal(JSON.parse(fs.readFileSync(file+'.summary.json','utf8')).ran, 1);
  const resumed = run();
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.equal(fs.readFileSync(file,'utf8'), raw);
  assert.equal(JSON.parse(fs.readFileSync(file+'.summary.json','utf8')).ran, 0);
  for (const shard of ['0/0','1/1','-1/2','1.5/2','0/2/3','1/']) {
    assert.notEqual(run('--shard', shard).status, 0, shard);
    assert.equal(fs.readFileSync(file,'utf8'), raw);
  }
  fs.writeFileSync(file, raw.trimEnd());
  assert.equal(run().status,0);
  assert.equal(fs.readFileSync(file,'utf8'),raw);
  fs.writeFileSync(file, raw + raw);
  assert.notEqual(run().status,0);
  assert.equal(fs.readFileSync(file,'utf8'),raw + raw);
  const other = raw.replace('"before"', '"after"');
  fs.writeFileSync(file, other);
  assert.notEqual(run().status, 0);
  assert.equal(fs.readFileSync(file,'utf8'), other);
});
