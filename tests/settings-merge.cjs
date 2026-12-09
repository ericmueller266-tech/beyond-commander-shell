// 几个聊天页共用翻译设置：别的页面改过同一项时，本页保存要自动合并，不能再报「其他页面已修改相同设置」。
// 用法：node tests/settings-merge.cjs [bt-store.js]（默认读 payload 里的，需先跑过 prepare-workspace-ui）
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const file = process.argv[2] || path.join(__dirname, '../payload/resources/app/patch/background/bt-store.js');
const src = fs.readFileSync(file, 'utf8');
const pick = name => { const i = src.indexOf('function ' + name + '('); let d = 0, j = src.indexOf('{', i); for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && --d === 0) break; } return src.slice(i, j + 1); };
const ctx = {};
vm.runInNewContext(src.split('\n').slice(6, 9).join('\n') + "\nconst safe=k=>!['__proto__','constructor','prototype'].includes(k);\n" + pick('mergeById') + '\n' + pick('patchSettings') + '\nthis.patch=patchSettings;', ctx);
const { patch } = ctx;
const J = v => JSON.parse(JSON.stringify(v));

// 1. 两个页面各加了一条修订：两条都留下
const base = { workbench: { memory: [{ id: 'a', text: '1' }] }, bubble: 'google' };
const live = { workbench: { memory: [{ id: 'b', text: '别的页面' }, { id: 'a', text: '1' }] }, bubble: 'google' };
const next = { workbench: { memory: [{ id: 'c', text: '本页' }, { id: 'a', text: '1' }] }, bubble: 'google' };
assert.deepEqual(J(patch(live, base, next).workbench.memory.map(r => r.id)).sort(), ['a', 'b', 'c']);

// 2. 本页删了一条，别的页面加了一条：删的删掉，加的保留
const r2 = patch({ m: [{ id: 'a' }, { id: 'x' }] }, { m: [{ id: 'a' }] }, { m: [] });
assert.deepEqual(J(r2.m), [{ id: 'x' }]);

// 3. 同一个设置两边都改了：以本页刚改的为准，不报错
assert.equal(patch({ bubble: 'edge' }, { bubble: 'google' }, { bubble: 'hymt' }).bubble, 'hymt');

// 4. 本页没动的设置，保留别的页面的改动
assert.equal(patch({ bubble: 'edge', draft: 'x' }, { bubble: 'google', draft: 'x' }, { bubble: 'google', draft: 'y' }).bubble, 'edge');
console.log('settings-merge: 4 checks passed');
