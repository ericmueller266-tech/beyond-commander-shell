import test from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough, Readable} from 'node:stream';
import {EventEmitter, once} from 'node:events';
import {panelServices} from '../installer/panel-services.mjs';

test('aborted bodies never reach the panel and closing the pipe settles pending calls',async()=>{
  const input=new PassThrough(), output=new PassThrough();
  const handle=panelServices(input,output);
  input.write('panel-ready-v1\n');
  const codes=[];
  function send(req,res=new EventEmitter()){
    req.method='POST';
    return handle(req,res,new URL('http://localhost/api/translate'),(_,code)=>codes.push(code));
  }
  const aborted=()=>Readable.from((async function*(){throw Error('aborted')})());
  await send(aborted());
  await send(aborted(),{destroyed:true});
  assert.deepEqual(codes,[400]);
  assert.equal(output.readableLength,0);
  await send(Readable.from([Buffer.from('{}')]));
  assert.ok(output.readableLength>0);
  const closed=once(output,'close');
  output.destroy();
  await closed;
  assert.deepEqual(codes,[400,503]);
  input.destroy();
});

test('Signal fallback respects short Retry-After and preserves upstream delays',async()=>{
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  const patch=readFileSync(new URL('../installer/signal-translation-accuracy.patch',import.meta.url),'utf8');
  const line=patch.split('\n').find(s=>s.startsWith('+')&&s.includes('e.retryAfter='));
  const expression=line.match(/e\.retryAfter=([^;]+);/)[1];
  for (const [raw,expected] of [['0',1],['1',1],['130',130],[null,2]])
    assert.equal(runInNewContext(expression,{raw,seconds:Number(raw)}),expected);
});
