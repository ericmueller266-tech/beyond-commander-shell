'use strict';
const path = require('node:path');

module.exports = function prepareFolders(prepareStore) {
// 旧工具会重写搬迁后的账号表和已删除账号记录。入口拒绝坏字节，避免把替换字符当作真实字段。
function decodePanelRecord(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes); }
  catch { throw Error('账号或存储位置配置编码无效，已停止操作'); }
  return JSON.parse(text);
}
const decoder = decodePanelRecord.toString() + '\n';
prepareStore('storage-migrate.mjs','function decodePanelRecord(',[
  [String.raw`const readJson = async p => JSON.parse((await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));`,
    decoder + 'const readJson = async p => decodePanelRecord(await fs.readFile(p));'],
  [String.raw`JSON.parse(pointerBefore.toString('utf8').replace(/^\uFEFF/, ''))`, 'decodePanelRecord(pointerBefore)']
]);
prepareStore('account-delete.mjs','function decodePanelRecord(',[
  ['const same =',decoder+'const same ='],
  ...['config','ledger'].map(k=>[String.raw`JSON.parse((await fs.readFile(${k},'utf8')).replace(/^\uFEFF/,''))`,
    `decodePanelRecord(await fs.readFile(${k}))`])
]);
// 两个独立入口均可直接运行。按完整路径分量检查，Account2 与 Account20 是兄弟目录。
function checkProfileFolders(accounts) {
  const dirs = new Set();
  for (const a of accounts) {
    if (!a || typeof a.dataDir !== 'string' || !path.isAbsolute(a.dataDir)) throw Error('账号资料目录无效，已停止操作');
    const dir = path.resolve(a.dataDir).toLowerCase();
    if (dirs.has(dir)) throw Error('账号资料目录重复，已停止操作');
    dirs.add(dir);
  }
  for (const dir of dirs) {
    for (let p = dir; p !== path.dirname(p); p = path.dirname(p)) {
      if (dirs.has(path.dirname(p))) throw Error('账号资料目录互相包含，已停止操作');
    }
  }
}
for (const [file,anchor] of [['account-delete.mjs','  const rows=accounts.filter('],['storage-migrate.mjs','  for (const a of accounts) {']]) {
  prepareStore(file,'function checkProfileFolders(',[
    [anchor,'  checkProfileFolders(accounts);\n'+anchor],
    ['function decodePanelRecord(',checkProfileFolders.toString()+'\nfunction decodePanelRecord(']
  ]);
}
};
