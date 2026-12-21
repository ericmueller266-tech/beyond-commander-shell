const test=require('node:test');
const assert=require('node:assert/strict');
const {isolate}=require('../tools/translation-entities.cjs');
test('all addresses are isolated, including context, query strings and repeated links',()=>{
    const text='请看 https://example.org/a(b)?a=1&k=%2B，Email a+b@demo.com 或 www.x.org/path 和 site.org/id#p。';
    const safe=isolate(text,['email private@ex.com'],'see https://private.org');
    assert.equal(safe.skip,false);
    assert.equal(safe.text,'请看 __BT_URL_0__，Email __BT_URL_1__ 或 __BT_URL_2__ 和 __BT_URL_3__。');
    assert.equal(safe.restore(safe.text),text);
    assert.throws(()=>safe.restore(safe.context[0]));
    assert.doesNotMatch(safe.instruction,/private/);
    const literal=isolate('__BT_URL_0__ a@b.com a@b.com');
    assert.equal(literal.restore(literal.text),'__BT_URL_0__ a@b.com a@b.com');
});
test('no remote request for addresses, numbers and emoji alone',()=>{
    for(const text of ['123 👨‍👩‍👧‍👦','a@b.org https://example.org?x=1 😸','www.test.org/12 3.45'])assert.ok(isolate(text).skip);
    for(const text of ['单号123','Hi 123','中文https://example.com'])assert.ok(!isolate(text).skip);
});
