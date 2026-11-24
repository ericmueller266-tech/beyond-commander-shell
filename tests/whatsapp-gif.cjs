const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('WhatsApp keeps the original GIF in a removable draft bound to the same chat', () => {
  const file = path.join(__dirname, '../payload/resources/app/patch/contentscript/wbx-media-draft.js');
  const source = readFileSync(file, 'utf8');
  let phone = '+12345678900', ready = true, nativeChanges = 0, revoked;
  const input = { accept: 'image/*', dispatchEvent() { nativeChanges++; } };
  const footer = { querySelectorAll: () => [input] };
  const editor = () => ({
    closest: selector => selector.startsWith('form') ? footer : null,
    getClientRects: () => [{}]
  });
  let currentEditor = editor();
  const header = { querySelector: () => ({textContent: phone}), querySelectorAll: () => [] };
  const main = {
    querySelector: () => header,
    querySelectorAll: selector => selector.includes('contenteditable') ? [currentEditor] : []
  };
  const nodes = [];
  const doc = {
    querySelector: () => main, getElementById: () => null, body: { append() {} },
    createElement(tag) {
      const node = {tag, dataset: {}, classList: {add() {}}, append() {}, prepend() {}, remove() { this.removed = true; }};
      nodes.push(node);
      return node;
    }
  };
  let draftBytes;
  const ctx = vm.createContext({
    document: doc, location: {hostname: 'web.whatsapp.com'}, getComputedStyle: () => ({visibility: 'visible'}),
    URL: {createObjectURL(file) { draftBytes = file; return 'blob:fixture'; }, revokeObjectURL(url) { revoked = url; }},
    setInterval: () => 1, clearInterval() {}
  });
  const entry = 'globalThis.openBeyondMediaDraft=function(options){';
  assert.ok(source.includes(entry));
  vm.runInContext(source.replace(entry, 'globalThis.fixture={bindWhatsAppDraft,attach};'+entry), ctx);
  const resolveEditor = ctx.fixture.bindWhatsAppDraft();
  currentEditor = editor();
  assert.equal(resolveEditor(), currentEditor);
  const current = () => ready && Boolean(resolveEditor());
  const gif = {name: 'test.gif', type: 'image/gif'};
  ctx.fixture.attach(gif, {resolveEditor, current});
  assert.equal(nativeChanges, 0);
  assert.equal(draftBytes, gif);
  assert.equal(nodes.find(n => n.tag === 'img').src, 'blob:fixture');
  ready = false;
  assert.throws(() => ctx.fixture.attach(gif, {resolveEditor, current}));
  ready = true;
  phone = '+19999999999';
  assert.equal(resolveEditor(), null);
  let blocked = false;
  nodes.find(n => n.tag === 'a').ondragstart({preventDefault() { blocked = true; }});
  assert.equal(blocked, true);
  nodes.find(n => n.tag === 'button').onclick();
  assert.equal(revoked, 'blob:fixture');
});
