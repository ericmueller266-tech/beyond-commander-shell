const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['send-gate', 'ime', 'chinese-policy']
  .map((name) => fs.readFileSync(__dirname + '/../frontend/core/' + name + '.js', 'utf8'))
  .join('\n');
const { createSendGate, leaksChinese, editingGesture } = vm.runInNewContext(
  source + '\n({createSendGate, leaksChinese, editingGesture})',
);

// No browser objects or timers. Identity tokens are sufficient for lock ownership,
// and the transport can settle on either side of a revision or route change.
function fixture(overrides = {}) {
  const el = {},
    button = {},
    event = {};
  const draft = { el, mark: '["test","chat"]', text: 'Hello' };
  const f = {
    el,
    button,
    draft,
    event,
    now: 1000,
    reads: [],
    sends: [],
    errors: [],
    cleared: 0,
    current: draft,
  };
  const gate = createSendGate({
    now: () => f.now,
    clearTimer() {},
    onCancel(reason) {
      f.current = null;
      f.errors.push(reason);
    },
    exact: (target, text) => target === el && text === draft.text,
    usable: (state) => state === draft && !gate.ime,
    beginRead() {
      return {
        tag: 'request-1',
        current: () => true,
        clear() {
          f.cleared++;
        },
        recheck: () => !f.changed,
      };
    },
    verifyDraft(request, timeout) {
      f.reads.push([request, timeout]);
      return 'ok';
    },
    recheckRequired: () => true,
    current: () => f.current,
    blocked: leaksChinese,
    buttonFor: () => f.button,
    enterOnly: () => f.button === null,
    triggerSend(target, control, arm) {
      arm(event);
      f.sends.push([target, control]);
      f.onDispatch?.();
    },
    manualSnapshot: () => draft,
    manualAllowed: () => true,
    confirmDraft: () => true,
    routeChanged() {
      f.errors.push('route');
    },
    needsReview: () => false,
    disabled: () => false,
    unobstructed: () => true,
    language: () => 'en',
    afterSend() {
      f.current = null;
    },
    notify(reason) {
      f.errors.push(reason);
    },
    ...overrides,
  });
  f.gate = gate;
  return f;
}

test('idle → verifying → dispatching → idle, with one acknowledgement per click and submit', async () => {
  const f = fixture(),
    { gate, el, button, event } = f;
  const observed = [];
  f.onDispatch = () => {
    observed.push(
      gate.phase,
      gate.acceptButton(event, button, el, el, false),
      gate.acceptButton(event, button, el, el, false),
      gate.acknowledge('click', button),
      gate.acknowledge('click', button),
      gate.acceptButton({}, button, el, el, true, () => true),
      gate.acknowledge('submit', button),
      gate.acknowledge('submit', button),
    );
  };
  assert.equal(gate.phase, 'idle');
  const done = gate.release(el, button);
  assert.equal(gate.phase, 'verifying');
  await done;
  assert.deepEqual(observed, ['dispatching', true, false, true, false, true, true, false]);
  assert.equal(gate.phase, 'idle');
  assert.equal(gate.acknowledge('click', button), false);
  assert.equal(f.reads[0][0].stage, 'send');
  assert.equal(f.reads[0][1], 2200);
  assert.equal(f.cleared, 1);
  assert.deepEqual(f.sends, [[el, button]]);
});

test('unverified Chinese and punctuation stay blocked even with a positive host response', async () => {
  for (const text of ['Hello张', 'Hello，world', '你好']) {
    const f = fixture();
    f.draft.text = text;
    await f.gate.release(f.el, f.button);
    assert.equal(f.sends.length, 0);
    assert.equal(f.gate.phase, 'idle');
    assert.equal(f.errors.length, 1);
  }
});

test('IME signals, exact 100 ms commit boundary, long press and stale key-up', () => {
  const { gate, el, ...f } = fixture();
  for (const signal of [{ isComposing: true }, { keyCode: 229 }])
    assert.ok(editingGesture({ type: 'keydown', key: 'Enter', ...signal }));
  assert.ok(!editingGesture({ type: 'keydown', key: 'Enter', keyCode: 13 }));
  gate.markEnter();
  gate.hold({ el });
  assert.equal(gate.phase, 'holding');
  gate.startComposition(el);
  assert.equal(gate.phase, 'idle');
  assert.equal(gate.ime, el);
  assert.equal(gate.keyUp(el, true), undefined);
  gate.endComposition(el);
  assert.equal(gate.ime, null);
  assert.equal(gate.justCommitted({}), false);
  assert.ok(gate.justCommitted(el));
  const timeline = fixture();
  timeline.gate.endComposition(timeline.el);
  timeline.now += 99;
  assert.ok(timeline.gate.justCommitted(timeline.el));
  timeline.now++;
  assert.equal(timeline.gate.justCommitted(timeline.el), false);
  timeline.gate.markEnter();
  timeline.gate.hold({ el: timeline.el });
  timeline.now += 249;
  assert.ok(timeline.gate.rapidEnter());
  timeline.now++;
  assert.equal(timeline.gate.rapidEnter(), false);
  timeline.now += 200;
  assert.equal(timeline.gate.keyUp(timeline.el, true), undefined);
  assert.match(timeline.errors[0], /长按/);
  assert.equal(f.errors.length, 1);
});

test('enter-only requires an enabled route and exact same-capture event, never a replay', async () => {
  const f = fixture(),
    { gate, el, event } = f;
  f.button = null;
  const observed = [];
  f.onDispatch = () => {
    observed.push(
      gate.acceptEnter({}, el, el, false),
      gate.acceptEnter(event, el, el, false),
      gate.acknowledge('enter', el, () => false),
      gate.acknowledge('enter', el, (e) => e === event),
      gate.acknowledge('enter', el, () => true),
    );
  };
  await gate.release(el, null);
  assert.deepEqual(f.sends, [[el, null]]);
  assert.deepEqual(observed, [false, true, false, true, false]);
  assert.equal(
    gate.acknowledge('enter', el, () => true),
    false,
  );
  for (const changed of [false, true]) {
    const other = fixture();
    if (changed) {
      other.changed = true;
      other.button = null;
    }
    await other.gate.release(other.el, null);
    assert.equal(other.sends.length, 0);
  }
});

test('a lost host connection releases the lock and removes the read tag before retry', async () => {
  let attempts = 0;
  const f = fixture({
    verifyDraft: async () => {
      if (!attempts++) throw Error('disconnected');
      return 'ok';
    },
  });
  await f.gate.release(f.el, f.button);
  assert.match(f.errors[0], /连接/);
  assert.equal(f.gate.phase, 'idle');
  assert.equal(f.cleared, 1);
  assert.equal(f.sends.length, 0);
  f.current = f.draft;
  await f.gate.release(f.el, f.button);
  assert.equal(f.sends.length, 1);
  assert.equal(f.cleared, 2);
});

test('revocation while verifying keeps the lock and invalidates late success even for identical text', async () => {
  let resume;
  const f = fixture({
    verifyDraft: () =>
      new Promise((resolve) => {
        resume = resolve;
      }),
  });
  const result = f.gate.release(f.el, f.button);
  f.gate.cancel();
  f.current = f.draft;
  assert.equal(f.gate.phase, 'verifying');
  resume('ok');
  await result;
  assert.equal(f.gate.phase, 'idle');
  assert.equal(f.sends.length, 0);
});

test('a failed local read still needs the host and cannot be overridden by approval', async () => {
  const f = fixture({ exact: () => false });
  assert.equal(await f.gate.verify(f.el, 'other', 'en'), false);
  assert.equal(f.reads[0][0].stage, 'write');
  assert.equal(f.cleared, 1);
});

test('manual approval is specific to one confirmed draft and requires an unchanged policy', async () => {
  for (const [confirmed, unchanged] of [
    [false, true],
    [true, false],
    [true, true],
  ]) {
    const f = fixture({ confirmDraft: () => confirmed, manualAllowed: () => unchanged });
    f.draft.text = '中文原文';
    await f.gate.release(f.el, f.button, true);
    assert.equal(f.reads.length, Number(confirmed));
    if (confirmed) assert.equal(f.reads[0][0].stage, 'confirmed');
    assert.equal(f.sends.length, Number(confirmed && unchanged));
    assert.equal(f.gate.phase, 'idle');
  }
});

test('route loss, disabled controls, changed text and a negative host decision all fail closed', async () => {
  for (const opts of [
    { disabled: () => true },
    { unobstructed: () => false },
    { verifyDraft: () => 'rejected' },
    {
      exact: (() => {
        let calls = 0;
        return () => ++calls === 1;
      })(),
    },
  ]) {
    const f = fixture(opts);
    await f.gate.release(f.el, f.button);
    assert.equal(f.sends.length, 0);
    assert.equal(f.gate.phase, 'idle');
  }
  const f = fixture();
  const result = f.gate.release(f.el, f.button);
  f.button = null;
  await result;
  assert.equal(f.sends.length, 0);
});
