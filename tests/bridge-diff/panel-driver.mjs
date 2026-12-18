import {pathToFileURL} from 'node:url';
const {panelServices}=await import(pathToFileURL(process.argv[2]));
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
const ready = new Promise(resolve=>process.stdin.once('data',resolve));
const handle = panelServices(process.stdin, process.stdout);
await ready;
async function send(path,raw,expected) {
  const req = Readable.from(raw===undefined ? [] : [Buffer.from(raw)]);
  req.method = raw===undefined?'GET':'POST';
  const res=new EventEmitter();
  let resolve;
  const result=new Promise(r=>{resolve=r;});
  const accepted=await handle(req,res,new URL(path,'http://127.0.0.1'),(_,status,body)=>resolve({status,body}));
  assert.equal(accepted,expected!==null);
  if (accepted) {
    const {status,body}=await result;
    assert.equal(status,expected);
    assert.ok(body.error);
    return body;
  }
}
try {
  await (await import('./panel-http.mjs')).checkListener(process.argv[2]);
  await send('/api/restore-login','{}',null);
  const noFallback=()=>assert.fail('must not replay a restore');
  await handle.restoreLogin(noFallback);
  await assert.rejects(handle.restoreLogin(noFallback),/login window unavailable/);
  await send('/api/status',undefined,null);
  await send('/api/conversations/x/send','{}',null);
  const replies=await Promise.all(Array.from({length:24},(_,i)=>i%2
    ? send('/api/translate','{',400)
    : send('/api/translation-models?provider=unknown',undefined,400)));
  assert.ok(replies.every((r,i)=>i%2 ? r.error==='invalid JSON' : r.error.includes('模型')));
  const large=await send('/api/translate','a'.repeat(262145),400);
  assert.deepEqual(large.trail,[]);
  await send('/api/translation-diagnostic','x'.repeat(32769),413);
  await send('/api/translate',JSON.stringify({provider:'local',text:'模拟输入',to:'invalid'}),400);
  process.exit(0);
} catch (err) { console.error(err);process.exit(1); }
