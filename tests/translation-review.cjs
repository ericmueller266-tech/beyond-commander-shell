// 译文核对：不再按规则猜译错（数字、单位、否定、已完成…客户反馈误弹多、还拦着不让发），只拦空译文
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const file = path.resolve(process.env.PAYLOAD_DIR || 'payload', 'resources/app/patch/contentscript/wbx-translate.js');
test('translation review only flags an empty translation', { skip: !fs.existsSync(file) && 'payload not checked out' }, () => {
  const src = fs.readFileSync(file, 'utf8'), i = src.indexOf('function translationChecks');
  let d = 0, j = src.indexOf('{', i); for (;; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; }
  const checks = eval('(' + src.slice(i, j + 1) + ')');
  for (const [a, b] of [['我已经迫不及待的想要和你一起度过美好的二人世界', "I can't wait to spend a wonderful time alone with you."],
    ['价格是 100 美元', 'The price is one hundred dollars.'], ['我已经发货了', 'I will ship it.'], ['我不能去', 'I can go.']])
    assert.deepStrictEqual(checks(a, b, 'en'), [], a);
  assert.ok(checks('你好', '  ', 'en').length === 1);
});
