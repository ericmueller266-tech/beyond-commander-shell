const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const code=fs.readFileSync(path.join(__dirname,'../tools/assets/reply-clock.js'),'utf8');
const settle=()=>new Promise(r=>setImmediate(r));

function fixture(publish=true){
  let now=100, key='one', interval, value='', message;
  class Node {
    style={}; dataset={}; children=[]; isConnected=true;
    append(n){this.children.push(n);}
    addEventListener(name,fn){this[name]=fn;}
    removeEventListener(name){delete this[name];}
    setAttribute(name,v){this[name]=v;}
    getBoundingClientRect(){return {left:80,top:350};}
    getClientRects(){return [1];}
    remove(){this.isConnected=false;}
  }
  const root=new Node(),trigger=new Node(),box=new Node(),window=new Node();
  const install=vm.runInNewContext(code+';installReplyClock',{
    window,document:{createElement:()=>new Node()},Date:{now:()=>now},
    innerWidth:660,innerHeight:400,setInterval:fn=>interval=fn,clearInterval:()=>interval=null
  });
  const calls=[],alerts=[];
  const clock=install({root,trigger,current:()=>key,draft:()=>({node:box,value}),notify:msg=>alerts.push(msg),
      outbound:publish?null:()=>message,pulse:publish?async(id,state)=>{calls.push([id,state]);return {ok:true};}:null});
  const panel=root.children[0],[title,input,start,stop]=panel.children;
  return {calls,alerts,clock,panel,window,title,stop,select:id=>key=id,write:v=>value=v,outgoing:n=>message=n,
    start:async n=>{trigger.click();input.value=n;start.onclick();await settle();},
    tick:async ms=>{now+=ms;interval?.();await settle();}};
}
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
test('manual close and page hide stop publication, cached pages remain usable',async()=>{
  const f=fixture();await f.start(10);f.stop.onclick();await settle();
  await f.start(10);f.window.pagehide({persisted:true});await settle();
  await f.start(10);f.clock.dispose();await settle();
  assert.deepEqual(f.calls.map(x=>x[1]),[true,false,true,false,true,false]);
  assert.deepEqual(f.alerts,[]);
});
