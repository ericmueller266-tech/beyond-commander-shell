const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = ['send-gate', 'ime', 'plain-draft', 'chinese-policy']
  .map((name) => fs.readFileSync(__dirname + '/../frontend/core/' + name + '.js', 'utf8'))
  .join('\n');
const { createSendGate, leaksChinese, editingGesture, plainDraft } = vm.runInNewContext(
  source + '\n({createSendGate, leaksChinese, editingGesture, plainDraft})',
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
  const repeat = gate.release(el, button);
  assert.equal(gate.phase, 'verifying');
  await Promise.all([done,repeat]);
  assert.equal(f.reads.length,1);
  assert.deepEqual(observed, ['dispatching', true, false, true, false, true, true, false]);
  assert.equal(gate.phase, 'idle');
  assert.equal(gate.acknowledge('click', button), false);
  assert.equal(f.reads[0][0].stage, 'send');
  assert.equal(f.reads[0][1], 2200);
  assert.equal(f.cleared, 1);
  assert.deepEqual(f.sends, [[el, button]]);
});

test('empty media verifies once, rejects a stale model or surface, and revokes the click ticket', async () => {
  for (const change of ['none','model','surface','cancel']) {
    const f=fixture({recheckRequired:()=>false});
    const {gate,el,button,event}=f;
    f.draft.text='';
    const accepted=[];
    f.onDispatch=()=>{
      accepted.push(gate.acceptButton(event,button,el,el,false),gate.acknowledge('click',button),
                    gate.acknowledge('click',button));
    };
    let valid=true;
    const done=gate.releaseMedia(el,button,()=>valid);
    const repeat=gate.releaseMedia(el,button,()=>valid);
    if(change==='model')f.changed=true;
    if(change==='surface')valid=false;
    if(change==='cancel')gate.cancel();
    await Promise.all([done,repeat]);
    assert.equal(f.reads.length,1);
    assert.equal(f.reads[0][0].stage,'media');
    assert.deepEqual(accepted,change==='none'?[true,true,false]:[]);
    assert.equal(gate.acknowledge('click',button),false);
    assert.equal(gate.phase,'idle');
  }
});

test('plain drafts normalize punctuation without treating any Han character as foreign', () => {
  assert.equal(plainDraft("What's it on? 42"), "What's it on? 42");
  assert.equal(plainDraft('？！。，'), '?!.,');
  for(const text of ['发','發','𠀀','？發']) assert.equal(plainDraft(text),null);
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

test('IME signals and exact 100 ms commit boundary', () => {
  const { gate, el, ...f } = fixture();
  for (const signal of [{ isComposing: true }, { keyCode: 229 }])
    assert.ok(editingGesture({ type: 'keydown', key: 'Enter', ...signal }));
  assert.ok(!editingGesture({ type: 'keydown', key: 'Enter', keyCode: 13 }));
  gate.startComposition(el);
  assert.equal(gate.phase, 'idle');
  assert.equal(gate.ime, el);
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
