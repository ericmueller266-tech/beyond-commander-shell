const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replaceAll('\r\n', '\n');

test('runtime and both Q8 downloads verify a staging file before promotion', () => {
  const s = read('src/Core/Core.LocalModel.cs');
  assert.match(s, /RuntimeHash = "3fc7f5b04d625a9cb4bdb3afbf6eb863ba3e44e00d3191cee26047636530334b"/);
  assert.ok(s.includes("/resolve/6c541cd9ceb0f6ae60efb2c29fb597a498203db1/{file}"));
  assert.match(s, /ModelHash = "5c3fe0b1408a5ceb0143184ef247b11b579c525f4b02b060e6c851bb76fef1a4"/);
  assert.equal(s.match(/HY_Q8_MIN, ModelHash/g).length, 2);
  assert.match(s, /RuntimeHash\);[^]*?ZipFile.ExtractToDirectory\(zip/);
  assert.match(s, /SHA256.HashDataAsync\(input[^]*?Equals\(expected[^]*?throw new InvalidDataException[^]*?File.Move\(pending, dest, true\)[^]*?finally { File.Delete\(pending\); }/);
});
test('child process diagnostics never become panel or media errors', () => {
  for (const f of ['PanelApp','PanelApp.Accounts'])
    assert.doesNotMatch(read('src/SignalPanel/'+f+'.cs'), /\["error"\] = e.Message|PanelStoreException\(.*stderr/);
  assert.doesNotMatch(read('src/SignalBridge/BridgeMediaFormat.cs'), /BridgeMediaFormatException\(.*(?:stderr|reason)/);
});
test('restore refreshes ports before build probe', () => {
  const source = read('installer/Update-RunningBridge.ps1');
  const lookup = source.slice(source.indexOf('function Get-ResumeAccount('),source.indexOf('function Resume {'));
  assert.match(lookup,/\$current = @\(\$state\.accounts \| Where-Object { \$_\.name -ceq \$name }\)[^]*?\$current\.Count -ne 1[^]*?\$prior\[0\]\.webPort -ne \[int\]\$current\[0\]\.webPort[^]*?throw [^]*?return \$current\[0\]/);
  assert.match(source,/Send-Panel '\/api\/start'[^]*?\$state = Get-State\s+\$account = Get-ResumeAccount \$state \$name\s+\$build = \$null\s+if \(\[int\]\$account\.webPort -le 0\)[^]*?Invoke-RestMethod [^\n]*?\[int\]\$account\.webPort \+ '\/api\/build'/);
});
test('bounded library jobs drain asynchronously and dispose on exit', () => {
  const s = read('tools/prepare-signal-node.cjs');
  assert.match(s, /libraryQueue.Count -ge 16.*429/);
  assert.match(s, /BaseStream.WriteAsync/);
  assert.match(s, /finally [^]*?foreach \(\$job in \$script:libraryQueue\)[^]*?\$job.process.Kill\(\)[^]*?\$job.process.Dispose\(\)/);
});
test('LRU touches, evicts with timers, and bounds bytes', () => {
  const cache = require('../tools/translation-vault.cjs').pageTranslations();
  const state = {messages:[{conversationId:'a',id:'m',text:'x',expiresAt:Date.now()+60000}]};
  const put = (k,v='y') => cache.put(k,state,'a','m','x',v);
  const old = global.clearTimeout;
  let cleared = 0;
  global.clearTimeout = t => { if(t) cleared++; old(t); };
  try {
    for(let i=0;i<2048;i++) put(i);
    assert.equal(cache.get(0),'y');
    put(2048);
    assert.equal(cache.get(1),undefined);
    assert.equal(cleared,1);
    put('big','x'.repeat(1100000));
    put('new','x'.repeat(1100000));
    assert.equal(cache.get('big'),undefined);
    assert.ok(cache.get('new'));
  } finally { cache.clear(); global.clearTimeout=old; }
});
test('delete and merge submit contact and recovery data in one write', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'audit-crm-'));
  try {
    for(const f of ['background/bt-store.js','contentscript/wbx-crm.js']) {
      fs.mkdirSync(path.dirname(path.join(dir,f)));
      fs.writeFileSync(path.join(dir,f),read('payload/resources/app/patch/'+f));
    }
    require(path.join(dir,'background/bt-store.js'));
    const key='gm:crm:wa-crm-data';
    const record={name:'old'};
    for(const op of ['crm-merge','crm-delete']) {
      const writes=[];
      const store=global.BTStorage.create({get:async()=>({[key]:{a:record}}),set:async v=>writes.push(v)});
      await store.request({op,key:'a',from:'a',into:'b',base:record,fromBase:record});
      assert.equal(writes.length,1);
      assert.equal(writes[0][key].a,undefined);
      assert.equal(writes[0]['bt:crm:trash'][0].value.name,'old');
      if(op==='crm-delete') assert.equal(writes[0]['bt:crm:last-deleted'].key,'a');
    }
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('WebView2 only accepts success and restart codes', () => {
  const script = read('installer/BeyondCommander.iss');
  assert.ok(script.includes('((Code <> 0) and (Code <> 3010) and (Code <> 1641)) then begin\n      DeleteFile(InstallerPath);'));
});
test('native verification and CDP stream ownership span the critical calls',()=>{
  const guard=read('src/Host/GuardClient.cs');
  assert.match(guard,/using var input=new FileStream\(file,FileMode.Open,FileAccess.Read,FileShare.Read\);\s*if [^{};]*SHA256.HashData\(input\)[^{};]*throw [^;]*;\s*return NativeLibrary.Load\(file\);/);
  const cdp=read('src/Cdp.cs');
  for(const [raw,safe] of [['p3w','write'],['p4r','read']]){
    const transfer='new SafeFileHandle('+raw+', true); '+raw+' = 0;';
    assert.ok(cdp.includes(transfer)&&cdp.indexOf(transfer)<cdp.indexOf('new FileStream('+safe+','));
  }
  assert.equal(cdp.match(/AppendMessage\((buf|msg),/g).length,3);
});
test('startup always releases the owned mutex and mapping before forced exit',()=>{
  const main=read('src/Core/Core.V_Main.cs');
  assert.match(main,/try\s*{\s*owned = claimInstance\(\);[^]*?Application.Run\(\);\s*}\s*finally { ReleaseInstance\(\); }/);
  assert.match(main,/if \(owned\) mutex\?\.ReleaseMutex\(\);[^]*?mutex\?\.Dispose\(\); Interlocked.Exchange\(ref sdRequests, null\)\?\.Dispose/);
  assert.match(main,/ReleaseInstance\(\);\s*Environment.Exit\(1\)/);
});
test('resume metadata uses durable commit and backup fallback promotes a temporary copy',()=>{
  assert.match(read('src/Modules/FastDownloader.cs'),/RetryIo\(\(\) => DurableFile.Write\(meta, bytes\), ct\)/);
  const io=read('src/Modules/DurableFile.cs');
  assert.match(io,/FileOptions.WriteThrough[^]*?fs.Flush\(true\)[^]*?finally[^]*?File.Delete\(tmp\)/);
  assert.match(io,/File.Copy\(path, backup, true\)[^]*?File.Move\(backup, path \+ ".bak", true\)[^]*?finally[^]*?File.Delete\(backup\)/);
});
test('installer isolates external IDs and randomizes executable downloads',()=>{
  const patch=read('installer/signal-message-kinds.patch');
  for(const name of ['latest','seen','pinnedIds']){
    const dict=Function('return '+patch.match(new RegExp(name+' = (Object\\.create\\(null\\))'))[1])();
    dict.__proto__=1;
    assert.equal(dict.__proto__,1);
    assert.equal(dict.constructor,undefined);
  }
  assert.match(read('installer/install-voice-runtime.ps1'),/\$downloaded = Join-Path .*NewGuid.*\.exe/);
});
