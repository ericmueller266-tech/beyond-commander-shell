'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {compactScript} = require('../tools/compact-script.cjs');

test('compaction preserves ASI, literal contents, template escapes and both RegExp modes', () => {
  const source = [
    '/* 普通注释 */',
    'function end(){return /* first\n second */ 9;}',
    'let i=1; i\n++i;',
    'const text = "英  文    // hello 🥹";',
    'const 𠮷 = {我们:text}; if(𠮷.我们!==text) throw Error();',
    'const block = `中文  \n  ${text} ${`😄${i}`}`;',
    'const guard = /[中文]|🥹|\\p{Script=Han}/gu;',
    'const parts = block.match(guard);',
    'JSON.stringify([end(),i,block,parts,/^😁+$/.test("😁😁"),/^😁+$/u.test("😁😁"),',
    '  /[a-z]/.test("中文"), 8 / 2 / 2, "C:\\\\目录", 1n.toString()]);',
    '//# sourceURL=beyond-patch/fixture.js'
  ].join('\n');
  const packed=compactScript(source);
  assert.doesNotMatch(packed,/[^\x00-\x7f]/);
  assert.ok(packed.endsWith('//# sourceURL=beyond-patch/fixture.js'));
  const result=vm.runInNewContext(packed);
  assert.equal(result,vm.runInNewContext(source));
  assert.deepEqual(JSON.parse(result),[null,2,'中文  \n  英  文    // hello 🥹 😄2',['中','文','英','文','🥹'],false,true,false,2,'C:\\目录','1']);
});

test('tagged template raw spelling, license comments and the host boundary survive', () => {
  const source='/*! license */\n/* end of early send lock */\nString.raw`表情\\n${"中"}😄`';
  const packed=compactScript(source);
  assert.ok(packed.startsWith('/*! license */\n/* end of early send lock */\n'));
  assert.equal(vm.runInNewContext(packed),'表情\\n中😄');
  assert.equal(compactScript(packed),packed);
  const identity='"\\中\\\u2028文"';
  assert.equal(compactScript(identity),identity,'preserve directive spelling');
  assert.equal(vm.runInNewContext(compactScript(identity)),'中文');
  assert.equal(vm.runInNewContext(compactScript('('+identity+')')),'中文');
  assert.throws(()=>compactScript('const = 1;'),SyntaxError);
});
