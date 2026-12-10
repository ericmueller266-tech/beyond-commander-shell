// 本机混元翻得更准（tools/local-translate-accuracy.cjs）：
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

test('Chinese sayings get the local wording of the target language, without false hits', () => {
  assert.deepEqual(C.idiomRefs('他又放我鸽子了', 'fr'), [['放我鸽子', 'poser un lapin']]);
  assert.deepEqual(C.idiomRefs('我想你了', 'de'), [['想你', 'ich vermisse dich']]);
  assert.deepEqual(C.idiomRefs('我想你帮我看看', 'en'), []);
  assert.deepEqual(C.idiomRefs('加油站在哪', 'en'), []);
  assert.deepEqual(C.idiomRefs('这个 666 元', 'en'), []);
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

test('an echoed prompt is retried without background, then with the English template', async () => {
  const bodies = [];
  const answers = ['【待翻译文本】你是谁', '将以下文本翻译为粤语，注意只需要输出翻译后的结果', '你係邊個？'];
  const r = await C.hymtTranslate({ text: '你是谁', to: 'yue', context: ['Them: Hahaha'], post: async (u, b) => { bodies.push(b.messages[0].content); return reply(answers.shift()); } });
  assert.equal(r.ok, true);
  assert.equal(r.text, '你係邊個？');
  assert.match(bodies[0], /背景信息/);
  assert.doesNotMatch(bodies[1], /背景信息/);
  assert.match(bodies[2], /^Translate the following text into Cantonese/);
});
