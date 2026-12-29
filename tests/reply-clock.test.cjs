const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../frontend/core/reply-clock.js'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));

const production=fs.readFileSync('payload/resources/app/patch/contentscript/wbx-translate.js','utf8');
const fragment=production.slice(production.indexOf("function webThread(node)"), production.indexOf("const clockButton=railButton"));
test('WhatsApp cannot start on stale selection, missing bridge or invalid id',async()=>{
  const document=new EventTarget(),window=new EventTarget(),actions=[];
  window.top=window;
  let active='123@c.us',available=false;
  window.require=name=>name==='WAWebChatCollection'?{ChatCollection:{getActive:()=>({id:{_serialized:active}})}}:
    available?{sendChatStateComposing:id=>actions.push(id._serialized),sendChatStatePaused:()=>actions.push('off')}:null;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/inject/wa-typing.js'),'utf8'),{
    window,document,CustomEvent,location:{origin:'https://web.whatsapp.com'},setTimeout,clearTimeout
  });
  const start=id=>new Promise(resolve=>{
    document.addEventListener('bt-wa-typing-result',e=>resolve(JSON.parse(e.detail).ok),{once:true});
    document.dispatchEvent(new CustomEvent('bt-wa-typing-set',{detail:JSON.stringify({token:'a',id,on:true})}));
  });
  assert.equal(await start(active),false);
  available=true;
  assert.equal(await start('456@lid'),false);
  active='status@broadcast';
  assert.equal(await start(active),false);
  active='123@c.us';
  assert.equal(await start(active),true);
  const compose=on=>document.dispatchEvent(new CustomEvent('bt-wa-typing-set',{
    detail:JSON.stringify({token:'b',id:'123@c.us',source:'composer',on})
  }));
  compose(true);
  active='456@lid';
  compose(true);
  compose(false);
  assert.deepEqual(actions,['123@c.us','123@c.us']);
  window.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(actions,['123@c.us','123@c.us','off']);
});

test('web input hint preserves draft, refuses ambiguous threads and pauses for IME or another contact',()=>{
  const events=[],node={value:'中文草稿',isConnected:true,dispatchEvent:e=>events.push(e.type)};
  const ctx={messageRules:{},choose:()=>node,composing:false,clockContact:()=>'当前会话',location:{href:'https://www.textnow.com/messaging'},
    InputEvent:class {constructor(type){this.type=type;}}};
  let key=JSON.stringify([ctx.location.href,'']);
  ctx.stamp=()=>key;
  const pulse=vm.runInNewContext(fragment+';webPulse',ctx);
  assert.equal(pulse(key,true).ok,false);
  key='thread-A';
  ctx.composing=true;
  assert.equal(pulse(key,true).paused,true);
  ctx.composing=false;
  assert.equal(pulse('thread-B',true).paused,true);
  assert.equal(pulse(key,true).unconfirmed,true);
  pulse(key,false);
  assert.equal(node.value,'中文草稿');
  assert.deepEqual(events,['input']);
});

test('reminder matches the saved link and title or exact thread id',()=>{
  const origin='https://example.org',href=origin+'/thread/42';
  const a={origin,href,title:'Alice',hasAttribute:()=>false,getAttribute:()=>null,querySelectorAll:()=>[]};
  const row={querySelector:()=>null};
  const el={getAttribute:k=>k==='data-chat-id'?'42':null,closest:()=>row};
  const find=vm.runInNewContext(fragment+';webReminderRows',{
    location:{origin},document:{querySelectorAll:q=>q==='a[href]'?[a]:[el]}
  });
  assert.equal(find(JSON.stringify([href,'Alice']))[0],a);
  assert.equal(find(JSON.stringify([href,'Bob'])).length,0);
  assert.equal(find(JSON.stringify([origin,'thread','42']))[0],row);
  assert.equal(find(JSON.stringify([origin,'thread','43'])).length,0);
  assert.equal(find('bad').length,0);
});

function fixture(publish=true,extra={},source=code){
  let now=100, key='one', interval, value='', message;
  class Node {
    style={}; dataset={}; children=[]; isConnected=true;
    append(n){this.children.push(n);}
    addEventListener(name,fn){this[name]=fn;}
    removeEventListener(name){delete this[name];}
    setAttribute(name,v){this[name]=v;}
    getBoundingClientRect(){return {left:80,top:350,bottom:384};}
    getClientRects(){return [1];}
    remove(){this.isConnected=false;}
  }
  const root=new Node(),trigger=new Node(),box=new Node(),window=new Node();
  const install=vm.runInNewContext(source+';installReplyClock',{
    window,crypto:{randomUUID:()=>'abc'},document:{createElement:()=>new Node(),hasFocus:()=>true},Date:{now:()=>now},
    innerWidth:660,innerHeight:400,setInterval:fn=>interval=fn,clearInterval:()=>interval=null
  });
  const calls=[],alerts=[];
  const clock=install({...extra,root,trigger,current:()=>key,draft:()=>({node:box,value}),notify:msg=>alerts.push(msg),
      outbound:publish?null:()=>message,pulse:publish?async(id,state)=>{calls.push([id,state]);return {ok:true};}:null});
  const panel=root.children[0],[title,input,preset,start,stop]=panel.children;
  return {calls,alerts,clock,panel,box,window,title,stop,preset,input,trigger,select:id=>key=id,write:v=>value=v,paste:v=>{value=v;window.input({target:box});},outgoing:n=>message=n,
    start:async n=>{trigger.click();input.value=n;start.onclick();await settle();},
    tick:async ms=>{now+=ms;interval?.();await settle();}};
}
const webClock=production.slice(production.indexOf('function installReplyClock('),production.indexOf('const nativeSignal=globalThis.__sdGate'));
for(const [name,source] of [['web',webClock],['Signal bridge',code]]){
  test(name+' timer avoids the composer and separate send row after reflow',async()=>{
    const f=fixture(true,{},source);
    f.panel.offsetHeight=52;
    f.panel.offsetWidth=244;
    await f.start(60);
    assert.equal(f.panel.style.bottom,'60px');
    const normal=f.box.getBoundingClientRect;
    f.box.getBoundingClientRect=()=>({left:8,top:26,bottom:60});
    f.box.closest=selector=>selector.includes('form')?{getBoundingClientRect:()=>({bottom:92})}:null;
    await f.tick(500);
    assert.equal(f.panel.style.bottom,'246px');
    f.box.getBoundingClientRect=normal;
    await f.tick(500);
    assert.equal(f.panel.style.bottom,'60px');
  });
}
test('a verified web send stops its original reminder even when the page changes chats synchronously',async()=>{
  const f=fixture(true,{},webClock);
  assert.equal(f.clock.captureSend(),undefined);
  await f.start(60);
  const done=f.clock.captureSend();
  f.select('two');await f.start(60);
  done();await settle();
  assert.deepEqual(f.calls,[['one',true],['two',true],['one',false]]);
  assert.equal(f.trigger['aria-pressed'],'true');
  f.select('one');await f.tick(2000);
  assert.equal(f.panel.hidden,true);
  assert.deepEqual(f.calls.at(-1),['two',true]);
});
test('a stale web receipt does not cancel a restarted timer, and a valid send clears its expired reminder',async()=>{
  const read=[];
  const f=fixture(true,{expired:()=>{},read:id=>read.push(id)},webClock);
  await f.start(60);
  const stale=f.clock.captureSend();
  f.stop.onclick();await settle();
  await f.start(5);
  stale();await settle();
  assert.equal(f.trigger['aria-pressed'],'true');
  await f.tick(5000);
  assert.equal(f.clock.target('abc'),'one');
  f.clock.captureSend()();
  assert.deepEqual(read,['abc']);
  assert.equal(f.clock.target('abc'),'');
});
test('receipts apply only to reminders present when the gesture started, even after expiry',async()=>{
  const f=fixture(true,{expired:()=>{}},webClock);
  await f.start(5);
  const valid=f.clock.captureSend();
  await f.tick(5100);
  assert.equal(f.clock.target('abc'),'one');
  valid();
  assert.equal(f.clock.target('abc'),'');
  await f.start(5);
  await f.tick(5100);
  const stale=f.clock.captureSend();
  assert.ok(f.clock.jump('abc'));
  await f.start(5);
  await f.tick(5100);
  stale();
  assert.equal(f.clock.target('abc'),'one');
});

test('Signal generated send callbacks keep new timers through a delayed receipt',async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'reply-clock-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(path.join(dir,'public'));
  const file=path.join(dir,'public/app.js');
  const names=['sendMessage','sendVoiceNote','sendGif','sendAdultGif'];
  // Keep both ID sources. A voice note has an extra await before the POST.
  const bodies=names.map(name=>{
    const voice=name==='sendVoiceNote';
    const verify=voice?"if (r.conversationId !== id) throw new Error('wrong recipient');":
      name==='sendMessage'?"if (r.conversationId && r.conversationId !== id) throw new Error('wrong recipient');":'';
    return 'async function '+name+'('+(voice?'id':'')+') {\n  '+
      (voice?'await readFileAsBase64();':'const id = state.activeId;')+
      "\n  const r = await api(id);\n  if (!r.ok) throw new Error(r.error || 'send failed');\n  "+verify+"\n}";
  });
  fs.writeFileSync(file,"const state = {activeId:'one'};\nfunction init(){\n  window.addEventListener('pagehide', () => state.outgoingTyping.stop());\n}\n"+bodies.join('\n'));
  require('../tools/reply-clock.cjs')(dir);
  const text=fs.readFileSync(file,'utf8');
  for(const name of names)await t.test(name,async()=>{
    const f=fixture();
    const requests=[];
    let release;
    let result=new Promise(resolve=>{release=resolve;});
    const send=vm.runInNewContext(text.slice(text.indexOf('async function sendMessage('))+'\n;'+name,{
      state:{activeId:'one'},replyClock:f.clock,readFileAsBase64:async()=>{},
      api:id=>{requests.push(id);return result;}
    });
    await f.start(60);
    const submitted=send('one');
    await settle();
    assert.deepEqual(requests,['one']);
    f.stop.onclick();await settle();
    await f.start(60);
    release({ok:true,conversationId:'one'});
    await submitted;await settle();
    console.log('Signal delayed receipt',name,f.trigger['aria-pressed']);
    assert.equal(f.trigger['aria-pressed'],'true','old receipt stopped replacement timer');
    assert.deepEqual(f.calls,[['one',true],['one',false],['one',true]]);
    result={ok:false};
    await assert.rejects(send('one'),/send failed/);
    assert.equal(f.trigger['aria-pressed'],'true');
    result={ok:true,conversationId:'other'};
    if(name.endsWith('Gif'))await send('one');
    else await assert.rejects(send('one'),/wrong recipient/);
    assert.equal(f.trigger['aria-pressed'],'true');
    result={ok:true};
    if(name==='sendVoiceNote'){
      await assert.rejects(send('one'),/wrong recipient/);
      assert.equal(f.trigger['aria-pressed'],'true');
      result.conversationId='one';
    }
    const valid=send('one');
    f.select('two');await f.start(60);
    await valid;await settle();
    assert.equal(f.trigger['aria-pressed'],'true');
    assert.deepEqual(f.calls.filter(([,on])=>!on),[['one',false],['one',false]]);
    f.select('one');await f.tick(500);
    assert.equal(f.panel.hidden,true);
  });
});
test('typing stays with its original conversation and stops after send or timeout',async()=>{
  const f=fixture();
  await f.start(5);f.select('two');await f.tick(2100);
  assert.equal(f.panel.hidden,true);
  assert.deepEqual(f.calls,[['one',true],['one',true]]);
  await f.start(12);
  f.clock.sent('two');await settle();
  assert.deepEqual(f.calls.at(-1),['two',false]);
  await f.tick(3200);
  assert.deepEqual(f.calls.at(-1),['one',false]);
  await f.tick(9000);
  assert.equal(f.alerts.length,1);
});
test('local reminder ignores draft clearing alone and stops after a new outgoing bubble',async()=>{
  const f=fixture(false);f.write('hello');await f.start(8);
  f.write('');await f.tick(900);assert.equal(f.panel.hidden,false);
  f.outgoing('message-id');await f.tick(500);
  assert.equal(f.panel.hidden,true);
  await f.tick(9000);assert.deepEqual(f.alerts,[]);assert.deepEqual(f.calls,[]);
});
test('paste and send within one tick ends only the matching countdown',async()=>{
  const f=fixture(false);await f.start(20);f.select('two');await f.start(8);
  f.paste('hello');f.write('');f.outgoing('sent');await f.tick(500);
  assert.equal(f.panel.hidden,true);f.select('one');await f.tick(500);
  assert.equal(f.panel.hidden,false);
});
test('unacknowledged reminder in foreground does not time out',async()=>{
  const events=[];
  const f=fixture(false,{expired:()=>events.push('due'),read:()=>events.push('read')});
  await f.start(5);await f.tick(5100);await f.tick(18000);
  assert.deepEqual(events,['due']);f.clock.jump('abc');
  assert.deepEqual(events,['due','read']);
});
test('manual close and page hide stop publication, cached pages remain usable',async()=>{
  const f=fixture();await f.start(10);f.stop.onclick();await settle();
  await f.start(10);f.window.pagehide({persisted:true});await settle();
  await f.start(10);f.clock.dispose();await settle();
  assert.deepEqual(f.calls.map(x=>x[1]),[true,false,true,false,true,false]);
  assert.deepEqual(f.alerts,[]);
});

test('returning from browser cache resumes pending reminder checks',async()=>{
  const events=[];
  const f=fixture(false,{expired:()=>events.push('due'),read:()=>events.push('read')});
  await f.start(5);f.select('two');await f.tick(5100);
  f.window.pagehide({persisted:true});f.window.pageshow({persisted:true});
  await f.tick(500);assert.deepEqual(events,['due']);
  f.select('one');await f.tick(500);assert.deepEqual(events,['due','read']);
});
test('confirmed send removes only the matching overdue reminder',async()=>{
  const f=fixture(false,{expired:()=>{}});
  await f.start(5);await f.tick(5100);
  f.clock.sent('two');assert.equal(f.clock.target('abc'),'one');
  f.clock.sent('one');assert.equal(f.clock.target('abc'),'');
});
test('one, two and five minutes or custom seconds',()=>{
  const f=fixture(false);f.trigger.click();
  assert.equal(f.preset.value,'60');
  for(const n of ['60','120','300','custom']){
    f.preset.value=n;f.preset.onchange();
    assert.equal(f.input.hidden,n!=='custom');
    if(n!=='custom')assert.equal(f.input.value,n);
  }
});

test('notification stays until the original contact is revisited',async()=>{
  const events=[];
  const f=fixture(false,{contact:()=> 'Alice',expired:(id,name)=>events.push([id,name]),
    read:id=>events.push(id),returnTo:key=>{f.select(key);return true;}});
  await f.start(5);f.select('two');await f.tick(5000);await f.tick(12000);
  assert.deepEqual(events,[['abc','Alice']]);
  assert.equal(f.clock.target('abc'),'one');
  assert.equal(f.clock.target('wrong'),'');
  assert.equal(f.clock.jump('wrong'),false);assert.equal(f.clock.jump('abc'),true);
  await f.tick(500);assert.equal(events[1],'abc');
  assert.equal(f.clock.target('abc'),'');
});

test('Signal reminder opens only its own known conversation even without a visible row',()=>{
  const file=fs.readFileSync(path.join(__dirname,'../src/Core/Core.ReplyReminder.cs'),'utf8');
  const raw=file.split('var jumpScript=$$"""')[1].split('"""')[0];
  const seen=[];
  const context={window:{ConversationController:{get:id=>id==='A'?{id}:null},
    reduxActions:{conversations:{showConversation:({conversationId})=>seen.push(conversationId)}}}};
  const open=id=>vm.runInNewContext(raw.replace('{{id}}',JSON.stringify(id)),context);
  assert.equal(open('B'),false);assert.equal(open('A'),true);
  assert.deepEqual(seen,['A']);
});

test('Signal desktop typing uses only the selected Signal id, survives switching and stops',()=>{
  const file=fs.readFileSync(path.join(__dirname,'../src/Core/Core.ReplyReminder.cs'),'utf8');
  const raw=file.split('var script=$$"""')[1].split('"""')[0];
  const events=[];
  let selected='demo-A';
  const conv={id:'demo-A',bumpTyping(){events.push('on');this.typingPauseTimer=1;},
    onTypingPauseTimeout(){events.push('off');this.typingPauseTimer=null;}};
  const context={window:{ConversationController:{get:id=>id===conv.id?conv:null}},
    document:{querySelectorAll:()=>[{dataset:{id:selected}}]}};
  const pulse=on=>vm.runInNewContext(raw.replace('{{id}}',JSON.stringify(conv.id)).replace('{{on}}',String(on)),context);
  assert.equal(pulse(true),true);selected='demo-B';
  assert.equal(pulse(true),true);
  assert.equal(pulse(false),true);assert.equal(pulse(true),false);
  assert.deepEqual(events,['on','on','off']);
});
