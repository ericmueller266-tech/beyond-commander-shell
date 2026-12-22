const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = (name) => fs.readFileSync(__dirname + '/../frontend/core/translation-' + name + '.js', 'utf8');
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
  const add = (...input) => {
    const task = { priority: pipeline.translationPriority(...input) };
    queue.add(task);
    return task;
  };
  const history = add('bubble'),
    hovered = add('bubble');
  assert.equal(queue.next(false), undefined);
  const draft = add('draft'),
    refresh = add('bubble', true);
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
