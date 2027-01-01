const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
test('TPM limits use the longest reset and hide remote text',t=>{
    const {requestLimits,limitMessage}=require('../tools/translation-limits.cjs');
    t.mock.method(Date,'now',()=>100);
    const check=requestLimits();
    const state=check('a',{status:429,headers:{'retry-after':'3','X-RateLimit-Reset-Requests':'2.5s','x-ratelimit-reset-tokens':'1m10s'},
        responseText:'{"error":{"type":"tokens_per_minute","message":"private"}}'});
    assert.equal(state.until,60100);
    for (const name of ['x-ratelimit-reset-requests','x-ratelimit-reset-tokens']) {
        assert.equal(check(name,{status:429,headers:{[name]:'24h'}}).until,60100);
        assert.equal(check(name,{status:429,headers:{[name]:'24h'},responseText:'{"error":{"code":"billing"}}'}).until,300100);
    }
    assert.match(limitMessage('openai',state.kind,60),/单分钟 Token 过多（可减少上下文或精简提示词）/);
    assert.equal(check('b',{status:429,responseHeaders:'X-RateLimit-Reset-Requests: 200ms'}).until,300);
    assert.equal(check('c',{status:429,headers:{'x-ratelimit-reset-tokens':'2.5s'}}).until,2600);
});
test('late shorter rate limit cannot reduce a live cooldown',()=>{
    const {requestLimits,draftFailure}=require('../tools/translation-limits.cjs');
    const check=requestLimits();
    const limited=seconds=>check('same',{status:429,headers:{'retry-after':String(seconds)}});
    const first=limited(20);
    assert.equal(limited(1).until,first.until);
    assert.ok(limited(40).until>first.until);
    assert.match(draftFailure('google',{message:'HTTP 429，42 秒后再试'},String),/42 秒/);
});
test('429 uses server time, caps holds and lets one manual retry recover its route',t=>{
    const {requestLimits}=require('../tools/translation-limits.cjs');
    const now=Date.parse('2026-01-01T00:00:00Z');
    t.mock.method(Date,'now',()=>now);
    const check=requestLimits();
    const limited=(delay,code='rate_limit')=>({status:429,headers:{'retry-after':delay},
        responseText:JSON.stringify({error:{code}})});
    assert.equal(check('a',limited('86400','insufficient_quota')).until,now+300000);
    assert.equal(check('b',limited('1800')).until,now+60000);
    assert.equal(check('b',null,true),undefined);
    assert.equal(check('b',{status:503},true).until,now+60000);
    const date=new Date(now+1800000).toUTCString(),retry=new Date(now+1812000).toUTCString();
    const next=check('b',{status:429,headers:{date,'retry-after':retry}},true);
    assert.equal(next.until,now+12000);
    assert.equal(check('b'),next);
    assert.equal(check('c',{status:429,responseHeaders:'Date: '+date+'\r\nRetry-After: '+retry}).until,now+12000);
    assert.equal(check('d',limited(new Date(now+7000).toUTCString())).until,now+7000);
    check('b',{status:204},true);
    assert.equal(check('b'),undefined);
    assert.equal(check('a').kind,'billing');
});
test('Signal 429 is classified before generic English error masking, no sensitive details exposed',()=>{
    const {draftFailure,requestLimits}=require('../tools/translation-limits.cjs');
    const clean=text=>text.replace(/([：:]\s*)[A-Za-z][\s\S]*$/, '$1操作未完成，请检查桌面端状态。');
    for(const [p,label] of [['local','微软'],['google','谷歌'],['openai','OpenAI'],['custom:private','自定义通道']]){
        const detail=draftFailure(p,{message:p+' · 429 · 服务商限制请求频率（60 秒后可重试） private'},clean);
        assert.equal(detail,'翻译失败，原文保留：'+label+' HTTP 429 · 请求过于频繁，60 秒后再试');
    }
    assert.match(draftFailure('openai',{message:'openai · 429 · 服务商提示额度不足'},clean),/额度不足/);
    assert.doesNotMatch(draftFailure('google',{message:'翻译服务返回 429，请检查密钥、模型或额度'},clean),/额度不足|检查桌面端/);
    assert.doesNotMatch(draftFailure('google',{message:'private'},clean),/private/);
    const limit=requestLimits();
    const entry=limit('openai',{status:429,responseText:'{"error":{"code":"insufficient_quota","message":"private"}}'});
    assert.equal(entry.kind,'billing');
    assert(!JSON.stringify(entry).includes('private'));
    assert.equal(limit('google'),undefined);
});
test('429 persists across chats but is scoped to credential, endpoint and model',()=>{
    const {requestLimits,draftFailure}=require('../tools/translation-limits.cjs');
    const check=requestLimits(),route={provider:'openai',url:'https://example.org',key:'fake-one',model:'test'};
    const start=Date.now(),held=check(route,{status:429,headers:{'retry-after':' 2.5 '}});
    assert.ok(held.until>=start+3000&&held.until<=Date.now()+3000);
    assert.equal(check({...route,version:99}),held);
    for(const k of Object.keys(route))assert.equal(check({...route,[k]:'other'}),undefined);
    assert.ok(!JSON.stringify(held).includes('fake-one'));
    assert.match(draftFailure('openai',{message:'429（暂停请求，剩余 3 秒）'},String),/本次未发送/);
});
const {translationCache} = require('./fixtures/frontend.cjs');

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
test('built patch separates manual draft and bubble retries from live previews',()=>{
    assert.match(web,/job = request\(s\.text, cfg\.lang, 'draft', [^;]+\{manual:true\}\)/);
    assert.match(web,/const job = request\(text, cfg\.lang, 'draft', false, contextMessages\);/);
    assert.match(web,/manual: opts.manual===true \|\| \(force && laneName==='bubble'\)/);
    assert.match(web,/checkLimit\(route,null,manual\)/);
    assert.match(web,/checkLimit\(route,res,manual\)/);
    assert.match(web,/headers:\{'retry-after':m.retryAfter,date:m.date,'x-ratelimit-reset-requests':m.resetRequests,'x-ratelimit-reset-tokens':m.resetTokens\}/);
    assert.match(web,/const sched = \{ limit: 2, backgroundLimit: 1,/);
    assert.match(web,/webChatKey\(\),instructionHash\(instruction\),opts.author/);
});
function extract(text,start,end) {
    const a=text.indexOf(start),b=text.indexOf(end,a+start.length);
    assert.ok(a>=0&&b>a,start);
    return text.slice(a,b);
}
test('concurrent pagehide, background flush and import serialize cache merges and respect clears',async()=>{
    const code=extract(web,'let bubbleSaveTimer, cacheWrite=', 'function getModel(');
    const pending=[],warnings=[],timers=[];
    let changed;
    const env={__k:k=>k,BUBBLE_CACHE_KEY:'b',__initial:{},cfg:{},location:{origin:'local'},
        chrome:{storage:{}},listenStorage:(_event,_keys,fn)=>changed=fn,
        __btWrite:request=>new Promise((resolve,reject)=>pending.push({request,resolve,reject})),
        cache:new Map(),historyCache:new Map(),notify:msg=>warnings.push(msg),
        setTimeout(fn){return timers.push(fn)},clearTimeout(id){if(id)timers[id-1]=null}};
    const api=vm.runInNewContext(code+';({save:saveBubbleCache,flush:flushBubbleCache,dirtyCache,read:()=>bubbleCache})',env);
    env.cache.set('a','old');env.historyCache.set('b','old');
    api.dirtyCache.set('k',{text:'one'});
    for(let i=0;i<100;i++)api.save();
    assert.equal(timers.length,1,'continuous translations must not delay the first scheduled write');
    const first=api.flush();
    const waiters=[api.flush(),api.flush(),api.flush()];
    api.dirtyCache.set('k',{text:'two'});
    assert.equal(pending.length,1);
    pending[0].resolve({epoch:0,value:pending[0].request.entries});
    assert.ok(await first);
    await new Promise(setImmediate);
    assert.equal(pending.length,2);
    assert.equal(pending[1].request.entries.k.text,'two');
    changed({'bt:cache:epoch:local':{newValue:1},b:{newValue:{}}},'local');
    assert.equal(env.cache.size+env.historyCache.size,0);
    assert.equal(timers[0],null);
    pending[1].resolve({epoch:0,value:pending[1].request.entries});
    assert.ok((await Promise.all(waiters)).every(Boolean));
    assert.equal(api.read().k,undefined,'late write must not restore a cleared translation');
    api.dirtyCache.set('new',{text:'retry'});
    const failed=[api.flush(),api.flush()];
    pending[2].reject(Error('storage unavailable'));
    assert.deepEqual(await Promise.all(failed),[false,false]);
    assert.equal(warnings.length,1);
    const retry=api.flush();
    assert.equal(pending[3].request.epoch,1);
    assert.equal(pending[3].request.entries.new.text,'retry');
    pending[3].resolve({epoch:1,value:pending[3].request.entries});
    assert.ok(await retry);
    assert.equal(api.dirtyCache.size,0);
    api.dirtyCache.set('old',{text:'old'});
    const stale=api.flush();
    changed({'bt:cache:epoch:local':{oldValue:1},b:{oldValue:{}}},'local');
    pending[4].resolve({epoch:1,value:pending[4].request.entries});
    assert.ok(await stale);
    assert.equal(api.read().old,undefined);
    api.dirtyCache.set('after',{text:'after'});
    const fresh=api.flush();
    assert.equal(pending[5].request.epoch,0);
    pending[5].resolve({epoch:0,value:pending[5].request.entries});
    assert.ok(await fresh);
    assert.equal(api.read().after.text,'after');
    api.dirtyCache.set('stream',{text:'later'});
    api.save();
    timers.at(-1)();
    assert.equal(pending[6].request.entries.stream.text,'later');
    pending[6].resolve({epoch:0,value:pending[6].request.entries});
    await new Promise(setImmediate);
    assert.equal(api.dirtyCache.size,0);
});
test('a pending write checks a fresh recipient once and rejects deferred navigation',()=>{
    const code=extract(web,'function sync(target, expected)', 'function watchComposer(');
    const editor={},expected={mark:'room'};
    let checks=0;
    const env={editor,context:'room',editSurface:null,editorUrl:'fixture',location:{href:'fixture'},
        choose:()=>editor,stamp:()=>{checks++;return env.context;},btSite:{},
        safeComposer:{accepts:()=>false},gate:{verifying:()=>true}};
    const sync=vm.runInNewContext(code+';sync',env);
    assert.equal(sync(undefined,expected),editor);
    assert.equal(checks,1);
    env.context='other';
    assert.equal(sync(undefined,expected),null);
    env.context='room';
    env.location.href='changed';
    assert.equal(sync(undefined,expected),null);
    assert.equal(sync(),editor);
    assert.equal(checks,4);
});
test('each exact gate check traverses once and never reuses a previous body or scope',()=>{
    const code=extract(web,'function validReason(s)', 'function translationIssue(s)')+
        extract(web,'function usable(s)', 'function confirmDraft(');
    const el={text:'Hello',raw:'Hello '};
    let visits=0,owner=true,scopes=0;
    const env={editor:el,choose:n=>n,visible:()=>true,epoch:1,editRev:2,configRev:3,
        btSite:{},strictGuardReady:()=>true,document:{hidden:false},offline:()=>false,
        composing:false,machine:{ime:false},editorWrites:{busy:false},draftTask:{busy:false},
        value:n=>n.text.trim(),exact:(n,v)=>n.text===v,
        readSendEditor(n,mode){
            visits++;
            if(mode==='raw')return n.raw;
            assert.equal(mode,'draftPair');
            return n.unreadable?null:{text:n.text,raw:n.raw};
        }};
    const usable=vm.runInNewContext(code+';usable',env);
    const s={el,epoch:1,rev:2,config:3,verified:true,exactText:true,text:el.text,raw:el.raw,
        safeWriteCurrent:()=>{scopes++;return owner;},safe:{body:()=>true}};
    assert.equal(usable(s),true);
    el.raw='Hello';
    assert.equal(usable(s),false);
    el.raw=s.raw;el.text='原稿';
    assert.equal(usable(s),false);
    el.text=s.text;el.unreadable=true;
    assert.equal(usable(s),false);
    owner=false;el.unreadable=false;
    assert.equal(usable(s),false);
    assert.equal(visits,4);
    assert.equal(scopes,5);
    // Only the non-exact snapshot uses a trimmed text comparison.
    el.text=el.raw;
    assert.equal(usable({...s,exactText:false,safeWriteCurrent:null}),false);
});
test('one composer scope per draft snapshot, original scope survives the native write',()=>{
    const code=extract(web,'function snapshot(el','function valid(s)')+
        extract(web,'function captureWebDraft(el)','async function translate(background');
    const checks=[];
    let reads=0;
    const env={epoch:1,chatRevision:1,editRev:1,observed:'old',clean:text=>text.trim(),configRev:1,location:{href:'fixture'},stamp:()=>1,
        changed(){env.editRev++;},readSendEditor(el,mode){
            assert.equal(mode,'draftPair');
            reads++;
            if(el.unreadable)return null;
            return {raw:el.value,text:el.value};
        },
        watchComposer(el,allowIdleMenu){
            checks.push([el.value,allowIdleMenu]);
            const owner=el.owner;
            return ()=>owner===el.owner;
        }};
    const {snapshot,captureWebDraft,captureWritten}=vm.runInNewContext(code+';({snapshot,captureWebDraft,captureWritten})',env);
    const el={value:'old',owner:'A'};
    const before=captureWebDraft(el);
    assert.deepEqual(checks,[['old',true]]);
    assert.equal(before.rev,2);
    el.value='new';
    assert.throws(()=>captureWritten(el,'another',before.safe));
    el.unreadable=true;
    assert.throws(()=>captureWritten(el,'new',before.safe));
    el.unreadable=false;
    assert.equal(env.editRev,2);
    assert.equal(env.observed,'old');
    const previous=reads;
    const after=captureWritten(el,'new',before.safe);
    assert.equal(reads-previous,1);
    assert.equal(after.rev,3);
    assert.equal(env.observed,'new');
    assert.equal(after.raw,'new');
    assert.equal(after.text,'new');
    assert.equal(after.safe,before.safe);
    el.owner='B';
    assert.equal(after.safe(),false);
    assert(snapshot(el,true).safe());
    assert.deepEqual(checks,[['old',true],['new',undefined]]);
});
test('built translator keeps both ends of long context for bubbles, drafts and replies',()=>{
    const source=extract(web,'function contextExcerpt(', 'function getRecentContext(');
    const excerpt=vm.runInNewContext(source+'\ncontextExcerpt');
    for(const limit of [300,600,1200]){
        const exact='x'.repeat(limit);
        assert.equal(excerpt(exact,limit),exact);
        const long='start'+exact+'end';
        const result=excerpt(long,limit);
        assert.equal(result.length,limit);
        assert.match(result,/^startx+…x+end$/);
    }
});
test('browser accepts translated affirmation only for the matching speaker',()=>{
    const body=extract(web,'const ANSWER_OPENERS =','function isSearch(');
    const check=vm.runInNewContext(body+'\nlooksLikeAnswer');
    const source='我当然是想在这里长期发展。不得不说，这里有很多机会。';
    assert.equal(check('Of course I want to stay here long term. There are many opportunities here.',source),false);
    const affirmative='绝对的 这才是芝士蛋糕的正确食用方式';
    assert.equal(check('Absolutely, this is the right way to eat cheesecake.',affirmative),false);
    assert.equal(check('Absolutely!','绝对的！'),false);
    assert.equal(check('Absolutely, I can help you translate this.',affirmative),true);
    assert.equal(check("Absolutely! Here's the translation: Hello.",affirmative),true);
    assert.equal(check('Absolutely, this is good.','绝对不能这样做。'),true);
    assert.equal(check('Absolutely!','绝对的 这个没问题。'),true);
    const confirmed='确实，这里可以。';
    const {translatedOpener}=require('../tools/translation-opener.cjs');
    for(const [out,accept] of [['Certainly, this works.',true],['Certainly!',false],
        ['Certainly, here is the translation: This works.',false],['Certainly, I can help.',false]]){
        assert.equal(check(out,confirmed),!accept,out);
        assert.equal(translatedOpener(out,confirmed),accept,out);
    }
    assert.equal(check('Of course I can help you translate this.',source),true);
    assert.equal(check('Of course I am happy to help.','我当然愿意帮忙。'),false);
    assert.equal(check('Of course I know. Here is my home.','我当然知道。这里是我的家。'),false);
    assert.equal(check('Of course, here is the translation: I like you.','当然喜欢你。'),true);
    assert.equal(check('Of course I want to stay here.','你当然是想留在这里。'),true);
});
test('same text in a reused message node cannot keep a translation from another message',()=>{
    const body=extract(web,'function bubbleAnchor(el)','function translateBubble(el');
    let scope='room',mid='1';
    const el={closest:q=>q.startsWith('[data-message-id]')?{getAttribute:()=>mid}:null};
    const api=vm.runInNewContext(body+';({sameBubble,bubbleAnchor})',{webChatKey:()=>scope});
    const r={...api.bubbleAnchor(el),row:{isConnected:true,previousElementSibling:el}};
    assert.ok(api.sameBubble(el,r));mid='2';assert.ok(!api.sameBubble(el,r));
    mid='1';scope='next';assert.ok(!api.sameBubble(el,r));scope='room';
    r.row.previousElementSibling={};assert.ok(!api.sameBubble(el,r));
    r.inside=true;r.row.parentElement=el;assert.ok(api.sameBubble(el,r));
});
test('late promoted results release their slot without changing newer translations or metrics',()=>{
    const body=extract(web,'function finish(task, error, out)','function drain()');
    const sched={active:1,background:1},tasks=new Map(),metrics=new Map([['bubble:x','running']]);
    let rejected,drains=0;
    const finish=vm.runInNewContext(body+'\nfinish',{configRev:2,tasks,sched,metrics,recordDelivery(){},clearTimeout,drain(){drains++}});
    const task={key:'one',version:1,started:true,background:true,priority:1,which:'bubble',provider:'x',clients:new Set([{reject:e=>rejected=e.message}])};
    tasks.set(task.key,task);finish(task,null,'old');finish(task,null,'old');
    assert.equal(rejected,'已取消');assert.equal(metrics.get('bubble:x'),'running');
    assert.deepEqual(sched,{active:0,background:0});assert.equal(drains,1);assert.equal(tasks.size,0);
});
test('failed page refresh cannot acknowledge the same settings without retrying',()=>{
    let listener,attempts=0;
    const ctx={chrome:{storage:{onChanged:{addListener:f=>listener=f}}},__k:x=>x,KEY:'key',
        cfg:{lang:'en'},savedCfg:{lang:'en'},configRev:0,structuredClone,console:{warn(){}},
        invalidate(){},cache:{clear(){}},applyWebSessionPreferences(){},refreshWebSessionControls(){},
        applyAppearanceAll(){if(++attempts===1)throw Error('not ready')}};
    const subscribe=extract(web,'function listenStorage(', 'let __btContextInfo=');
    vm.runInNewContext(subscribe+extract(web,'const LIVE_FIELDS=','async function saveCfg('),ctx);
    const update=()=>listener({key:{newValue:{lang:'ja'}}},'local');
    assert.throws(update,/not ready/);assert.equal(ctx.savedCfg.lang,'en');
    update();update();assert.equal(attempts,2);assert.equal(ctx.savedCfg.lang,'ja');
});
test('a new edit or IME composition during an asynchronous paste prevents retry',async()=>{
    const body=extract(web,'function createWriteChecks(', 'let addressField=');
    for(const mode of ['edit','ime','revoked']){
        let draft='original',writes=0;
        const el={isConnected:true,focus(){},matches(){return false},dispatchEvent(){return true}};
        let seq=0;
        const env={gate:{revision:()=>seq},btSite:{trustedWrite:false},watchComposer:()=>()=>true,editor:el,epoch:1,configRev:1,stamp:()=>1,clean:x=>x,value:()=>draft,
            leaksChinese:x=>/\p{Script=Han}/u.test(x),safeComposer:{accepts:()=>true},
            same:(_,x)=>draft===x,composing:false,visible:()=>true,location:{hostname:'example.org'},
            document:{activeElement:el,createRange:()=>({selectNodeContents(){}}),execCommand(op){if(op==='insertText')writes++}},
            window:{getSelection:()=>({removeAllRanges(){},addRange(){}})},
            sleep:async()=>{if(mode==='edit')draft='new text';else if(mode==='revoked')seq++;else env.composing=true}};
        const createWriter=extract(web,'function createEditorWrites()', 'function createDraftHistory()');
        env.editorWrites=vm.runInNewContext(createWriter+'\ncreateEditorWrites()',env);
        const owner=env.editorWrites.begin();
        const write=vm.runInNewContext(body+'\nforceSetText',env);
        await assert.rejects(write(el,'中文原文'),/不写入中文原文/);
        assert.equal(draft,'original');
        await assert.rejects(write(el,'translated'),e=>e.contextChanged===true);
        assert.equal(env.editorWrites.target,null);
        assert.equal(env.editorWrites.busy,true);
        owner.close();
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
    const code=fs.readFileSync('payload/resources/app/ui/personalize.js','utf8');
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
test('Only the Chinese target can authorize an original, independent of stored site preferences',()=>{
    const code=extract(web,"const allowChineseOriginal =", 'let manualDraft = null;');
    const cfg={lang:'en'},actions=[];
    const allowed=vm.runInNewContext(code+';allowChineseOriginal',{cfg,
        chrome:{get storage(){actions.push('storage');throw Error('must ignore old override')}}});
    for(const lang of ['en','es','ja','yue','zh-CN','en',undefined]){
        cfg.lang=lang;assert.equal(allowed(),lang==='zh-CN');
    }
    assert.deepEqual(actions,[]);
});
test('The built translator cannot load, restore or toggle the old per-site authorization',()=>{
    assert.doesNotMatch(web,/bt:hanMode:v1|toggleHan|hanConfirm|manualHanMode/);
    assert.match(web,/manualAllowed:.*allowChineseOriginal\(\).*usable\(translated\)/);
});
test('network errors allow only known host messages and release abort listeners',async()=>{
    const runtime=fs.readFileSync('payload/resources/app/patch/inject/bundle-isolated.js','utf8');
    const result=extract(runtime,"{ type, error: (e?.fromHost"," } : { type }");
    const sanitize=vm.runInNewContext("e=>{const type='error';return ("+result+" }).error}");
    const label='代理连接失败，请检查该通道的代理设置。';
    assert.equal(sanitize({fromHost:true,message:label}),label);
    for(const e of [{message:label},{fromHost:true,message:'secret'}])assert.equal(sanitize(e),'request rejected or failed');
    const code=extract(runtime,'const queue = new Map(), pending = new Map();','let lastError;');
    const rt=vm.runInNewContext(code+'\n;({host,pump:__btPump,reply:__btReply,pending,queue})',
        {DOMException,setTimeout,clearTimeout,TOP:true,location:{origin:'https://example.org'}});
    const ctl=new AbortController();
    const count=()=>require('node:events').getEventListeners(ctl.signal,'abort').length;
    for(let i=0;i<250;i++){
        const p=rt.host('fetch',{},1000,ctl.signal);
        const [m]=await rt.pump();
        rt.reply(m.id,true,i);
        assert.equal(await p,i);
    }
    assert.equal(count(),0);
    const failed=rt.host('fetch',{},1000,ctl.signal);
    const [request]=await rt.pump();
    rt.reply(request.id,false,'offline');
    await assert.rejects(failed,/offline/);assert.equal(count(),0);
    const p=rt.host('fetch',{},1000,ctl.signal);
    const [sent]=await rt.pump();
    ctl.abort();
    await assert.rejects(p,{name:'AbortError'});assert.equal(count(),0);
    await assert.rejects(rt.host('fetch',{},1000,ctl.signal),{name:'AbortError'});
    const next=rt.host('fetch',{},1000);
    const [current]=await rt.pump();
    rt.reply(sent.id,true,'late');
    assert.equal(rt.pending.size,1);
    rt.reply(current.id,true,'current');
    assert.equal(await next,'current');
    assert.equal(rt.pending.size,0);
    assert.equal(rt.queue.size,0);
});

test('Badoo registration covers all worlds and only admits regional chat callers',()=>{
    const dir='payload/resources/app/patch';
    const read=file=>fs.readFileSync(dir+'/'+file,'utf8');
    const files=['manifest.json','background/bt-remote-host.js','background/worker.js',
        'contentscript/wbx-translate.js','contentscript/wbx-main-send-guard.js','contentscript/wbx-input-lock.js'];
    for(const file of files) assert.match(read(file),/badoo\\?\.com/,file);
    const worker=read('background/worker.js');
    const caller=vm.runInNewContext(extract(worker,'function isBeyondCaller(sender)', '// Each service')+';isBeyondCaller',
        {URL,chrome:{runtime:{id:'fixture'}}});
    const allowed=(host,path='/pt-BR/messages/123')=>caller({id:'fixture',frameId:0,tab:{},url:'https://'+host+path});
    for(const host of ['badoo.com','www.badoo.com','euw4.badoo.com','usc1.badoo.com','us-2.chat.badoo.com']){
        assert.equal(allowed(host),true);
        for(const path of ['/messages/','/login','/profile/123'])assert.equal(allowed(host,path),false);
    }
    for(const host of ['evilbadoo.com','badoo.com.evil.com','-x.badoo.com','a..badoo.com'])assert.equal(allowed(host),false);
    // The shipped manifest supplies both initial registration and recovery on existing tabs.
    const manifest = JSON.parse(read('manifest.json'));
    const {groups, loadedKey} = vm.runInNewContext(extract(worker,'const groups = () => (chrome.runtime.getManifest()', 'const checking = new Map()')+';({groups,loadedKey})',
        {chrome:{runtime:{getManifest:()=>manifest}}});
    assert.doesNotMatch(worker,/\.registerContentScripts\(/);
    for(const pattern of ['https://badoo.com/*','https://*.badoo.com/*']){
        const required = manifest.content_scripts.filter(g=>g.matches.includes('https://pof.com/*'));
        assert.ok(required.length && required.every(g=>g.matches.includes(pattern)));
        const active = groups().filter(g=>g.matches.includes(pattern));
        assert.deepEqual(Array.from(active,loadedKey).filter(Boolean).sort(),['guard','translate']);
        assert.ok(active.every(g=>g.run_at==='document_start'));
        assert.ok(active.some(g=>g.world!=='MAIN' && g.js.includes('contentscript/wbx-input-lock.js')));
    }
});
