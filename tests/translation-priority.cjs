const test=require('node:test');
const assert=require('node:assert/strict');
const {waitingTranslations}=require('../tools/translation-priority.cjs');
test('draft, hover and manual translation run ahead of FIFO history without duplicate delivery',()=>{
    const q=waitingTranslations();
    const items=Array.from({length:100},(_,id)=>({id,priority:2}));
    items.forEach(q.add);
    q.add({id:'draft',priority:1});
    assert.ok(q.promote(items[50]));
    assert.ok(!q.promote(items[50]));
    q.add({id:'reverse',priority:1});
    assert.deepEqual([q.next(false).id,q.next(false).id,q.next(false).id],['draft',50,'reverse']);
    assert.equal(q.next(false),undefined);
    assert.ok(q.remove(items[0]));
    assert.equal(q.next(true).id,1);
});
