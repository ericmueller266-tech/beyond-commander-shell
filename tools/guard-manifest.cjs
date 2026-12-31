'use strict';
// Public resource identities, in the order fixed by the asset verification ABI.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const [dir,out] = process.argv.slice(2);
const names = ['bundle-isolated.js','bundle-main.js','signal-desktop.js','signal-desktop-green.js'];
const hashes = names.map(name => {
  const data = fs.readFileSync(path.join(dir,name));
  // Keep the native input bound and the set of publishable assets in sync.
  if (!data.length || data.length > 16 * 1024 * 1024) throw Error('Invalid asset size: '+name);
  return JSON.stringify(crypto.createHash('sha256').update(data).digest('hex'));
});
fs.mkdirSync(path.dirname(out), {recursive:true});
fs.writeFileSync(out,'namespace BeyondShell; internal static class GuardHashes { internal static readonly string[] Values = [' + hashes.join(',') + ']; }\n');
