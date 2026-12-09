const fs = require('node:fs');
const path = require('node:path');

// 翻译设置不再弹「设置未保存：其他页面已修改相同设置，请刷新后重试」。
// 同一个浏览器里开着几个聊天页时，它们共用一份翻译设置；别的页面改过同一项（比如加了一条修订、换了通道），
// 本页再保存就会被拒。现在改成自动合并：
// - 带编号的列表（修订记录等）按编号合并，两边新加的都保留，本页删掉的才删掉；
// - 其他单个设置项，以本页刚改的为准（最后一次修改生效），不再拒绝保存。
const MERGE = `function mergeById(live, base, next) {
  const list = v => v === undefined ? [] : v;
  const ok = v => v === undefined || (Array.isArray(v) && v.every(r => object(r) && r.id != null));
  if (!ok(live) || !ok(base) || !ok(next)) return { done: false };
  const before = new Map(list(base).map(r => [r.id, r])), after = new Map(list(next).map(r => [r.id, r]));
  const out = new Map(list(live).map(r => [r.id, r]));
  for (const id of before.keys()) if (!after.has(id)) out.delete(id);
  for (const [id, r] of after) if (!equal(r, before.get(id)) || !out.has(id) && !before.has(id)) out.set(id, r);
  const order = [...list(next).map(r => r.id).filter(id => out.has(id)), ...[...out.keys()].filter(id => !after.has(id))];
  return { done: true, value: order.map(id => copy(out.get(id))) };
}
function patchSettings(current, base, next) {`;

module.exports = function settingsMerge(patch) {
  const file = path.join(patch, 'background', 'bt-store.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes('function mergeById(')) return;
  const pairs = [
    ['function patchSettings(current, base, next) {', MERGE],
    ["    if (!equal(out[k],base?.[k]) && !equal(out[k],next?.[k])) throw Error('其他页面已修改相同设置，请刷新后重试');\n",
     "    if (!equal(out[k],base?.[k]) && !equal(out[k],next?.[k])) {const m=mergeById(out[k],base?.[k],next?.[k]);if(m.done){out[k]=m.value;continue;}}\n"],
  ];
  for (const [from, to] of pairs) {
    if (s.split(from).length !== 2) throw Error('bt-store.js changed shape; update tools/settings-merge.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
};
