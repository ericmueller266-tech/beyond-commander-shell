'use strict';

module.exports = function prepareMigration(prepareStore) {
prepareStore('storage-migrate.mjs','账户主文件缺失',[
  [`    if (a?.imported === true) continue;`,String.raw`    if (a?.imported === true) {
      const dir = a.dataDir;
      if (typeof dir !== 'string' || !/^[a-z]:\\/i.test(dir) || [sourceRoot,sourceData,destination].some(p=>overlaps(p,dir)))
        throw new Error('导入账号路径无效或与迁移目录重叠，未执行迁移');
      await noLinks(dir);
      if (!await exists(path.join(dir,'config.json')) && !await exists(path.join(dir,'sql','db.sqlite')))
        throw new Error('找不到导入账号的原资料，未执行迁移');
      continue;
    }`],
  ["  for (const a of accounts) {",`  if (!await exists(path.join(sourceRoot,'accounts.json')) && await exists(path.join(sourceRoot,'accounts.json.last-good')))
    throw new Error('账户主文件缺失，请先在账号面板恢复后再迁移');
  for (const a of accounts) {`],
  ["    await atomicJson(path.join(newRoot, 'accounts.json'), moved);",`    await atomicJson(path.join(newRoot, 'accounts.json.last-good'), moved);
    await atomicJson(path.join(newRoot, 'accounts.json'), moved);`]
]);
// 旧面板单文件运行，沿用资料包的逐对象重名字段校验。读取异常由原入口统一返回 409。
require('../frontend/patch/beyond-shell-v2/bt-pack.js');
prepareStore('bt-channel-library.cjs','function parseRecords(',[
  ['function read(file){', globalThis.BTPack.parseRecords.toString() + '\nfunction read(file){'],
  [String.raw`JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))`,
    "parseRecords(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file)))"]
]);
prepareStore('bt-channel-library.cjs','const diskJson=',[
  [String.raw`fs.writeFileSync(temp,JSON.stringify(normalize(libraryToDisk(next)),null,2)+'\n',`,
    String.raw`const disk=normalize(libraryToDisk(next));const diskJson=JSON.stringify(disk,null,2)+'\n';fs.writeFileSync(temp,Buffer.byteLength(diskJson)>2*1024*1024?JSON.stringify(disk):diskJson,`]
]);
};
