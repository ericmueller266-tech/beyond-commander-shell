const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const registry = require('../frontend/adapters/registry.json');
const read = name => fs.readFileSync('payload/resources/app/patch/' + name, 'utf8');
const web = read('contentscript/wbx-translate.js');
const desktop = read('inject/signal-desktop.js');

test('the supported sites list includes every registered web launcher', () => {
  const section = fs.readFileSync('README.md', 'utf8').split('## 支持的账号和窗口')[1].split('\n## ')[0];
  for (const site of registry.filter(s => s.launchUrl)) {
    assert.ok(section.includes(site.launchName) || section.includes(site.id.toUpperCase()), site.id);
  }
});

function resolve(script, url, gate) {
  const end = script.indexOf('const composerAdapter = createBTComposerAdapter(messageRules);');
  const start = script.lastIndexOf('function resolveAdapter()', end);
  assert.ok(start >= 0 && end > start, 'compiled adapter is missing');
  return vm.runInNewContext(script.slice(start, end) +
    '\n({site:btSite, adapter:createBTComposerAdapter(messageRules)})',
    { location: new URL(url), __sdGate: gate });
}

test('attached editors revalidate their container without repeating first-attach layout reads', () => {
  const {site}=resolve(web,'https://www.textnow.com/messaging');
  let reads=0, width=110, footer={};
  const editor={isConnected:true,matches:()=>false,
    closest:query=>query.startsWith('footer,')?footer:null,
    getBoundingClientRect(){reads++;return {width,height:24};}};
  assert.equal(site.inlineComposer(editor),null);
  width=240;
  assert.equal(site.inlineComposer(editor).footer,footer);
  width=90;
  footer={};
  for(let i=0;i<30;i++)assert.equal(site.inlineComposer(editor).footer,footer);
  footer=null;
  assert.equal(site.inlineComposer(editor),null);
  assert.equal(site.requiresInline(editor),true);
  assert.equal(reads,2);
});

test('each registered site provides the full isolated composer and message contract', () => {
  assert.equal(new Set(registry.map(entry => entry.id)).size, registry.length);
  for (const entry of registry) {
    const urls = entry.desktop ? ['file:///background.html'] :
      (entry.translationMatches || entry.matches).map(pattern => pattern.replace('*.', 'eu.').replace(/\*$/, 'messages/1'));
    assert.ok(urls.length, entry.id);
    for (const url of urls) {
      const { site, adapter } = resolve(entry.desktop ? desktop : web, url, entry.desktop ? {} : undefined);
      assert.equal(site.id, entry.id, url);
      // Pin existing send modes while requiring every new adapter to choose its own.
      assert.equal(typeof site.enterOnly, 'boolean', entry.id + ' must declare enterOnly');
      if (['signal-desktop', 'snapchat'].includes(entry.id)) assert.equal(site.enterOnly, true, url);
      if (['whatsapp', 'messenger', 'facebook', 'instagram', 'google-voice', 'textnow', 'pof', 'badoo'].includes(entry.id))
        assert.equal(site.enterOnly, false, url);
      if (site.enterOnly) assert.equal(typeof site.isEnterOnly, 'function', entry.id + '.isEnterOnly');
      for (const name of ['matchHost','findComposer','findSendButton','triggerSend','readMessages','getContactKey','isEnterOnly'])
        assert.equal(typeof adapter[name], 'function', entry.id + '.' + name);
      assert.ok(adapter.matchHost());
    }
  }
});

test('compatibility registration keeps legacy scope and execution world separate', () => {
  const scripts = JSON.parse(read('contentscript/wbx-scripts.json'));
  const groups = JSON.parse(read('manifest.json')).content_scripts;
  for (const script of scripts) {
    const group = groups.find(group => group.js.includes(script.js.at(-1)));
    assert.ok(group, script.id);
    assert.equal(group.world || 'ISOLATED', script.world);
    assert.deepEqual(group.matches.filter(pattern => !pattern.includes('badoo.com')), script.matches);
  }
  const main = read('inject/bundle-main.js');
  assert.doesNotMatch(main, /sourceURL|function messageAdapter|function signalDesktop/);
  for (const script of [web, desktop, main, read('inject/bundle-isolated.js')])
    assert.doesNotMatch(script, /^ *\/\/ #(?:target|include|factories|caller|patterns|messages)\b/m);
});
