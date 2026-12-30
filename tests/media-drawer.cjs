const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict'),test=require('node:test'),path=require('path');process.chdir(path.join(__dirname,'../payload/resources/app/patch'));
const script=fs.readFileSync('contentscript/wbx-translate.js','utf8');
test('old worker preserves translated bubbles, new worker migrates once and clearing respects epochs',async()=>{
 const storage={},archive=new Map();let support=false,unsupported=0,epoch=0;
 const chrome={runtime:{sendMessage:async({request:r})=>{if(r.op==='cache-clear'){storage['bt:cache:epoch:https://example.invalid']=++epoch;archive.clear();return {ok:true,epoch};}
 if(!support){unsupported++;return {ok:false,error:'未知保存操作'};}if(r.op==='bubble-read')return {ok:true,text:archive.get(r.key)};
 archive.set(r.key,r.text);return {ok:true};}},storage:{local:{get:async keys=>Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k=>[k,storage[k]])),set:async obj=>Object.assign(storage,obj),getKeys:async()=>Object.keys(storage),remove:async keys=>[].concat(keys).forEach(k=>delete storage[k])}}};
 const start=script.indexOf('let __historyWorker'),end=script.indexOf('function listenStorage(',start);
 assert.ok(start>=0&&end>start,'compiled worker compatibility functions');
 const activate=()=>vm.runInNewContext(script.slice(start,end)+';__btWrite',{chrome,crypto:require('crypto').webcrypto,TextEncoder,location:{origin:'https://example.invalid'}});
 let write=activate(),item={key:'chat-1 message-3',epoch:0};await write({...item,op:'bubble-save',text:'译文'});assert.equal((await write({...item,op:'bubble-read'})).text,'译文');assert.equal(unsupported,1);
 support=true;write=activate();assert.equal((await write({...item,op:'bubble-read'})).text,'译文');assert.equal(archive.get(item.key),'译文');assert.equal(Object.keys(storage).length,0);
 support=false;write=activate();await write({...item,op:'bubble-save',text:'旧值'});await write({op:'cache-clear'});await write({...item,op:'bubble-save',text:'迟到的写入'});assert.equal((await write({...item,epoch:1,op:'bubble-read'})).text,undefined);
});
test('drawer worker resolves a registered bridge, forwards exact query to the Signal search and restricts destinations',async()=>{
 const calls=[],mem={};let listener;const chrome={runtime:{id:'ext',onMessage:{addListener:fn=>listener=fn}},tabs:{onRemoved:{addListener(){}}},storage:{session:{set:async o=>Object.assign(mem,o),get:async k=>({[k]:mem[k]}),remove:async k=>delete mem[k]}}};
 async function fetch(url,init){calls.push(url);if(url.endsWith('bt-media-bridges'))return Response.json({bridges:[{name:'test',url:'http://127.0.0.1:7703'},{url:'https://external.invalid'}]});
 if(url.includes('/search?'))return Response.json({sourceQuery:'fixture',results:[{id:'sample',title:'示例',preview:{url:'https://example.invalid/preview'},full:{url:'https://example.invalid/full'}}]});return Response.json({});}
 const worker=fs.readFileSync('background/drawer-service.js','utf8');
 vm.runInNewContext(worker+'\nchrome.runtime.onMessage.addListener(handleDrawerRequest);',{chrome,URL,URLSearchParams,fetch,AbortSignal,Date,Uint8Array,btoa});
 const sender={id:'ext',url:'https://web.whatsapp.com/',tab:{id:2},frameId:0,documentId:'chatA'};
 const call=(m,s=sender)=>new Promise(resolve=>listener({channel:'bt-drawer-v2',account:0,...m},s,resolve));
 assert.deepEqual(Array.from((await call({action:'connect'})).value.accounts),['test']);
 assert.equal((await call({action:'list',q:'fixture',src:'ph'})).value.items[0].id,'sample');
 assert(calls[1].startsWith('http://127.0.0.1:7703/api/adult-gif/search?'));assert.equal(new URL(calls[1]).searchParams.get('src'),'ph');
 assert.equal((await call({action:'file',id:'../',format:'gif'})).ok,false);
 assert.equal((await call({action:'list'}, {...sender,documentId:'new'})).ok,false);assert.equal(calls.length,2);
});

test('discovery switches to the embedded relay only for a missing background reply', async () => {
  const source = fs.readFileSync('contentscript/wbx-media-draft.js', 'utf8');
  const transport = source.slice(source.indexOf('   let port=null'), source.indexOf('   function resetPreview'));
  const discovery = source.slice(source.indexOf('   async function connectService'), source.indexOf('   async function connect(){'));
  let workerReply, onPacket, frames = 0;
  const calls = [];
  const runtime = {
    sendMessage: async request => { calls.push('worker/' + request.action); return workerReply; },
    getURL: name => 'chrome-extension://test/' + name,
    connect: () => ({
      onMessage: {addListener: fn => { onPacket = fn; }},
      onDisconnect: {addListener() {}}, disconnect() {},
      postMessage: ({seq,request}) => {
        calls.push('relay/' + request.action);
        onPacket({seq,result:{ok:true,value:{accounts:['fixture']}}});
      },
    }),
  };
  const api = vm.runInNewContext(
    'let account=0, closed=false, connected=false;\n' + transport + discovery + '\n({connectService, call, disconnect})',
    {chrome:{runtime},crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,
      root:{append(frame){ frames++; frame.onload(); }},document:{createElement:()=>({setAttribute(){},remove(){}})}}
  );
  workerReply = {ok:false,error:'请先在 Signal 控制面板启动一个网页桥'};
  await assert.rejects(api.connectService(), /启动一个网页桥/);
  assert.equal(frames, 0);
  workerReply = undefined;
  assert.deepEqual(Array.from((await api.connectService()).accounts), ['fixture']);
  await api.call('file', {id:'test',format:'gif'});
  assert.deepEqual(calls, ['worker/connect','worker/connect','relay/connect','relay/file']);
  assert.equal(frames, 1);
  api.disconnect();
});
