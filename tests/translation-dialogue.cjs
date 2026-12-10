// 草稿和气泡对接（tools/translation-dialogue.cjs）：
// 1. 翻译上下文默认 4 条；旧设置里存着的 0 条升级时改成 4 条，只改一次（之后用户改回 0 就是 0）
// 2. 「修正并记住」：上下文变了也认（同一聊天、同一句原文）；完全一样的那条优先
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(process.argv[2] || path.join(__dirname, '../payload/resources/app/patch/contentscript/wbx-translate.js'), 'utf8');
const langs = source.slice(source.indexOf('const BT_WB_LANGUAGES'), source.indexOf('];', source.indexOf('const BT_WB_LANGUAGES')) + 2);
const block = source.slice(source.indexOf('const BT_TONES'), source.indexOf('\n', source.indexOf('function correctionFor(')));
const ctx = { TextEncoder }; vm.runInNewContext(langs.replace('const BT_WB_LANGUAGES', 'var BT_WB_LANGUAGES') + '\n' + block + '\nthis.api={normalizeWorkbench,normalizeChatPreferences,correctionFor};', ctx);
const { normalizeWorkbench, normalizeChatPreferences, correctionFor } = ctx.api;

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
test('context for the draft carries the bubble translation of their messages', () => {
  const fn = source.slice(source.indexOf('    function getRecentContext('), source.indexOf('    function request('));
  const them = { id: 'them', isConnected: true }, me = { id: 'me', isConnected: true }, input = { id: 'input', matches: () => true, isContentEditable: true };
  const texts = new Map([[them, 'Me ha vuelto a dejar plantado'], [me, 'No pasa nada']]);
  const records = new Map([[them, { ready: true, src: 'Me ha vuelto a dejar plantado', output: '他又放我鸽子了' }]]);
  const sandbox = { records, cfg: { context: 4 }, messageList: () => [them, me], original: el => texts.get(el) || '', isIncoming: el => el === them, contextExcerpt: (t, n) => String(t).slice(0, n) };
  vm.runInNewContext(fn + '\nthis.getRecentContext=getRecentContext;', sandbox);
  const out = sandbox.getRecentContext(input, 4);
  assert.deepEqual([...out], ['Them: Me ha vuelto a dejar plantado（中文：他又放我鸽子了）', 'Me: No pasa nada']);
});
