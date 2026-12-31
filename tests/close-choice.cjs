const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../payload/resources/app/ui/app.js'), 'utf8');
const start = source.indexOf('async function askQuit()');
const end = source.indexOf('\n}', start);
if (start < 0 || end < start) throw Error('Missing close dialog');

function dialog(saved = 'ask', trayAvailable = true) {
  const state = { saved, asked: 0, quit: 0, tray: 0 };
  let resolve, remember, next;
  const api = { win: async () => { state.tray++; return trayAvailable; }, quit: async () => { state.quit++; } };
  const nameStart = source.indexOf('const defaultCommanderName =');
  const nameEnd = source.indexOf('async function editCommanderName()', nameStart);
  const elements = {lockClose:{onclick:()=>{ state.lockRequests++; }}};
  state.lockRequests = 0;
  const { ask, rename } = vm.runInNewContext(source.slice(nameStart, nameEnd) +
    source.slice(start, end + 2) + '\n({ ask: askQuit, rename: showCommanderName })', {
    document: {}, $: id => elements[id] ??= {},
    currentWorkspace: () => ({locked:state.locked}), api, store: { get: () => state.saved, set: (_, v) => { state.saved = v; } },
    el: (tag) => tag === 'input' ? (remember = { checked: false }) : {},
    btn: (text, click) => ({ text, click }), closeModal: choice => resolve(choice),
    openModal: (title, body, buttons) => {
      state.title = title;
      state.asked++;
      return new Promise(r => {
        resolve = r;
        remember.checked = next.remember;
        buttons.find(b => b.text === next.button).click();
      });
    },
  });
  rename('');
  return { state, rename, click: (button, remember = false) => { next = {button, remember}; return ask(); } };
}
test('close uses the live lock state before applying a saved quit action', async () => {
  const d = dialog('quit');
  d.state.locked = true;
  await d.click();
  assert.equal(d.state.lockRequests, 1);
  assert.equal(d.state.asked, 0);
  assert.equal(d.state.quit, 0);
  d.state.locked = false;
  await d.click();
  assert.equal(d.state.quit, 1);
});
test('close dialog follows the current display name and reset', async () => {
  const d = dialog();
  for (const name of ['', '  客服组  ', '🌍'.repeat(20), '']) {
    d.rename(name);
    await d.click('取消');
    assert.equal(d.state.title, '关闭' + (name.trim() || '出海指挥舱'));
  }
});
test('tray and quit are remembered only after selecting an action', async () => {
  for (const [button, action] of [['收进托盘', 'tray'], ['退出指挥舱', 'quit']]) {
    const d = dialog();
    await d.click('取消', true);
    assert.equal(d.state.saved, 'ask');
    await d.click(button);
    assert.equal(d.state.saved, 'ask');
    await d.click(button, true);
    assert.equal(d.state.saved, action);
    await d.click();
    assert.equal(d.state.asked, 3);
    assert.equal(d.state[action], 3);
  }
});
test('an unavailable saved tray action falls back to the existing dialog', async () => {
  const d = dialog('tray', false);
  await d.click('退出指挥舱');
  assert.equal(d.state.asked, 1);
  assert.equal(d.state.quit, 1);
  assert.equal(d.state.saved, 'ask');
});
