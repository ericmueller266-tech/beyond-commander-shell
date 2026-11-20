import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const same = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
async function noLinks(file, recursive=false) {
  let st;
  try { st=await fs.lstat(file); } catch(e) { if(e.code==='ENOENT')return;throw e; }
  if(st.isSymbolicLink())throw new Error('目录包含链接，已拒绝删除：'+file);
  if(recursive && st.isDirectory())for(const n of await fs.readdir(file))await noLinks(path.join(file,n),true);
}
async function ancestors(file) {
  for(let p=path.resolve(file);;p=path.dirname(p)){await noLinks(p);if(path.dirname(p)===p)break;}
}
export async function deleteAccount({root,dataRoot,name,confirmName}, acquireLock) {
  if(!/^Account[2-9][0-9]*$|^Account1[0-9]+$/.test(name)||confirmName!==name)throw new Error('账号名称确认不匹配');
  root=path.resolve(root);dataRoot=path.resolve(dataRoot);
  const config=path.join(root,'accounts.json'),work=path.join(root,'signalwebapp-main');
  await ancestors(config);await ancestors(dataRoot);
  const accounts=JSON.parse((await fs.readFile(config,'utf8')).replace(/^\uFEFF/,''));
  if(!Array.isArray(accounts))throw new Error('账号配置无效');
  const rows=accounts.filter(a=>a.name===name);if(rows.length!==1)throw new Error('账号不存在或重复');
  const a=rows[0];
  const rel=path.relative(path.resolve(a.dataDir),root);
  if(rel==='' || (!rel.startsWith('..'+path.sep) && rel!=='..' && !path.isAbsolute(rel)))throw new Error('账号目录包含共享程序，已拒绝删除');
  if(!same(a.dataDir,path.join(dataRoot,name)))throw new Error('账号数据目录异常，已拒绝删除');
  if(!Number.isInteger(a.cdpPort)||a.cdpPort<1024||a.cdpPort===9222||!Number.isInteger(a.webPort)||a.webPort<1024||a.webPort===7700||a.webPort===7790)throw new Error('账号端口异常');
  if(accounts.some(b=>b!==a&&(same(b.dataDir,a.dataDir)||b.cdpPort===a.cdpPort||b.webPort===a.webPort)))throw new Error('账号目录或端口与其他账号共用，已拒绝删除');
  const transcription=path.join(root,'transcription-data');
  const targets=[path.join(work,'contacts-v1',String(a.cdpPort)),path.join(root,'lan-data',String(a.cdpPort)),a.dataDir,path.join(work,'notes-v2',String(a.cdpPort)),path.join(transcription,'results',String(a.cdpPort))];
  const temporary=path.join(transcription,'temporary');
  const ledger=path.join(root,'deleted-accounts.json');
  for(const p of [...targets,temporary,ledger,path.join(transcription,'worker.lock'),path.join(transcription,'worker-gate.lock')])await ancestors(p);
  for(const p of [...targets,temporary])await noLinks(p,true);
  let retired=[];try{retired=JSON.parse((await fs.readFile(ledger,'utf8')).replace(/^\uFEFF/,''));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(!Array.isArray(retired))throw new Error('已删除账号记录无效');
  if(!acquireLock){const mod=await import(pathToFileURL(path.join(work,'src','transcription-runtime.js')));acquireLock=mod.acquireTranscriptionLock;}
  const lock=await acquireLock(transcription);
  try {
    // Reserve the old identity BEFORE erasing files: old browser tabs must never
    // become a different account if a new account is added later.
    if(!retired.some(r=>r.name===name)) {
      retired.push({name,cdpPort:a.cdpPort,webPort:a.webPort});
      const tmp=ledger+'.'+randomUUID()+'.tmp';
      try{await fs.writeFile(tmp,JSON.stringify(retired),{flag:'wx'});await fs.rename(tmp,ledger);}finally{await fs.rm(tmp,{force:true});}
    }
    for(const p of [...targets,temporary]){await ancestors(p);await noLinks(p,true);await fs.rm(p,{recursive:true,force:true});}
    return {ok:true};
  } finally {await lock.release();}
}
if(process.argv[1] && same(process.argv[1],fileURLToPath(import.meta.url))) {
  const args=Object.fromEntries(Array.from({length:(process.argv.length-2)/2},(_,i)=>[process.argv[2+i*2].replace(/^--/,''),process.argv[3+i*2]]));
  try{console.log(JSON.stringify(await deleteAccount(args)));}catch(e){console.log(JSON.stringify({ok:false,error:e.message}));process.exitCode=1;}
}
