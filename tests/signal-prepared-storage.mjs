// 使用准备后的兼容脚本和空目录。不得读取本机面板位置。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const load = file => import(pathToFileURL(path.resolve(process.argv[2], file)));
const {migrateStorage} = await load('storage-migrate.mjs');
const {default:library} = await load('bt-channel-library.cjs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'prepared-store-'));
try {
  const file = path.join(scratch,'channels.json');
  const changes = Array.from({length:167}, (_,n) => ({
    id:'custom:00000000-0000-0000-0000-'+String(n).padStart(12,'0'),
    baseRevision:0,profile:{key:'测'.repeat(4096),baseUrl:'https://example.org'}
  }));
  const saved = await library.execute(file,{op:'mutate',changes});
  assert.ok(fs.statSync(file).size <= 2*1024*1024);
  assert.deepEqual(library.read(file),saved);
  const pointer = path.join(scratch,'location.json');
  const root = path.join(scratch,'root'), dataRoot = path.join(scratch,'data');
  const target = path.join(scratch,'new'), launcherDir = path.join(scratch,'launcher');
  const config = path.join(root,'accounts.json');
  const external = path.join(scratch,'external');
  const rows = [
    {name:'Account2',dataDir:path.join(dataRoot,'Account2')},
    {name:'Account3',dataDir:external,imported:true}
  ];
  for (const dir of [root,dataRoot,launcherDir,...rows.map(row=>row.dataDir)]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(external,'config.json'),'{"original":true}');
  fs.writeFileSync(config+'.last-good',JSON.stringify(rows));
  const migrate = () => migrateStorage({root,dataRoot,target,pointer,launcherDir,cleanup:true});
  await assert.rejects(migrate,/主文件缺失/);
  fs.writeFileSync(config,JSON.stringify([rows[0],{...rows[1],dataDir:dataRoot}]));
  // A profile containing another profile is rejected before the storage-root check.
  await assert.rejects(migrate,/账号资料目录互相包含/);
  assert.equal(fs.existsSync(pointer),false);
  assert.equal(fs.existsSync(target),false);
  fs.writeFileSync(config,JSON.stringify([rows[0],{...rows[1],dataDir:path.join(dataRoot,'Other')}]));
  await assert.rejects(migrate,/重叠/);
  assert.equal(fs.existsSync(pointer),false);
  assert.equal(fs.existsSync(target),false);
  fs.writeFileSync(config,JSON.stringify(rows));
  const moved = await migrate();
  assert.ok(moved.cleaned);
  const expected = [{...rows[0],dataDir:path.join(moved.dataRoot,'Account2')},rows[1]];
  for(const name of ['accounts.json','accounts.json.last-good']){
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(moved.root,name),'utf8')),expected);
  }
  assert.equal(fs.readFileSync(path.join(external,'config.json'),'utf8'),'{"original":true}');
  console.log('PASS prepared channel capacity and isolated Signal storage migration');
} finally {
  assert.equal(path.dirname(scratch),path.resolve(os.tmpdir()));
  fs.rmSync(scratch,{recursive:true,force:true});
}
