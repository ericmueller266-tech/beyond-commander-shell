const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = (name) => fs.readFileSync(__dirname + '/../frontend/core/translation-' + name + '.js', 'utf8');
test('read bubble positions once per scan and preserve source order for ties',()=>{
  const sorted=vm.runInNewContext(read('scan')+'\nbyMessagePosition');
  let reads=0;
  const items=[4,2,5,2,0].map((top,i)=>({i,getBoundingClientRect(){reads++;return {top}}}));
  assert.deepEqual(Array.from(sorted(new Set(items)),n=>n.i),[4,1,3,0,2]);
  assert.equal(reads,items.length);
});
test('long history deduplication preserves the first outermost entries without comparing every row', () => {
  const outermost = vm.runInNewContext(read('scan')+'\noutermostMessages');
  const list = {};
  let reads = 0;
  const row = (parent=list) => ({get parentElement(){reads++;return parent;}});
  const a=row(),b=row(),c=row(),inner=row(b);
  const peers=Array.from({length:5000},()=>row());
  const result=outermost(new Set([row(inner),inner,a,b,c,row(c),a,...peers]));
  const expected=[a,b,c,...peers];
  assert.equal(result.size,expected.length);
  let i=0;
  for(const el of result)assert.equal(el,expected[i++]);
  assert(reads<2*expected.length,'only the ancestor chain of each row should be visited');
});
const pipeline = vm.runInNewContext(
  read('pipeline') +
    '\n({isolate, entityDifference, waitingTranslations, translationPriority, translationTint, renderedTranslation})',
);

test('isolation protects addresses in the draft, context and instruction without importing context tokens', () => {
  const text = '编号 123，访问 https://ex.org/a(b)?id=2 或 a+b@ex.org，原样 __BT_URL_0__';
  const masked = pipeline.isolate(text, ['alice@example.org'], 'see https://ex.org/private');
  assert.equal(masked.restore(masked.text), text);
  assert.doesNotMatch([masked.text, ...masked.context, masked.instruction].join(' '), /ex\.org|example\.org/);
  assert.throws(() => masked.restore(masked.context[0]), /占位符/);
  assert.equal(pipeline.isolate('😸 https://ex.org a+b@ex.org 31').skip, true);
  assert.equal(masked.skip, false);
});

test('web and bridge preserve sentence stops, decimal values and link ownership', () => {
  for (const { isolate, entityDifference } of [pipeline, require('../tools/translation-entities.cjs')]) {
    const text = 'Good.Morning ok.thanks ex.org';
    assert.equal(isolate('Good.Morning? ok.thanks!').text, 'Good.Morning? ok.thanks!');
    const safe = isolate(text);
    assert.equal(safe.text, 'Good.Morning ok.thanks __BT_URL_0__');
    for (const link of ['orders.design/private-document','docs.engineering','x.studio','x.ai','x.io','x.co',
                        'host.academy:8443','new.photography/p?q=secret']) {
      const masked = isolate('查看 '+link);
      assert.equal(masked.text, '查看 __BT_URL_0__');
      assert.equal(masked.restore(masked.text), '查看 '+link);
      assert.ok(entityDifference(link, 'changed.com'));
    }
    assert.equal(safe.restore(safe.text.replace('__BT_URL_', '__bt_url_')), text);
    assert.throws(() => safe.restore('__bt_url_1__'));
    assert.throws(() => isolate('ok').restore('__bt_url_0__'));
    for (const raw of ['0.500', '1.234', '$1.500']) assert.ok(entityDifference(raw, raw.replace('.', '')));
    assert.equal(entityDifference('1.234.567', '1234567'), '');
  }
});

test('plain chat and numeric checks retain the full bridge warnings, including NFKC and dotless hosts', () => {
  const reference = require('../tools/translation-entities.cjs');
  for (const text of ['hello', '收到 😊', '单号００１', '第⑫个', 'check ⁴', 'a://b', 'https://localhost:80',
    'HTTPS://local/a', 'user@a.io', 'example.org.', 'A-34', 'SKU123', '23X', 'A_23', 'A1-b2', '£ 004',
    '1 234', '01.50', '23usd', 'EUR 12', '￥３', '12,300.00', 'the count is 13!', '12 / 12', '90%']) {
    for (const translated of ['文字', 'Count 001', '12', '13', '3 CNY', 'https://localhost:80']) {
      assert.equal(pipeline.entityDifference(text,translated),reference.entityDifference(text,translated),text);
    }
    assert.equal(pipeline.isolate(text).text,reference.isolate(text).text,text);
  }
});

test('a translation must preserve each source address once, while a reply may omit it', () => {
  for (const {isolate} of [pipeline,require('../tools/translation-entities.cjs')]) {
    const safe=isolate('联系 a@example.org 或 b@example.org',['c@example.org']);
    for (const value of ['No links','Only __BT_URL_0__','__BT_URL_0__ __bt_url_0__',
                         '__BT_URL_0__ __BT_URL_1__ __BT_URL_0__']) {
      assert.throws(()=>safe.restore(value),/占位符/);
    }
    assert.equal(safe.restore('__bt_url_1__ and __BT_URL_0__'),'b@example.org and a@example.org');
    assert.equal(safe.restore('Thanks!',false),'Thanks!');
    assert.throws(()=>safe.restore('__BT_URL_2__',false),/占位符/);
  }
});

test('entity warning includes both sides for changed numbers, currencies, emails, URLs and multiplicity', () => {
  const diff = pipeline.entityDifference;
  assert.equal(diff('订单 A01，USD 1,234.50', 'Order A01, $1234.50'), '');
  for (const [from, to] of [
    ['001', '01'],
    ['$23', '€23'],
    ['a@example.org', 'b@example.org'],
    ['https://ex.org/?a=1', 'https://ex.org/?a=2'],
    ['AB-04 AB-04', 'AB-04'],
  ]) {
    const warning = diff(from, to);
    assert.match(warning, /请核对数字、金额或地址\n原文有：.+\n译文有：.+/);
    assert.ok(warning.includes(from.split(' ')[0]));
  }
});

test('foreground FIFO is reserved for user work and hovering promotes a waiting history row just once', () => {
  const queue = pipeline.waitingTranslations();
  const cancelled = { priority: 0 };
  queue.add(cancelled);
  assert.ok(queue.remove(cancelled));
  assert.equal(queue.next(true), undefined);
  const add = (...input) => {
    const task = { priority: pipeline.translationPriority(...input) };
    queue.add(task);
    return task;
  };
  const history = add('bubble'),
    hovered = add('bubble');
  assert.equal(queue.next(false), undefined);
  const refresh = add('bubble', true),
    draft = add('draft');
  assert.equal(draft.priority, 0);
  assert.equal(queue.promote(hovered), true);
  assert.equal(queue.promote(hovered), false);
  const interactive = add('bubble', false, true);
  for (const task of [draft, refresh, hovered, interactive]) assert.equal(queue.next(false), task);
  assert.equal(queue.next(false), undefined);
  assert.equal(queue.next(true), history);
  assert.equal(queue.promote(history), false);
});

test('each contact keeps its tint, new contacts inherit defaults and rendering distinguishes unchanged text', () => {
  const script = fs.readFileSync(
    __dirname + '/../payload/resources/app/patch/inject/bundle-isolated.js',
    'utf8',
  );
  const start = script.indexOf('function normalizeChatPreferences(');
  const end = script.indexOf('function tonePrompt(', start);
  assert.ok(start >= 0 && end > start);
  const prefs = vm.runInNewContext(script.slice(start, end) + '\n({chatPreferences,rememberChat})', {
    btProvider: () => false,
    BT_WB_LANGUAGES: [],
    BT_TONES: [],
  });
  let settings = { chats: {}, defaults: { translationTint: 'amber' } };
  for (const [id, color] of [
    ['a', 'sea'],
    ['b', 'mint'],
  ])
    settings = prefs.rememberChat(settings, 'profile', id, { translationTint: color }, 10);
  const color = (id) =>
    pipeline.translationTint(prefs.chatPreferences(settings, 'profile', id).translationTint)[0];
  assert.deepEqual(['a', 'b', 'c'].map(color), ['#e0f2fe', '#dcfce7', '#fef3c7']);
  assert.equal(pipeline.renderedTranslation('Hello', '你好'), '你好');
  assert.equal(pipeline.renderedTranslation('Hello', 'Hello'), '（译文与原文相同）');
});
