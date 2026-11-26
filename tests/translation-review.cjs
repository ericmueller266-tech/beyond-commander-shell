// 译文核对的自动提示：真正可能译错的要提示，正常说法不能误弹（客户截图：“我已经迫不及待…”→“I can't wait…”误弹两条）
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const file = path.resolve(process.env.PAYLOAD_DIR || 'payload', 'resources/app/patch/contentscript/wbx-translate.js');
test('translation review warnings', { skip: !fs.existsSync(file) && 'payload not checked out' }, () => {
  const src = fs.readFileSync(file, 'utf8'), i = src.indexOf('function translationChecks');
  let d = 0, j = src.indexOf('{', i); for (;; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; }
  const checks = eval('(' + src.slice(i, j + 1) + ')');
  const quiet = [['这会让我在脑海也想着相同的事。我已经迫不及待的想要和你一起度过美好的二人世界，好好享受属于我们的时光', "This will make me think about the same thing in my mind. I can't wait to spend a wonderful time alone with you and truly enjoy the time that belongs to us."],
    ['不客气', 'You are welcome.'], ['我忍不住想你', "I can't help thinking of you"], ['没问题', 'No problem'], ['我已经发货了', 'I have shipped it.'], ['我等不及见你了', "I can't wait to see you"]];
  const warn = [['我已经发货了', 'I will ship it.'], ['已付款', 'Payment will be made.'], ['我不能去', 'I can go.'], ['我可以去', 'I cannot go.'], ['我还没收到', 'I have received it.']];
  for (const [a, b] of quiet) assert.deepStrictEqual(checks(a, b, 'en'), [], a);
  for (const [a, b] of warn) assert.ok(checks(a, b, 'en').length > 0, a);
});
