import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';

globalThis.localStorage ??= {getItem(){return null;}, setItem(){}, removeItem(){}};
const [old, updated] = await Promise.all(['old','new'].map(dir=>import('../../'+dir+'/signalwebapp-main/public/chat-export.js')));
const origin = Date.UTC(2026, 2, 7, 3);
const rows = Array.from({length:2500}, (_,i)=>({id:'m'+i,conversationId:'a',direction:i%2?'incoming':'outgoing',
    timestamp:origin+i*60000, text:'text '+i+' 🎉'}));
const split = (api, mode)=>api.splitChat(rows,'a','fixture',{mode,complete:true});
for(const mode of ['day','week','month','chars:5000']){
    const before=split(old,mode), after=split(updated,mode);
    assert.deepEqual(after,before);
    console.log('::notice title=Equal::'+mode,after.length);
}
const runs=[[],[]], counts=[[],[]];
const formatter=Intl.DateTimeFormat;
let built=0;
Intl.DateTimeFormat=new Proxy(formatter,{construct(target,args){
    if(args[0]==='en-CA' && args[1]?.day==='2-digit')built++;
    return Reflect.construct(target,args);
}});
for(let n=0;n<6;n++) for(const k of n%2?[1,0]:[0,1]){
    built=0;
    const start=performance.now();
    const parts=split([old,updated][k],'day');
    const elapsed=performance.now()-start;
    assert.ok(parts.length>=2);
    runs[k].push(+elapsed.toFixed(2));
    counts[k].push(built);
}
Intl.DateTimeFormat=formatter;
console.log('::notice title=Export::'+JSON.stringify({rows:rows.length,runs,counts}));
