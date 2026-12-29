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

test('slow final checks stay bound to the admitted event and unchanged draft',async()=>{
  for(const kind of ['enter','click'])for(const change of ['none','late','other','phase','model','han']){
    const f=fixture(), {gate,el,event}=f;
    if(kind==='enter')f.button=null;
    let result;
    f.onDispatch=()=>{
      event.eventPhase=1;
      if(change==='late')f.now+=301;
      const accepted=f.button ? gate.acceptButton(event,f.button,el,el,false) && gate.acknowledge(kind,f.button)
        : gate.acceptEnter(event,el,el,true);
      if(!accepted){result=false;return;}
      f.now+=301;
      if(change==='phase')event.eventPhase=0;
      if(change==='model')f.changed=true;
      if(change==='han')f.draft.text='中文';
      result=gate.finalModel(kind,f.button,change==='other'?{eventPhase:1}:event);
    };
    await gate.release(el,f.button);
    assert.equal(result,change==='none',kind+' '+change);
    assert.equal(gate.finalModel(kind,f.button,event),false);
  }
});

test('desktop final model is checked after acknowledgement for each event',async()=>{
  for(const kind of ['click','submit','enter']){
    const f=fixture(), {gate,el,event}=f;
    if(kind==='enter')f.button=null;
    const checks=[];
    f.onDispatch=()=>{
      const b=f.button;
      if(b){
        checks.push(gate.acceptButton(event,b,el,el,false),gate.acknowledge('click',b));
        if(kind==='submit')checks.push(gate.acceptButton({},b,el,el,true,()=>true),gate.acknowledge('submit',b));
      }else checks.push(gate.acceptEnter(event,el,el,true));
      f.changed=true;
      checks.push(gate.finalModel(kind,b));
    };
    await gate.release(el,f.button);
    assert.equal(checks.pop(),false,kind);
    assert.ok(checks.length && checks.every(Boolean),kind);
    assert.equal(gate.finalModel(kind,f.button),false);
  }
});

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

test('host verification binds the actual submit control for captions, media and Enter',async()=>{
  for(const kind of ['caption','media','enter']){
    const bound=[];
    const f=fixture({
      beginRead(el,control){
        bound.push(control);
        return {tag:'test',current:()=>true,clear(){},recheck:()=>true};
      },
    });
    if(kind==='media'){
      f.draft.text='';
      await f.gate.releaseMedia(f.el,f.button,()=>true);
    }else{
      if(kind==='enter')f.button=null;
      await f.gate.release(f.el,f.button);
    }
    assert.equal(bound.length,1,kind);
    assert.equal(bound[0],f.button || f.el,kind);
    assert.equal(f.sends.length,1,kind);
  }
});

test('a recording verifies the adjacent draft without consuming it', async()=>{
  for (const change of ['none','model','surface','han']) {
    const f=fixture({recheckRequired:()=>false});
    const {gate,el,button,draft}=f;
    if(change==='han')draft.text='Hello 漢字';
    let valid=true;
    const done=gate.releaseMedia(el,button,()=>valid,draft.text);
    if(change==='model')f.changed=true;
    if(change==='surface')valid=false;
    await done;
    assert.deepEqual(f.reads.map(([r])=>[r.stage,r.text]),change==='han'?[]:[['voice','Hello']]);
    assert.equal(f.sends.length,change==='none'?1:0);
    if(change==='none')assert.equal(f.current,draft);
    assert.equal(gate.phase,'idle');
  }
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

test('IME commit boundary does not pin a discarded editor',async()=>{
  // Run the GC probe outside timed measurements. No test fixture or draft owns this node.
  const {execFileSync}=require('node:child_process');
  const script=`
    const create=eval('('+require('node:fs').readFileSync(process.argv[1],'utf8')+')');
    const gate=create({now:()=>101});
    function finish(){
      const editor={};
      gate.endComposition(editor);
      if(!gate.justCommitted(editor))throw Error('commit lost');
      return new WeakRef(editor);
    }
    const discarded=finish();
    setImmediate(()=>{
      global.gc();
      if(discarded.deref())throw Error('IME keeps detached editor alive');
      if(gate.justCommitted({}))throw Error('commit crossed editors');
    });
  `;
  execFileSync(process.execPath,['--expose-gc','-e',script,__dirname+'/../frontend/core/send-gate.js']);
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

test('a second draft IME commit requires a fresh final read and cannot revive a cancelled dispatch', async () => {
  for (const outcome of ['match', 'cancel', 'mismatch']) {
    const f = fixture();
    let finish;
    const waiting = new Promise(resolve => {
      f.draft.waitForComposition = () => new Promise(done => {
        finish = done;
        resolve();
      });
    });
    const result = f.gate.release(f.el, f.button);
    await waiting;
    assert.equal(f.gate.phase, 'verifying');
    assert.equal(f.sends.length, 0);
    assert.equal(f.cleared, 1);
    if (outcome === 'cancel') f.gate.cancel();
    if (outcome === 'mismatch') f.changed = true;
    delete f.draft.waitForComposition;
    finish();
    await result;
    assert.equal(f.reads.length, outcome === 'cancel' ? 1 : 2);
    assert.equal(f.cleared, f.reads.length);
    assert.equal(f.sends.length, outcome === 'match' ? 1 : 0);
    assert.equal(f.gate.phase, 'idle');
  }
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
