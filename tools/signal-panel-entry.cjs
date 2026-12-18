const fs = require('node:fs');
const path = require('node:path');

// Signal 面板（Signal-web/panel.html）：工作台「新建账号」打开 /?bind=new → 直接为这个浏览器添加新账号（显示扫码页）；
// /?bind=1 照旧列出账号让你选（工作台「打开已有账号」）。用法：node tools/signal-panel-entry.cjs <Signal-web 文件夹>
const dir = process.argv[2];
if (!dir) throw Error('usage: node tools/signal-panel-entry.cjs <Signal-web folder>');
const file = path.join(dir, 'panel.html');
const raw = fs.readFileSync(file, 'utf8');
const crlf = raw.includes('\r\n');
let s = raw.replace(/\r\n/g, '\n');
const from = "try{storageReady();if(new URLSearchParams(location.search).has('bind'))await choose();else await check();}";
const to = "try{storageReady();const bindMode=new URLSearchParams(location.search).get('bind');if(bindMode==='new'){localStorage.removeItem(key);await createFresh();}else if(bindMode!==null)await choose();else await check();}";
if (!s.includes(to)) {
  if (s.split(from).length !== 2) throw Error('panel.html changed shape; update tools/signal-panel-entry.cjs');
  s = s.replace(from, to);
}
if (!s.includes('const inlineManager =')) {
  const tabs = /inCockpitSettings \? null : window\.open\('about:blank',\s*'_blank'\)/g;
  if (s.match(tabs)?.length !== 2) throw Error('Signal panel navigation changed');
  s = s.replace('const inCockpitSettings =', "const inlineManager = window.parent === window && new URLSearchParams(location.search).get('manage') === '1';\nconst inCockpitSettings =")
    .replace(tabs, match => 'inlineManager || ' + match)
    .replace('if (!inCockpitSettings) return Promise.resolve(window.confirm(message));','if (!inlineManager && !inCockpitSettings) return Promise.resolve(window.confirm(message));')
    .replace("$('#add').onclick = () => {", `let pendingNewAccount='';
const addLabel=$('#add').textContent;
window.addEventListener('pageshow',event=>{
  if(event.persisted && pendingNewAccount){pendingNewAccount='';$('#add').textContent=addLabel;}
});
$&`)
    .replace("const result = await api('/api/accounts', { method:'POST' });", `if (inlineManager) await flushNotes();
      const result = pendingNewAccount ? {addedAccountName:pendingNewAccount} : await api('/api/accounts', { method:'POST' });`)
    .replace("if (!opened) { location.assign('/?wait='", `if (inlineManager) {
        pendingNewAccount=result.addedAccountName;
        $('#add').textContent='继续打开 '+pendingNewAccount;
        await openInlineAccount(pendingNewAccount);
        return;
      }
      if (!opened) { location.assign('/?wait='`)
    .replace("await api('/api/start',{method:", "if (inlineManager) await flushNotes();\n        $&")
    .replace("(tab && !tab.closed ? tab : window).location.replace", "if (inlineManager) { await openInlineAccount(name); return; }\n        $&")
    .replace("path === '/api/state' ? AbortSignal.timeout(60000) : undefined", "path === '/api/state' ? AbortSignal.timeout(60000) : path.startsWith('/api/accounts/') && opts?.method === 'PATCH' ? AbortSignal.timeout(20000) : undefined")
    .replace('添加后自动打开新标签页','添加后自动进入聊天')
    .replace('if(!account){again=false;', "if(!account && deadline-Date.now()>170000){status.textContent='正在刷新账号列表…';return;}\n      if(!account){again=false;")
    .replace('async function run(fn, accountName) {', `async function openInlineAccount(name) {
  // A note can change while the start request is in flight.
  await flushNotes();
  location.assign('/?wait='+encodeURIComponent(name));
}
if (inlineManager) document.addEventListener('click', event => {
  const link = event.target.closest?.('#list .account-actions a.btn');
  const name = link?.closest('[data-account]')?.dataset.account;
  if (!name || event.ctrlKey || event.shiftKey || event.metaKey) return;
  event.preventDefault();
  if (!busyCount) run(() => openInlineAccount(name),name);
}, true);
async function run(fn, accountName) {`);
  for(const marker of ['let pendingNewAccount=', 'await openInlineAccount(pendingNewAccount)', 'await openInlineAccount(name)', 'async function openInlineAccount(name)']){
    if(!s.includes(marker))throw Error('Signal account navigation hook missing: '+marker);
  }
}
// Keep the existing check row and the legacy Node download action for older bridges.
const nodeLabel = "checkRow(!!v.nodeOk, 'Node.js 22 或更高',";
const runtimeLabel = "checkRow(!!v.nodeOk, v.nodeOk && !v.node ? '内置网页运行环境' : 'Node.js 22 或更高',";
if(!s.includes(runtimeLabel)){
  if(s.split(nodeLabel).length!==2) throw Error('Signal panel runtime check row missing');
  s=s.replace(nodeLabel,runtimeLabel);
}
if(!s.includes('data-detach=')){
  s=s.replace('function confirmDeletion(message) {','function confirmDeletion(message,detach=false) {')
    .replace("remove.textContent = '确认永久删除';","remove.textContent = detach?'确认移出列表':'确认永久删除';")
    .replace('data-del="${esc(a.name)}">删除账号及本机数据','data-del="${esc(a.name)}" data-detach="${a.imported===true}">${a.imported?"从网页列表移除（保留原资料）":"删除账号及本机数据"}')
    .replace("if (!await confirmDeletion('永久删除 '", "const detachOnly=t.dataset.detach==='true'; if(detachOnly){if(!await confirmDeletion('从网页列表移除 '+name+'？原 Signal 文件夹和聊天记录会保留。',true))return;}else if (!await confirmDeletion('永久删除 '")
    .replace('JSON.stringify({confirmName:confirmation})','JSON.stringify({confirmName:confirmation,detachOnly})');
  if(!s.includes('data-detach=')||!s.includes('const detachOnly=')||!s.includes('confirmName:confirmation,detachOnly'))throw Error('Signal account removal changed');
}
fs.writeFileSync(file, crlf ? s.replace(/\n/g, '\r\n') : s);
console.log('signal panel entry ready');
