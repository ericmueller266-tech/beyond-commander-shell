const test = require('node:test'), assert = require('node:assert/strict');
const retry = require('./fixtures/frontend.cjs').retryDeepL;
test('DeepL retries a transient response once, respects server delay and cancellation', async () => {
    const make = () => ({options:{provider:'deepl'}});
    const a=make(), b=make(), restarted=[];
    const run = (t,status,headers) => retry(t,{status,headers},task=>restarted.push(task));
    for (const code of [200,400,401,403,429,456,0]) assert.equal(run(a,code),false);
    assert.equal(run(a,503,'Retry-After: 30'),false);
    assert.equal(run({...a,customPrompt:'reply'},503),false);
    assert.equal(run({options:{provider:'openai'}},502),false);
    assert.equal(run(a,503,{'retry-after':'0'}),true);
    assert.equal(run(a,504),false);
    assert.equal(run(b,502,'Retry-After: 0'),true);
    b.done=true;
    await new Promise(resolve=>setTimeout(resolve,500));
    assert.deepEqual(restarted,[a]);
    assert.equal(run(a,503),false);
});
