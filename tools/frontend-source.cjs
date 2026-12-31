'use strict';
const fs = require('fs');
const path = require('path');
const frontend = path.resolve(__dirname, '../frontend');
const source = path.join(frontend, 'patch');

// 同一份源码服务旧扩展、网页隔离世界和桌面端。只按显式声明选择目标，
// 不依赖函数名、缩进或文件顺序定位代码。未声明目标的行由三者共用。
const registry = require('../frontend/adapters/registry.json');
function patterns(scope) {
  if (!['guard', 'translate', 'crm', 'legacy', 'legacy-translate'].includes(scope)) throw Error('Unknown scope: ' + scope);
  return registry.filter(entry => !entry.desktop && (scope !== 'crm' || entry.crm) &&
    (!scope.startsWith('legacy') || entry.legacy !== false)).flatMap(entry =>
      scope.endsWith('translate') || scope === 'crm' ? entry.translationMatches || entry.matches : entry.matches);
}
function extensionManifest(file) {
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const group of manifest.content_scripts || manifest) {
    const key = group.matches[0];
    if (key.startsWith('@')) group.matches = patterns(key.slice(1));
  }
  return manifest;
}
// The translation port enforces route prefixes. Trusted editor writes historically
// check the top-frame host only, except for sites with an explicit callerPath.
function callerCheck(channel) {
  if (!['worker', 'remote'].includes(channel)) throw Error('Unknown channel: ' + channel);
  const rules = registry.filter(entry => !entry.desktop).flatMap(entry =>
    (entry.translationMatches || entry.matches).map(pattern => {
      const [,host,prefix] = pattern.match(/^https:\/\/([^/]+)(\/.*)\*$/);
      return [host, channel === 'worker' ? prefix : '/', entry.callerPath || null];
    }));
  return JSON.stringify(rules) + '.some(([host, prefix, path]) => (' + moduleSource('adapters/caller.js') + ')(url, host, prefix, path))';
}
function translationScope(target) {
  if (target === 'desktop') return 'if (globalThis.__sdGate) {';
  return 'if (location.protocol === "https:" && ' + JSON.stringify(patterns('translate')) +
    '.some(pattern => (' + moduleSource('adapters/match.js') + ')(pattern, location))) {';
}
function moduleSource(file) {
  if (!/^(?:[a-z0-9-]+\/)+[a-z0-9-]+\.(?:js|css)(?:\.in)?$/.test(file)) throw Error('Unexpected source: ' + file);
  return fs.readFileSync(path.join(frontend, file), 'utf8').trimEnd();
}
// Flat entries must not pull in compiler-only capabilities or cross into
// another platform. Expand before filtering out translator-only methods.
function staticSource(entry) {
  const folder = entry.startsWith('ui/') ? 'workspace/' : entry.slice(0, -3) + '/';
  const used = new Set();
  return moduleSource(entry).replace(/^\/\/ #include (.+)$/gm, (_, file) => {
    if (!file.startsWith(folder) || !file.endsWith('.js') || used.has(file))
      throw Error('Unexpected module for ' + entry + ': ' + file);
    used.add(file);
    const source = moduleSource(file);
    // The notes placeholder belongs to the shell, never to injected scripts.
    const notes = entry === 'ui/app.js' && file === 'workspace/updates.js';
    const body = notes ? source.replace(/^\/\/ #update-notes$/m, '') : source;
    if (/^\/\/ #/m.test(body)) throw Error('Unexpected directive in ' + file);
    return source;
  });
}
function workspaceSource(entry = 'app.js') {
  return staticSource('ui/' + entry);
}
// Preserve cascade order without issuing extra WebView requests. A manifest
// owns one subtree and a fragment cannot pull in a second stylesheet.
function workspaceStyles(entry) {
  if (!['app', 'glass'].includes(entry)) throw Error('Unexpected stylesheet: ' + entry);
  const used = new Set();
  return moduleSource('ui/' + entry + '.css').split(/\r?\n/).map(line => {
    const file = /^@import "\.\.\/(workspace\/styles\/[a-z]+\/[a-z-]+\.css)";$/.exec(line)?.[1];
    if (!file?.startsWith('workspace/styles/' + entry + '/') || used.has(file))
      throw Error('Unexpected import in ' + entry + ': ' + line);
    used.add(file);
    const body = moduleSource(file);
    if (!body || /@import\b/i.test(body)) throw Error('Invalid style fragment: ' + file);
    return body;
  }).join('\n\n') + '\n';
}
function adapterFactories(target, translator) {
  // MAIN 和启动锁只拿输入及发送规则，桌面端规则只进入受宿主验证的桌面脚本。
  return registry.filter(entry => !!entry.desktop === (target === 'desktop' && translator)).map(entry => {
    const factory = staticSource('adapters/' + entry.id + '.js');
    const lines = [];
    let messages = false;
    for (const line of factory.split('\n')) {
      if (line.trim() === '// #messages') messages = true;
      else if (line.trim() === '// #endmessages') messages = false;
      else if (!messages || translator) lines.push(line);
    }
    if (messages) throw Error('Unterminated messages section in ' + entry.id);
    return '[' + JSON.stringify(entry) + ', ' + lines.join('\n') + '],';
  }).join('\n');
}


function compile(source, target, translator = false, stack = []) {
  const output = [];
  let active = true, section = false;
  for (const line of source.split('\n')) {
    if (line.startsWith('// #target ')) {
      const targets = line.slice(11).split(' ');
      if (section || targets.some(name => !['web', 'desktop', 'compat'].includes(name)))
        throw Error('Invalid target declaration: ' + line);
      section = true;
      active = targets.includes(target);
    } else if (line === '// #endtarget') {
      if (!section) throw Error('Unmatched endtarget');
      section = false;
      active = true;
    } else if (active) {
      if (line.startsWith('// #include ')) {
        const file = line.slice(12);
        if (stack.includes(file)) throw Error('Circular include: ' + [...stack,file].join(' -> '));
        output.push(compile(moduleSource(file), target, translator, [...stack,file]));
      } else if (line === '// #media-trimmer') output.push(' ' + require('./media-trimmer.cjs').toString());
      else if (line === '// #composer-pictographs') output.push('return ' + JSON.stringify(fs.readFileSync(path.join(frontend, 'fonts/Pictographs.woff2'), 'base64')) + ';');
      else if (line.startsWith('// #caller ')) output.push(callerCheck(line.slice(11)));
      else if (line === '// #factories') output.push(adapterFactories(target, translator));
      else if (line === '// #translate-scope') output.push(translationScope(target));
      else output.push(line);
    }
  }
  if (section) throw Error('Missing endtarget');
  return output.join('\n');
}
function read(rel, target = 'web') {
  const file = path.join(source, rel);
  if (fs.existsSync(file + '.in')) return compile(fs.readFileSync(file + '.in', 'utf8'), target, rel === 'contentscript/wbx-translate.js');
  return fs.readFileSync(file, 'utf8');
}

module.exports = { registry, extensionManifest, moduleSource, staticSource, workspaceSource, workspaceStyles, compile, read };
