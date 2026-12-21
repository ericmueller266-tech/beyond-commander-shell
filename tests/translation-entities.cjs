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

const {entityDifference:diff}=require('../tools/translation-entities.cjs');
test('localized amounts, order numbers and exact entity multiplicity',()=>{
    assert.equal(diff('支付 USD 1,234.50 和 £2,500','Pay 1.234,50 USD and £2 500'),'');
    assert.equal(diff('RMB 10.00','¥10'),'');
    for(const [before,after] of [['$150','$1500'],['€10','£10'],['单号 AB1200','ID AB120'],
        ['单号 0012','ID 12'],['单号 123','ID'],['A 12 12','A 12'],['a@b.org','a@b.com'],
        ['ex.org/ab?x=1','ex.org/ab?x=2'],['报价','Price 45'],['1.20','1.02']])assert.ok(diff(before,after),before);
});
