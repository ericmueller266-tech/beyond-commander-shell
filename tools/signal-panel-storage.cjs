'use strict';
const fs = require('node:fs');
const path = require('node:path');

// 回退面板和 C# 共用账号、恢复副本和统一库。只对锁定的外部脚本形态应用对应的存储约束。
module.exports = function prepareStore(dir, fileName, marker, changes) {
  const file = path.join(dir, fileName);
  let source = fs.readFileSync(file, 'utf8').replace(/\r\n/g,'\n');
  if (source.includes(marker)) return;
  for (const [from,to] of changes) {
    if (source.split(from).length !== 2) throw Error('Unexpected '+fileName+' storage code: '+from);
    source=source.replace(from,()=>to);
  }
  fs.writeFileSync(file,source);
};
