const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// 指挥舱自己注入的“补丁兜底锁”（Core.R_Theme.cs GuardLockJs）是拿补丁里的 wbx-input-lock.js 做字符串替换得来的。
// 补丁改了这几行，替换就会悄悄失效（锁还在，但提示条会和扩展自带的叠在一起 / 提示文字不对）。这里先拦住。
const lock = fs.readFileSync(path.join(__dirname, '../payload/resources/app/patch/contentscript/wbx-input-lock.js'), 'utf8');
const cs = fs.readFileSync(path.join(__dirname, '../src/Core/Core.R_Theme.cs'), 'utf8');

test('guard lock anchors still exist in the payload input lock', () => {
  for (const anchor of [
    "'发送保护尚未就绪，聊天操作已锁住。请等待加载或刷新此页。'",
    "if (!document.body || document.getElementById('bt-input-lock-status')) return;",
    "document.getElementById('bt-input-lock-status')?.remove();",
    "note.id = 'bt-input-lock-status';",
  ]) {
    assert.ok(lock.includes(anchor), 'payload input lock changed: ' + anchor);
    const csLiteral = anchor.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    assert.ok(cs.includes('"' + csLiteral + '"'), 'C# guard lock no longer replaces: ' + anchor);
  }
});

test('input lock blocks chat events until guard and translator answer', () => {
  assert.match(lock, /ready\('bt-strict-send-guard-ready'\) && ready\('bt-strict-translator-ready'\)/);
  assert.match(lock, /for \(const event of \[[^\]]*'keydown'[^\]]*'click'[^\]]*'submit'/);
});
