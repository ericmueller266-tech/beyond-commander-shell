const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Use the packaged scheduler and request layer together. Only the transport,
// provider settings and telemetry are substitutes.
function scheduler(root, startRequest) {
  const source = fs.readFileSync(path.join(root, 'contentscript/wbx-translate.js'), 'utf8');
  function between(from, to) {
    const i = source.indexOf(from), j = source.indexOf(to, i);
    assert.ok(i >= 0 && j > i, from);
    return source.slice(i, j);
  }
  const code = [
    between('function addresses(text, visit)', 'const sched = '),
    source.match(/const sched = \{ limit: .*?waitingTranslations\(\) \};/)[0],
    between('function request(text, to, laneName', 'const btFailKey ='),
    between('function finish(task, error, out)', 'function googleOptions(t)'),
    '({request, finish, sched, clear(epoch=cacheEpoch+1){cacheGeneration++;cacheEpoch=epoch;cache.clear()}, tasks})',
  ].join('\n');
  const stub = () => '';
  return vm.runInNewContext(code, {
    performance, clearTimeout, startRequest,
    cfg: {bubble: 'google', draft: 'google'}, configRev: 1, cacheEpoch: 0, cacheGeneration: 0,
    tasks: new Map(), cache: new Map(), metrics: new Map(), metric: stub,
    webChatKey: stub, webVariant: stub, webInstruction: stub, correctionFor: stub,
    isAIProvider: stub, recordDelivery: stub, getProfile: stub,
  });
}

if (process.argv[2] === '--benchmark') {
  (async () => {
    for (const dir of process.argv.slice(3)) {
      const queued = new Map(), times = {bubble: [], draft: []};
      const api = scheduler(dir, task => {
        times[task.which].push(performance.now() - queued.get(task.original));
        setTimeout(() => api.finish(task, null, 'done'), 5);
      });
      await Promise.all(Array.from({length: 220}, (_, i) => {
        const text = 'message ' + i;
        queued.set(text, performance.now());
        return api.request(text, 'en', i % 11 === 10 ? 'draft' : 'bubble').promise;
      }));
      assert.equal(api.tasks.size, 0);
      for (const [lane, values] of Object.entries(times)) {
        values.sort((a, b) => a - b);
        console.log(JSON.stringify({dir, lane, n: values.length,
          p50: values[Math.ceil(values.length * 0.5) - 1], p95: values[Math.ceil(values.length * 0.95) - 1]}));
      }
    }
  })().catch(e => { console.error(e); process.exitCode = 1; });
} else {
  for (const reset of [false,true]) test('clearing translations separates active requests, waiters and completed cache hits'+(reset?' after epoch reset':''), async () => {
    const running = [];
    const api = scheduler(path.join(__dirname, '../payload/resources/app/patch'), task => running.push(task));
    const submit = () => api.request('Example', 'fr', 'draft');
    const old = submit(), same = submit();
    assert.equal(running.length, 1);
    api.clear();
    if(reset)api.clear(0);
    const fresh = submit();
    assert.equal(running.length, 2);
    const queued = api.request('Other', 'fr', 'draft');
    assert.equal(queued.started, false);
    api.finish(running[1], null, 'fresh');
    assert.equal(queued.started, true);
    api.finish(running[0], null, 'old');
    api.finish(running[2], null, 'other');
    assert.deepEqual(await Promise.all([old.promise, same.promise, fresh.promise, queued.promise, submit().promise]),
      ['old', 'old', 'fresh', 'other', 'fresh']);
    assert.equal(running.length, 3);
    assert.equal(api.tasks.size, 0);
    assert.equal(api.sched.active, 0);
  });
}
