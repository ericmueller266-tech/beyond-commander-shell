const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {translationCache} = require('../tools/translation-stability.cjs');

test('translation cache evicts by combined context and text size, preserves hot entries',()=>{
    const cache=translationCache(12);
    cache.set('a','11');cache.set('b','22');
    assert.equal(cache.get('a'),'11');
    cache.set('c','33');
    assert.equal(cache.has('b'),false);
    assert.equal(cache.get('a'),'11');
    cache.set('oversized','x');
    assert.equal(cache.has('oversized'),false);
    cache.clear();cache.set('d','44444');
    assert.equal(cache.get('d'),'44444');
    cache.delete('d');cache.set('d','4');
    assert.equal(cache.get('d'),'4');
    const many=translationCache();
    for(let i=0;i<501;i++)many.set(String(i),'x');
    assert.equal(many.has('0'),false);
    assert.equal(many.has('1'),true);
});

const web=fs.readFileSync('payload/resources/app/patch/contentscript/wbx-translate.js','utf8');
function extract(text,start,end) {
    const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
    assert.ok(a>=0&&b>a,start);
    return text.slice(a,b);
}
test('browser accepts translated affirmation only for the matching speaker',()=>{
    const body=extract(web,'const ANSWER_OPENERS =','function cleanTranslation(');
    const check=vm.runInNewContext(body+'\nlooksLikeAnswer');
    const source='我当然是想在这里长期发展。不得不说，这里有很多机会。';
    assert.equal(check('Of course I want to stay here long term. There are many opportunities here.',source),false);
    assert.equal(check('Of course I can help you translate this.',source),true);
    assert.equal(check('Of course I want to stay here.','你当然是想留在这里。'),true);
});
test('a new edit or IME composition during an asynchronous paste prevents retry',async()=>{
    const body=extract(web,'async function forceSetText(el, text)', 'let addressField=');
    for(const mode of ['edit','ime']){
        let draft='original',writes=0;
        const el={isConnected:true,focus(){},matches(){return false},dispatchEvent(){return true}};
        const env={editor:el,epoch:1,configRev:1,stamp:()=>1,clean:x=>x,value:()=>draft,
            same:(_,x)=>draft===x,composing:false,visible:()=>true,location:{hostname:'example.org'},
            document:{activeElement:el,createRange:()=>({selectNodeContents(){}}),execCommand(op){if(op==='insertText')writes++}},
            window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},
            sleep:async()=>{if(mode==='edit')draft='new text';else env.composing=true}};
        const write=vm.runInNewContext(body+'\nforceSetText',env);
        await assert.rejects(write(el,'translated'),e=>e.contextChanged===true);
        assert.equal(writes,0);
        assert.equal(draft,mode==='edit'?'new text':'original');
    }
});
test('obsolete queued tasks stop before a request is sent',async()=>{
    const body=extract(web,'function startRequest(t) {','if (t.provider === \'local\')');
    const finish=[];
    const start=vm.runInNewContext(body+'throw Error("started");} startRequest',
        {queueMicrotask,configRev:2,finish:(_,e)=>finish.push(e.message)});
    start({version:1});start({version:2,done:true});
    await Promise.resolve();
    assert.deepEqual(finish,['已取消']);
});
test('wallpaper stall recovery is bounded, reset when the user switches wallpaper',()=>{
    const code=fs.readFileSync('tools/prepare-video-wallpaper.cjs','utf8');
    const body=extract(code,'let stalledSince=', 'function tick(){');
    let time=100,loads=0;
    const v={currentTime:2,load(){loads++}};
    const {stalled,resetProgress}=vm.runInNewContext(body+'({stalled,resetProgress})',
        {root:{removeAttribute(){}},performance:{now:()=>time}});
    assert.equal(stalled(v),false);
    for(let i=0;i<5;i++){time+=7500;assert.equal(stalled(v),true);}
    assert.equal(loads,2);
    resetProgress();assert.equal(stalled(v),false);
    time+=7000;stalled(v);assert.equal(loads,3);
    v.currentTime++;assert.equal(stalled(v),false);
});
test('Chinese mode waits for the write, ignores stale reads and blocks on failure',async()=>{
    let initial,change,values={},writes=0,fail=false;
    const local={
        get(k,cb){if(cb){initial=cb;return;}return Promise.resolve(values)},
        async set(v){writes++;if(fail)throw Error('disk');values=v;change({['bt:hanMode:v1']:{newValue:v['bt:hanMode:v1']}},'local')}
    };
    const notices=[];
    const code=extract(web,"const HAN_KEY = 'bt:hanMode:v1'",'let manualDraft = null;');
    const chip=vm.runInNewContext(code+';({click:()=>toggleHan({isTrusted:true}),mode:()=>hanConfirm})',{
        chrome:{storage:{local,onChanged:{addListener(f){change=f}}}},location:{host:'demo'},paintHanChip(){},notify:m=>notices.push(m)
    });
    const first=chip.click();assert.equal(chip.mode(),false);
    await chip.click();await first;assert.equal(chip.mode(),true);assert.equal(writes,1);
    initial({});assert.equal(chip.mode(),true);
    fail=true;await chip.click();assert.equal(chip.mode(),false);assert.match(notices.at(-1),/未能确认/);
});
test('network errors allow only known host messages and release abort listeners',async()=>{
    const {safeWorkerErrors,runtimeStability}=require('../tools/translation-stability.cjs');
    const sanitize=vm.runInNewContext(safeWorkerErrors("e=>({error: 'request rejected or failed'}).error"));
    const label='代理连接失败，请检查该通道的代理设置。';
    assert.equal(sanitize({fromHost:true,message:label}),label);
    for(const e of [{message:label},{fromHost:true,message:'secret'}])assert.equal(sanitize(e),'request rejected or failed');
    const runtime=runtimeStability(fs.readFileSync('payload/resources/app/patch/inject/bt-runtime.js','utf8'));
    const code=extract(runtime,'let abort,result;','const status = result.status');
    const run=vm.runInNewContext('(async (call,signal)=>{'+code+'return result;})',{DOMException});
    const ctl=new AbortController();
    const count=()=>require('node:events').getEventListeners(ctl.signal,'abort').length;
    for(let i=0;i<250;i++)assert.equal(await run(Promise.resolve(i),ctl.signal),i);
    assert.equal(count(),0);
    await assert.rejects(run(Promise.reject(Error('offline')),ctl.signal),/offline/);assert.equal(count(),0);
    const p=run(new Promise(()=>{}),ctl.signal);ctl.abort();await assert.rejects(p,{name:'AbortError'});assert.equal(count(),0);
});
