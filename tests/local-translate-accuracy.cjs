// 本机混元翻得更准：
// 1. 口语说法、术语库作为参考译法，按官方“参考下面的翻译”模板交给模型
// 2. 数字、金额、日期、网址丢了：把它们作为“原样保留”的参考再翻一次，取丢得少的那次
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const C = require(process.argv[2] || path.join(__dirname, '../payload/resources/app/patch/contentscript/bt-translate-core.js'));

const reply = (text) => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }) });

test('slang in European languages becomes reference translations', () => {
  const cases = [
    ['lol he stood me up again tbh', 'stood me up'],
    ['Il m’a posé un lapin, je suis crevé', 'posé un lapin'],
    ['Keine Ahnung, ist mir egal', 'ist mir egal'],
    ['Mi ha dato buca, che palle', 'che palle'],
    ['Ele me deu o bolo kkkk', 'me deu o bolo'],
    ['Спс, без проблем', 'без проблем'],
    ['Ik ben kapot, tot straks', 'tot straks'],
    ['Wystawił mnie, mam dość', 'mam dość'],
  ];
  for (const [text, phrase] of cases) assert.ok(C.idiomRefs(text, 'zh-CN').some(([a]) => a === phrase), text);
});

test('Spanish me cuadra only gets the negative reference with an explicit no', async () => {
  const prompts = [];
  const post = async (url, body) => { prompts.push(body.messages[0].content); return reply('译文'); };
  for (const text of ['No me cuadra.', 'Me cuadra.', 'Sí, me cuadra.']) {
    await C.hymtTranslate({ text, to: 'zh-CN', context: ['Them: ¿Te parece bien?'], post });
  }
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /No me cuadra 翻译成 说不通/);
  for (const prompt of prompts.slice(1)) {
    assert.doesNotMatch(prompt, /说不通/);
    assert.match(prompt, /Them: ¿Te parece bien\?/);
  }
});

test('Chinese sayings get the local wording of the target language, without false hits', () => {
  assert.deepEqual(C.idiomRefs('他又放我鸽子了', 'fr'), [['放我鸽子', 'poser un lapin']]);
  assert.deepEqual(C.idiomRefs('我想你了', 'de'), [['想你', 'ich vermisse dich']]);
  assert.deepEqual(C.idiomRefs('我想你帮我看看', 'en'), []);
  assert.deepEqual(C.idiomRefs('加油站在哪', 'en'), []);
  assert.deepEqual(C.idiomRefs('这个 666 元', 'en'), []);
});

test('Chinese requests keep context without suggesting a promise to pay', async () => {
  for (const [text, pay] of [
    ['我请你帮我确认一下金额。', false], ['我请你不要付款。', false],
    ['我请你提供订单号。', false], ['我请客户再确认一次。', false],
    ['今天我请客。', true], ['今天我请你！', true], ['我请你吃饭。', true], ['我请你喝咖啡。', true],
  ]) {
    const prompts = [];
    const result = await C.hymtTranslate({ text, to: 'en', context: ['Them: earlier'], post: async (_, body) => {
      prompts.push(body.messages[0].content);
      return reply('Synthetic response');
    } });
    assert.ok(result.ok);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].endsWith(text));
    assert.equal(prompts[0].includes("it's on me"), pay, text);
    assert.equal(prompts[0].includes('Them: earlier'), !pay, text);
  }
});

test('term library comes first, at most 8 references', () => {
  const refs = C.hymtRefs('lol tbh btw idk imo brb ngl lmk nvm', 'zh-CN', [['ACME', 'ACME']]);
  assert.deepEqual(refs[0], ['ACME', 'ACME']);
  assert.equal(refs.length, 8);
});

test('prompt uses the official terminology template', () => {
  const p = C.hymtPrompt('他放我鸽子', 'fr', '', [['放我鸽子', 'poser un lapin']]);
  assert.match(p, /^参考下面的翻译：\n放我鸽子 翻译成 poser un lapin\n\n将以下文本翻译为法语，注意只需要输出翻译后的结果，不要额外解释：\n他放我鸽子$/);
  const e = C.hymtPrompt('stood me up', 'en', '', [['ACME', 'ACME']]);
  assert.match(e, /^Reference the following translations:\nACME translates to ACME\n\nTranslate the following text into English\./);
  assert.match(C.hymtPrompt('x', 'en'), /^Translate the following text into English/);
});

test('missing numbers and links are caught', () => {
  assert.deepEqual(C.missingTokens('Price $1,500 by 12/10, see https://a.com/x', '价格 1500 美元，12月10日前，见 https://a.com/x'), []);
  assert.deepEqual(C.missingTokens('Price $1,500 by 12/10', '价格 150 美元，12月前'), ['$1,500', '12/10']);
  assert.deepEqual(C.missingTokens('2 people', '两个人'), []);
  assert.deepEqual(C.missingTokens('Price $150', '价格 1500 美元'), ['$150']);
  assert.deepEqual(C.missingTokens('Discount 5%', '优惠 15%'), ['5%']);
  assert.deepEqual(C.missingTokens('5%', '5'), ['5%']);
  assert.deepEqual(C.missingTokens('$15.99', '$99.15'), ['$15.99']);
  assert.deepEqual(C.missingTokens('12/10', '10/12'), ['12/10']);
  assert.deepEqual(C.missingTokens('$150 and $150', '只有 150'), ['$150']);
  assert.deepEqual(C.missingTokens('$1 500', '1500'), []);
  assert.deepEqual(C.missingTokens('See https://a.com/x', '见 https://a.com/x，谢谢'), []);
  assert.deepEqual(C.missingTokens('See https://a.com/x', '见 https://a.com/xyz'), ['https://a.com/x']);
  assert.deepEqual(C.missingTokens('See https://A.com/X', '见 https://a.com/X。'), []);
  assert.deepEqual(C.missingTokens('See https://a.com/X', '见 https://a.com/x'), ['https://a.com/X']);
  assert.deepEqual(C.missingTokens('Email x@a.com', '邮箱 x@a.com.cn'), ['x@a.com']);
  assert.deepEqual(C.missingTokens('Price $150 https://a.com/150', '价格 https://a.com/150'), ['$150']);
  assert.deepEqual(C.missingTokens('Price $1500', '价格 1,500 美元'), []);
});

test('a translation that drops a number is retried with the numbers kept', async () => {
  const bodies = [];
  const answers = ['价格150美元', '价格1500美元'];
  const post = async (url, body) => { bodies.push(body.messages[0].content); return reply(answers.shift()); };
  const r = await C.hymtTranslate({ text: 'Price is $1,500', to: 'zh-CN', post });
  assert.equal(r.ok, true);
  assert.equal(r.text, '价格1500美元');
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], /\$1,500 翻译成 \$1,500/);
});

test('the retry is dropped when it is not better', async () => {
  const answers = ['价格150美元', '价格15美元'];
  const r = await C.hymtTranslate({ text: 'Price is $1,500', to: 'zh-CN', post: async () => reply(answers.shift()) });
  assert.equal(r.text, '价格150美元');
  assert.equal(r.attempts, 2);
});

test('a clean translation is one request and keeps background context', async () => {
  const bodies = [];
  const r = await C.hymtTranslate({ text: 'See you at 10:30', to: 'zh-CN', context: ['Them: hi'], post: async (u, b) => { bodies.push(b.messages[0].content); return reply('10:30 见'); } });
  assert.equal(r.ok, true);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0], /背景信息/);
});

test('an echoed terminology header is rejected', async () => {
  const r = await C.hymtTranslate({ text: 'tbh', to: 'zh-CN', post: async () => reply('参考下面的翻译：说实话') });
  assert.equal(r.ok, false);
});

test('echo with terminology gets one plain retry, preserving literal markers', async () => {
  const calls=[];
  const r=await C.hymtTranslate({text:'tbh',to:'zh-CN',post:async(u,b,ms)=>{
    calls.push(b.messages[0].content);
    return reply(calls.length===1?'参考下面的翻译：说实话':'说实话');
  }});
  assert.equal(r.text,'说实话');
  assert.equal(calls.length,2);
  assert.doesNotMatch(calls[1],/参考下面的翻译/);
  const literal=await C.hymtTranslate({text:'see [Source Text]',to:'zh-CN',post:async()=>reply('请看 [Source Text]')});
  assert.equal(literal.text,'请看 [Source Text]');
  assert.equal(literal.attempts,1);
});
test('reject translated background dialogue and retry only the current sentence',async()=>{
  const text='Please focus on the service and text me afterwards.';
  const echo='他们：早安\n他们：天气真好\n我：晚点喝咖啡\n倒计时了';
  const calls=[];
  const result=await C.hymtTranslate({text,to:'zh-CN',context:['Them: good morning','Me: coffee later'],post:async(u,b)=>{
    calls.push(b.messages[0].content);
    return reply(calls.length===1?echo:'请专心参加礼拜，结束后给我发消息。');
  }});
  assert.equal(result.text,'请专心参加礼拜，结束后给我发消息。');
  assert.equal(result.lostContext,true);
  assert.equal(calls.length,2);
  assert.match(calls[0],/good morning/);
  assert.doesNotMatch(calls[1],/good morning|coffee later/);
  assert.ok(calls[1].includes(text));
  assert.equal(C.cleanOutput(echo,text),'');
  assert.equal(C.dialogueEcho('Them: hi\nMe: hello',text),true);
  assert.equal(C.dialogueEcho('我：你好\n对方：你好','Me: hi\nThem: hello'),false);
  assert.equal(C.dialogueEcho('他们说：好\n明天再聊。',text),false);
  const failed=await C.hymtTranslate({text,to:'zh-CN',context:['Them: hi'],post:async()=>reply(echo)});
  assert.equal(failed.attempts,2);assert.equal(failed.ok,false);assert.equal(failed.text,'');
});

test('all retries share one budget, never expose an echoed prompt',async()=>{
  const budgets=[];
  const r=await C.hymtTranslate({text:'Price is $1,500',context:['Them: hey'],to:'zh-CN',timeoutMs:1000,post:async(u,b,ms)=>{
    budgets.push(ms);await new Promise(resolve=>setTimeout(resolve,12));
    return budgets.length===1?reply('【背景信息】'):reply('参考下面的翻译：错误');
  }});
  assert.equal(r.ok,false);assert.equal(r.text,'');assert.equal(budgets.length,2);
  assert.ok(budgets[1]<budgets[0]);
  assert.equal(C.cleanOutput('# Message to translate\n<source>hello</source>','hello'),'');
});
