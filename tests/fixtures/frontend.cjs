const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 从真实兼容扩展中取出闭包内的纯函数，不向网页暴露测试入口。
function readFunction(file, name) {
  const source = fs.readFileSync(path.join(__dirname, '../../payload/resources/app/patch', file), 'utf8');
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('\n}', start);
  if (start < 0 || end < 0) throw Error('Missing frontend function: ' + name);
  return vm.runInNewContext('(' + source.slice(start, end + 2) + ')', { setTimeout, clearTimeout });
}

exports.retryDeepL = readFunction('contentscript/wbx-translate.js', 'retryDeepL');
exports.translationCache = readFunction('contentscript/wbx-translate.js', 'translationCache');
exports.compositionFilter = readFunction('inject/bt-runtime.js', 'compositionFilter');
