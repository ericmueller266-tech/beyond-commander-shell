// 译文核对：不再按规则猜译错（数字、单位、否定、已完成…客户反馈误弹多、还拦着不让发），只拦空译文
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const file = path.resolve(process.env.PAYLOAD_DIR || 'payload', 'resources/app/patch/contentscript/wbx-translate.js');
function readChecks(src) {
  const start = src.indexOf('function translationChecks(');
  assert.ok(start >= 0, 'missing translationChecks');
  const body = src.indexOf('{', start);
  assert.ok(body >= 0, 'missing translationChecks body');
  let depth = 0;
  for (let i = body; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return eval('(' + src.slice(start, i + 1) + ')');
  }
  assert.fail('incomplete translationChecks body');
}
test('missing or truncated translation checks fail immediately', () => {
  assert.throws(() => readChecks('function other() {}'), /missing translationChecks/);
  assert.throws(() => readChecks('function translationChecks() { return [];'), /incomplete translationChecks/);
});
test('translation review only flags an empty translation', { skip: !fs.existsSync(file) && 'payload not checked out' }, () => {
  const checks = readChecks(fs.readFileSync(file, 'utf8'));
  for (const [a, b] of [['我已经迫不及待的想要和你一起度过美好的二人世界', "I can't wait to spend a wonderful time alone with you."],
    ['价格是 100 美元', 'The price is one hundred dollars.'], ['我已经发货了', 'I will ship it.'], ['我不能去', 'I can go.']])
    assert.deepStrictEqual(checks(a, b, 'en'), [], a);
  assert.ok(checks('你好', '  ', 'en').length === 1);
  // This local review observes non-empty output only. Language and entity checks belong to other stages.
  for (const [a, b] of [['单价是 100 美元', 'It costs 10 dollars.'], ['我明天不会去', 'I will go tomorrow.'],
    ['明天见', 'À demain.']]) assert.deepStrictEqual(checks(a,b,'en'),[],a);
});
