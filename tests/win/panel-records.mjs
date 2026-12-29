// Run against the prepared fallback tools with isolated directories only.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, rm, writeFile, readFile, stat } from 'node:fs/promises';

const prepared=dirname(resolve(process.argv[2]));
const {migrateStorage}=await import(pathToFileURL(join(prepared,'storage-migrate.mjs')));
const {deleteAccount}=await import(pathToFileURL(join(prepared,'account-delete.mjs')));
const temp=await mkdtemp(join(tmpdir(),'panel-records-'));
const failures=[];
const exists=p=>stat(p).then(()=>true,e=>{if(e.code!=='ENOENT')throw e;return false;});
const bytes=value=>Buffer.from('\uFEFF'+JSON.stringify(value));
function damage(value) {
  const b=bytes(value), offset=b.indexOf('sample');
  assert.ok(offset>=0);
  b[offset]=255;
  return b;
}
try {
  for(const scenario of ['bad table','bad pointer','bad ledger','nested profile','nested migration','sibling','valid']) {
    const base=join(temp,scenario),root=join(base,'root'),dataRoot=join(base,'data');
    const target=join(base,'target'),pointer=join(base,'pointer.json'),launcherDir=join(base,'launcher');
    const ledger=join(root,'deleted-accounts.json'),table=join(root,'accounts.json');
    const row={name:'Account2',dataDir:join(dataRoot,'Account2'),cdpPort:9302,webPort:7802,note:'sample'};
    await mkdir(root,{recursive:true});
    await mkdir(row.dataDir,{recursive:true});
    const rows=[row];
    const sibling=scenario==='sibling';
    if(scenario.startsWith('nested') || sibling) {
      const child=sibling?join(dataRoot,'Account20'):join(row.dataDir,'nested');
      await mkdir(child);
      await writeFile(join(child,'config.json'),'{}');
      rows.push({...row,name:sibling?'Account20':'Account3',dataDir:child,imported:scenario==='nested profile',cdpPort:9303,webPort:7803});
    }
    const initial=scenario==='bad table'?damage(rows):bytes(rows);
    await writeFile(table,initial);
    const want=scenario==='valid' || sibling;
    let accepted=false,intact=false;
    if(scenario==='bad ledger'||scenario==='nested profile'||sibling) {
      const history=scenario==='bad ledger'?damage([{name:'Account4',note:'sample'}]):bytes([]);
      await writeFile(ledger,history);
      try {
        await deleteAccount({root,dataRoot,name:row.name,confirmName:row.name},async()=>({release:async()=>{}}));
        accepted=true;
      } catch(e) {if(!/编码|目录|资料/.test(e.message))throw e;}
      intact=await exists(rows.at(-1).dataDir) && history.equals(await readFile(ledger));
      if(rows.length>1) assert.equal(await readFile(join(rows[1].dataDir,'config.json'),'utf8'),'{}');
      if(sibling) {
        assert.equal(await exists(row.dataDir),false);
        assert.deepEqual(JSON.parse(await readFile(ledger,'utf8')).map(entry=>entry.name),[row.name]);
      }
    } else {
      const before=(scenario==='bad pointer'?damage:bytes)({version:1,root,dataRoot,note:'sample'});
      await writeFile(pointer,before);
      try {accepted=(await migrateStorage({root,dataRoot,target,pointer,launcherDir})).ok;}
      catch(e) {if(!/编码|目录互相包含/.test(e.message))throw e;}
      intact=!(await exists(target)) && before.equals(await readFile(pointer));
      if(want) {
        const current=JSON.parse(await readFile(pointer,'utf8'));
        assert.equal(current.root,join(target,'signalwebapp'));
        assert.equal(JSON.parse(await readFile(join(current.root,'accounts.json'),'utf8'))[0].note,'sample');
      }
    }
    console.log('account encoding fallback',scenario,'accepted',accepted,'expected',want,'preserved',want?'changed as requested':intact);
    if(accepted!==want || (!want && !intact) || !initial.equals(await readFile(table))) failures.push(scenario);
  }
  assert.deepEqual(failures,[]);
} finally {await rm(temp,{recursive:true,force:true});}
