// Exercise the exact service factory and selection in the prepared fallback without starting Signal.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const app = path.resolve(process.argv[2]);
const source = fs.readFileSync(path.join(app,'src/server.js'),'utf8');
const {createAdultGifService} = await import(pathToFileURL(path.join(app,'src/adult-gif-service.js')));
const start = source.indexOf('const gifOptions =');
const end = source.indexOf('const ADULT_GIF_BUILD',start);
const select = source.match(/const adultGifs = req\[LAN_AUTH\].*?;/g);
assert.ok(start >= 0 && end > start && select?.length === 1);
assert.ok(source.indexOf(select[0]) > source.indexOf('const handler = async (req, res) => {'));
assert.ok(source.indexOf(select[0]) < source.indexOf('await adultGifs.search('));
const factory = new Function('createAdultGifService','fs','path','__dirname','LAN_AUTH',
  source.slice(start,end) + 'return req=>{' + select[0] + 'return adultGifs;}');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bridge-recent-'));
try {
  const file = path.join(dir,'adult-gif-recent.json');
  const fixture = id => ({id,title:'fixture',full:{url:'https://media.giphy.com/fixture.gif'}});
  const seed = JSON.stringify([fixture('gp-alpha'),fixture('gp-beta')]);
  fs.writeFileSync(file,seed);
  const auth = Symbol();
  function bridge() {
    return factory(config=>createAdultGifService({...config,fetcher:async()=>{throw Error('offline');}}),
      fs,path,path.join(dir,'src'),auth);
  }
  const one = bridge(), two = bridge();
  const local = one({}), other = two({}), shared = one({[auth]:true});
  assert.deepEqual(local.recent().results.map(x=>x.id),['gp-alpha','gp-beta']);
  assert.equal(other.recent().results.length,2);
  assert.deepEqual(shared.recent().results,[]);
  assert.equal(shared.remember('gp-alpha'),false);
  assert.notEqual(shared,two({[auth]:true}));
  assert.equal(fs.readFileSync(file,'utf8'),seed);
  console.log('PASS LAN recent storage is separate in prepared Node bridge');
  const failure = {...fs, renameSync(){ throw Error('busy'); }};
  const blocked = createAdultGifService({fs:failure,recentFile:file});
  const unavailable = createAdultGifService({fs,recentFile:path.join(dir,'missing','adult-gif-recent.json')});
  assert.equal(unavailable.forget(''),true);
  assert.equal(unavailable.forget('gp-alpha'),false);
  assert.equal(fs.existsSync(path.join(dir,'missing')),false);
  assert.equal(blocked.forget('gp-alpha'),false);
  assert.equal(blocked.recent().results.length,2);
  assert.equal(fs.readFileSync(file,'utf8'),seed);
  assert.equal(local.forget('gp-alpha'),true);
  assert.equal(other.remember('gp-beta'),true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).map(x=>x.id),['gp-beta']);
  fs.writeFileSync(file,'{');
  assert.equal(other.forget('gp-beta'),false);
  assert.equal(fs.readFileSync(file,'utf8'),'{');
  fs.writeFileSync(file,seed);
  assert.equal(other.forget('gp-beta'),true);
  assert.deepEqual(local.recent().results.map(x=>x.id),['gp-alpha']);
  console.log('PASS recent delete failure, retry and cross-process refresh in Node');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
