// 聊天记录分卷导出：按天 / 周 / 月、按字数；一条消息不拆开、不丢；zip 能正常打开（复制进 Signal 网页桥的 test 文件夹里跑）
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
globalThis.localStorage ??= { getItem() { return null; }, setItem() {}, removeItem() {} };
const m = await import('../public/chat-export.js');
const id = 'c1', base = Date.UTC(2026, 0, 1, 12);
const msgs = Array.from({ length: 90 }, (_, i) => ({ id: 'm' + i, conversationId: id, direction: i % 2 ? 'outgoing' : 'incoming', timestamp: base + i * 86400e3 / 3, text: 'hello ' + 'x'.repeat(200) + ' ' + i }));
const count = parts => parts.reduce((n, p) => n + (p.text.match(/^(我|Bob) · /gm) || []).length, 0);
test('split by day, week, month keeps every message once', () => {
  for (const mode of ['day', 'week', 'month']) {
    const parts = m.splitChat(msgs, id, 'Bob', { complete: true, mode });
    assert.equal(count(parts), 90, mode);
    assert.match(parts[0].text, new RegExp('第 1 / ' + parts.length + ' 卷'));
  }
  assert.ok(m.splitChat(msgs, id, 'Bob', { complete: true, mode: 'day' }).length >= 29);
});
test('one day formatter per export and one occurrence per message', () => {
  const Native = Intl.DateTimeFormat;
  let created = 0;
  Intl.DateTimeFormat = new Proxy(Native, { construct(target, args) {
    if (args[0] === 'en-CA' && args[1]?.day === '2-digit') created++;
    return Reflect.construct(target, args);
  } });
  try {
    for (const mode of ['day', 'week', 'month', 'chars:5000']) {
      created = 0;
      const parts = m.splitChat(msgs, id, 'Bob', { complete: true, mode });
      const indices = parts.flatMap(p => [...p.text.matchAll(/hello x+ (\d+)/g)].map(m => Number(m[1])));
      assert.deepEqual(indices, msgs.map((_, i) => i));
      assert.equal(created, 1, 'split exporter must reuse the day formatter for ' + mode);
    }
  } finally {
    Intl.DateTimeFormat = Native;
  }
});
test('split by size never cuts a message', () => {
  const parts = m.splitChat(msgs, id, 'Bob', { complete: true, mode: 'chars:5000' });
  assert.ok(parts.length > 3); assert.equal(count(parts), 90);
});
test('zip lists every volume with valid CRCs', async () => {
  const parts = m.splitChat(msgs, id, 'Bob', { complete: true, mode: 'chars:5000' });
  const zip = Buffer.from(await m.zipFiles(parts).arrayBuffer());
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.equal(zip.readUInt16LE(end + 10), parts.length);
  let at = 0;
  for (const p of parts) {
    assert.equal(zip.readUInt32LE(at), 0x04034b50);
    const size = zip.readUInt32LE(at + 18), nameLen = zip.readUInt16LE(at + 26), data = zip.subarray(at + 30 + nameLen, at + 30 + nameLen + size);
    assert.equal(zip.readUInt32LE(at + 14), zlib.crc32(data));
    assert.equal(data.toString('utf8').replace(/^﻿/, ''), p.text);
    at += 30 + nameLen + size;
  }
});
