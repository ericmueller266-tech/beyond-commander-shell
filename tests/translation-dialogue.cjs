// 从构建后的兼容扩展中核对通道响应、草稿和气泡对接。
// 1. 翻译上下文默认 4 条；旧设置里存着的 0 条升级时改成 4 条，只改一次（之后用户改回 0 就是 0）
// 2. 「修正并记住」：上下文变了也认（同一聊天、同一句原文）；完全一样的那条优先
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const bundle = path.resolve(process.argv[2] || path.join(__dirname, '../payload/resources/app/patch/contentscript/wbx-translate.js'));
const source = fs.readFileSync(bundle, 'utf8');
const langs = source.slice(source.indexOf('const BT_WB_LANGUAGES'), source.indexOf('];', source.indexOf('const BT_WB_LANGUAGES')) + 2);
const block = source.slice(source.indexOf('const BT_TONES'), source.indexOf('function labelFor('));
const ctx = { TextEncoder, crypto:require('node:crypto') }; vm.runInNewContext(langs.replace('const BT_WB_LANGUAGES', 'var BT_WB_LANGUAGES') + '\n' + block + '\nthis.api={normalizeWorkbench,normalizeChatPreferences,correctionFor};', ctx);
const { normalizeWorkbench, normalizeChatPreferences, correctionFor } = ctx.api;

test('large workbenches keep dictionary limits without repeated prefix scans', () => {
  // 在独立上下文计数，避免共享全局对象，也不按 CI 机器速度设置毫秒门槛。
  const isolated = {TextEncoder};
  const read = vm.runInNewContext(langs + '\n' + block + `
    const keys = Object.keys;
    let visited = 0;
    Object.keys = o => { const result = keys(o); visited += result.length; return result; };
    value => { visited = 0; const saved = normalizeWorkbench(value); return {saved, visited}; }
  `, isolated);
  const limits = [
    ['defaultsByScope', 1000, {lang:'ja'}, /工作区设置过多/],
    ['chats', 2000, {lang:'fr',updated:7}, /聊天设置过多/],
    ['labels', 1000, {title:'fixture',color:'blue'}, /账号标记格式错误/],
    ['sharedVersions', 200, 42, /统一库版本记录无效/],
    ['pendingShared', 200, {baseRevision:0}, /待同步通道记录无效/]
  ];
  const key = i => 'custom:00000000-0000-0000-0000-' + String(i).padStart(12, '0');
  const full = {};
  for (const [name, limit, row, message] of limits) {
    const values = Object.fromEntries(Array.from({length:limit}, (_, i) => [key(i), row]));
    assert.throws(() => read({[name]:{...values,[key(limit)]:row}}), message);
    full[name] = values;
  }
  const original = JSON.stringify(full);
  const {saved,visited} = read(full);
  assert.equal(JSON.stringify(full), original);
  assert.equal(JSON.stringify(normalizeWorkbench(saved)), JSON.stringify(saved));
  for (const [name, limit, row] of limits) {
    assert.equal(Object.keys(saved[name]).length, limit);
    const last = saved[name][key(limit - 1)];
    if (typeof row === 'number') assert.equal(last, row);
    else for (const [k,v] of Object.entries(row)) assert.equal(last[k], v);
  }
  for (const reserved of ['__proto__','constructor','prototype'])
    assert.throws(() => read({chats:{[reserved]:{}}}), /标识无效/);
  assert.ok(visited <= 4400 * 4, 'excess dictionary enumeration: ' + visited);
});

test('reply suggestions cannot fall through to a translation-only channel', () => {
  const a=source.indexOf('function startRequest(t)'), b=source.indexOf('function sleep(ms)',a);
  const policy=source.match(/const isAIProvider\s*=.*?;/)?.[0];
  assert.ok(policy && a>=0 && b>a);
  let rejected;
  const start=vm.runInNewContext(policy+'\n'+source.slice(a,b)+'\nstartRequest',{
    configRev:1, finish:(_,error)=>{rejected=error;}, checkLimit(){assert.fail('unsupported reply reached request preparation');}
  });
  for(const provider of ['hymt','edge','google','deepl']){
    const task={version:1,customPrompt:'reply',provider,options:provider==='deepl'?{provider}:null};
    rejected=null;
    start(task);
    assert.match(rejected?.message||'',/智能回复请先选择 AI 消息翻译通道/);
  }
});

test('built translator and channel probe reject partial successes before accepting a new response', () => {
  const TC = require(path.join(path.dirname(bundle), 'bt-translate-core.js'));
  let raw, result;
  const env = {
    TC, configRev: 1, checkLimit() {}, composePrompt: text => text, retryDeepL: () => false,
    setTimeout() {}, noteChannel() {}, finish: (_, error, output) => { result = { error, output }; },
    GM: { xmlHttpRequest(req) { req.onload({ status: 200, responseText: raw }); } },
    buildCustomRequest: () => ({ method: 'POST' })
  };
  for (const [start, end] of [['function startRequest(t)', 'function sleep(ms)'],
      ['function diagnosticResult(', 'async function runChannelDiagnostic('],
      ['function extractCustomText(', 'function customCacheParts(']]) {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert.ok(a >= 0 && b > a);
    vm.runInNewContext(source.slice(a, b), env);
  }
  const custom = 'custom:abcdabcd-1234-5678-abcd-123456789abc';
  for (const provider of ['cohere', 'openrouter', custom, 'gemini']) {
    const options = { provider, model: 'test', apiFormat: 'chat', custom: provider === custom };
    for (const limited of [true, false]) {
      const text = limited ? 'partial' : 'Hello';
      const response = provider === 'cohere' ? { finish_reason: limited ? 'MAX_TOKENS' : 'COMPLETE', message: { content: [{ type: 'text', text }] } } :
        provider === 'gemini' ? { candidates: [{ finishReason: limited ? 'MAX_TOKENS' : 'STOP', content: { parts: [{ text }] } }] } :
        { choices: [{ finish_reason: limited ? 'max_tokens' : 'stop', message: { content: text } }] };
      raw = JSON.stringify(response);
      result = undefined;
      env.startRequest({ version: 1, provider, options, text: '你好', to: 'en' });
      const probe = env.diagnosticResult({ ...options, customChannel: options.custom }, 200, raw, 5);
      if (limited) {
        assert.match(result.error?.message || '', /模型输出未完成/, provider);
        assert.equal(result.output, undefined);
        assert.equal(probe.code, 'invalid-output');
        assert.equal(probe.preview, undefined);
      } else {
        assert.equal(result.error, null, provider);
        assert.equal(result.output, 'Hello');
        assert.equal(probe.preview, 'Hello');
      }
    }
  }
});

test('all selectable language targets round-trip through correction memory',()=>{
  const record={id:'fixture',scope:'chat',lane:'bubble',source:'明天见',text:'fixture',variant:'test'};
  for(const [to] of ctx.BT_WB_LANGUAGES){
    const row={...record,to};
    const saved=ctx.rememberCorrection(normalizeWorkbench(),row);
    assert.equal(correctionFor(normalizeWorkbench(JSON.parse(JSON.stringify(saved))),row)?.text,row.text,to);
  }
  assert.throws(()=>ctx.rememberCorrection(normalizeWorkbench(),{...record,to:'invalid'}),/人工修订格式错误/);
});

test('new chats get 4 context messages by default', () => {
  assert.equal(normalizeChatPreferences({}).translationContext, 4);
});
test('old saved 0 becomes 4 once; a 0 chosen after the upgrade stays 0', () => {
  const old = normalizeWorkbench({ version: 1, defaults: { translationContext: 0 }, chats: { a: { translationContext: 0 }, b: { translationContext: 8 } } });
  assert.equal(old.defaults.translationContext, 4);
  assert.equal(old.chats.a.translationContext, 4);
  assert.equal(old.chats.b.translationContext, 8);
  assert.equal(old.contextV2, true);
  const chosen = normalizeWorkbench({ ...old, chats: { ...old.chats, a: { ...old.chats.a, translationContext: 0 } } });
  assert.equal(chosen.chats.a.translationContext, 0, 'after the upgrade a deliberate 0 is kept');
});
test('saved corrections still apply when the context changed', () => {
  const row = (id, variant, text, updated) => ({ id, scope: 'chat1', lane: 'bubble', to: 'zh-CN', source: 'Me ha dejado plantado', variant, text, updated });
  const wb = { memory: [row('a', 'ctx-old', '他放我鸽子了', 1), row('b', 'ctx-other', '他又放我鸽子了', 2)] };
  const q = v => correctionFor(wb, { scope: 'chat1', lane: 'bubble', to: 'zh-CN', source: 'Me ha dejado plantado', variant: v })?.text;
  assert.equal(q('ctx-old'), '他放我鸽子了', 'exact context match wins');
  assert.equal(q('ctx-new'), '他又放我鸽子了', 'otherwise the latest correction for the same sentence');
  assert.equal(correctionFor(wb, { scope: 'chat2', lane: 'bubble', to: 'zh-CN', source: 'Me ha dejado plantado', variant: 'x' }), null, 'other chats are not affected');
});
test('creating corrections in different contexts never overwrites the fallback record',()=>{
  for(const lane of ['bubble','draft','reverse']){
    const q={scope:'room',lane,to:'zh-CN',source:'bank'};
    let wb=normalizeWorkbench({});
    const save=(variant,text)=>{wb=normalizeWorkbench(JSON.parse(JSON.stringify(ctx.rememberCorrection(wb,{...q,variant,text}))));};
    const read=variant=>correctionFor(wb,{...q,variant});
    save('river','河岸');
    const first=read('river').id;
    save('finance','银行');
    assert.equal(wb.memory.length,2);
    assert.notEqual(read('finance').id,first);
    assert.equal(read('river').text,'河岸');
    assert.equal(read('other').text,'银行');
    save('river','河畔');
    assert.equal(read('river').id,first);
    assert.equal(wb.memory.length,2);
    assert.equal(read('other').text,'河畔');
    assert.equal(read('finance').text,'银行');
    wb=normalizeWorkbench({memory:wb.memory.filter(row=>row.id!==first)});
    assert.equal(read('river').text,'银行');
  }
});
test('editing or removing one variant preserves other exact matches and the latest fallback',()=>{
  const a={id:'a',scope:'room',lane:'bubble',to:'zh-CN',source:'bank',variant:'river',text:'河岸',updated:1};
  const b={...a,id:'b',variant:'money',text:'银行',updated:2};
  const before=normalizeWorkbench({memory:[a,b]});
  const edited=ctx.rememberCorrection(before,{...a,text:'河畔'});
  const removed=normalizeWorkbench({...edited,memory:edited.memory.filter(r=>r.id!=='a')});
  for (const wb of [before,edited,removed])assert.equal(correctionFor(wb,b).text,'银行');
  assert.equal(correctionFor(edited,a).text,'河畔');
  assert.equal(correctionFor(removed,a).text,'银行');
});
test('context for the draft carries the bubble translation of their messages', () => {
  const fn = source.slice(source.indexOf('    function getRecentContext('), source.indexOf('    function request('));
  const them = { id: 'them', isConnected: true }, me = { id: 'me', isConnected: true }, input = { id: 'input', matches: () => true, isContentEditable: true };
  const texts = new Map([[them, 'Me ha vuelto a dejar plantado'], [me, 'No pasa nada']]);
  const records = new Map([[them, { ready: true, src: 'Me ha vuelto a dejar plantado', output: '他又放我鸽子了' }]]);
  const sandbox = { records, sameBubble:(el,r)=>records.get(el)===r, cfg: { context: 4 }, messageList: () => [them, me], original: el => texts.get(el) || '', isIncoming: el => el === them, contextExcerpt: (t, n) => String(t).slice(0, n) };
  vm.runInNewContext(fn + '\nthis.getRecentContext=getRecentContext;', sandbox);
  const out = sandbox.getRecentContext(input, 4);
  const before = [...sandbox.getRecentContext(me, 4)];
  records.clear();
  assert.deepEqual([...sandbox.getRecentContext(me, 4)],before,'prior bubble finishing does not invalidate the current job');
  assert.deepEqual([...out], ['Them: Me ha vuelto a dejar plantado（中文：他又放我鸽子了）', 'Me: No pasa nada']);
});

test('live global channel rename and removal preserve local channels and draft selection',async()=>{
 const cfg={profiles:{mine:{name:'local'}},savedKeys:[],draft:'custom:1'};
 let fresh={},count=0,clears=0;
 const sandbox={cfg,configRev:0,cache:{clear(){clears++}},structuredClone,KEY:'x',__k:k=>k,LANES:['draft'],chrome:{storage:{local:{get:async()=>({x:fresh})}}},migrateSavedKeys:r=>r||[],invalidate(){},refreshWebSessionControls(){count++},settings:null,notify:assert.fail};
 vm.runInNewContext(source.slice(source.indexOf('let commanderRevision='),source.indexOf('function refreshWebSessionControls()')),sandbox);
 for(const name of ['第一组','第二组（中文）']){
  fresh={profiles:{'custom:1':{name}},savedKeys:[{id:'commander-a',provider:'custom:1'}]};
  await sandbox.reloadCommanderKeys();
  assert.equal(cfg.profiles['custom:1'].name,name);assert.equal(cfg.draft,'custom:1');
 }
 fresh={};await sandbox.reloadCommanderKeys();assert.equal(cfg.profiles['custom:1'],undefined);
 assert.equal(cfg.profiles.mine.name,'local');assert.equal(count,3);
 assert.equal(sandbox.configRev,3);assert.equal(clears,3);
});

test('one contact cannot change another contact or the default language',()=>{
 const state={TextEncoder,location:{href:'https://chat.example/inbox',origin:'https://chat.example'},WA:false,clean:x=>x};
 const stamp=source.slice(source.indexOf('function defaultContactKey(el)'),source.indexOf('function messageAdapter(site)'))+'\nvar stamp=defaultContactKey;';
 vm.runInNewContext(langs.replace('const BT_WB_LANGUAGES','var BT_WB_LANGUAGES')+'\n'+block+'\n'+stamp,state);
 function chat(id){return state.stamp({closest:s=>s.includes('data-thread-id')?{getAttribute:a=>a==='data-thread-id'?id:null}:{querySelector:()=>null}})}
 const a=chat('a'), b=chat('b');assert.notEqual(a,b);
 let wb=state.normalizeWorkbench({defaultsByScope:{account:{lang:'en'}}});
 wb=state.rememberChat(wb,'account',a,{lang:'es'});
 assert.equal(state.chatPreferences(wb,'account',b).lang,'en');
 wb=state.rememberChat(wb,'account',b,{lang:'fr'});
 wb=state.normalizeWorkbench(JSON.parse(JSON.stringify(wb)));
 assert.equal(state.chatPreferences(wb,'account',a).lang,'es');
 assert.equal(state.chatPreferences(wb,'account',b).lang,'fr');
 assert.equal(state.chatPreferences(wb,'account',chat('new')).lang,'en');
});

test('web and Signal lanes only offer free and configured providers',()=>{
 const {compactProviders}=require('../tools/compact-channels.cjs');
 for(const ms of ['edge','local']){
  const options=[['google','谷歌'],[ms,'微软'],['hymt','混元'],['deepseek','DeepSeek'],['openai','OpenAI']];
  const custom=[['custom:a','编辑器']];
  assert.deepEqual(compactProviders(options,{},custom),options.slice(0,3));
  assert.deepEqual(compactProviders(options,{openai:{key:'old'},deepseek:{key:'global',name:'工作'},'custom:a':{name:'自定义名',key:'local'}},custom).slice(3),[['deepseek','工作'],['openai','OpenAI'],['custom:a','自定义名']]);
 }
});

test('read-only channel details hide short keys and secrets embedded in model names',()=>{
 const {channelSummary}=require('../tools/compact-channels.cjs');
 const cfg={draft:'a',bubble:'b',reverse:'off',profiles:{a:{model:'gpt-4o',key:'secret-HncA'},b:{model:'prefix-abc',key:'abc'}}};
 assert.equal(channelSummary(cfg),'草稿：gpt-4o · •••• HncA　气泡：••••');
 cfg.draft='off';cfg.bubble='off';
 assert.equal(channelSummary(cfg),'');
});

test('Signal drops only pending edits confirmed by the host before merging',async()=>{
 const pendingShared={openai:{},deepl:{}};
 const sandbox={window:{addEventListener(){}},settings:{hidden:true},cfg:{workbench:{pendingShared}},
  sharedLibrary:{pull:async()=>{},state:{commanderProfiles:['openai']}},
  dropPendingShared:id=>delete pendingShared[id],mergeSharedLibrary:async()=>{sandbox.remaining=Object.keys(pendingShared)}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../tools/assets/signal-choices.js'),'utf8'),sandbox);
 await sandbox.pullShared();
 assert.deepEqual(sandbox.remaining,['deepl']);
});
