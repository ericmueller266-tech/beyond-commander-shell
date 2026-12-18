// 生成 src/SignalBridge/JsLowerMap.cs：网页桥 C# 版的 toLowerCase 用这张表，和 Node（V8 + ICU）逐字一致。
// .NET 自带的大小写表跟不上新版 Unicode（Unicode 16 加的字母 .NET 8 不认识），所以不用它。
// 词尾 Σ -> ς 是按上下文判断的，表里只放单独出现时的 σ，上下文规则在 JsCompat.JsLower 里。
// 用法：node tools/update-js-lower-map.cjs（Node 升级后、CI 对照测试报出差异时重新运行）
const fs = require('fs');
const path = require('path');
const rows = [];
for (let cp = 0; cp <= 0x10ffff; cp++) {
  if (cp >= 0xd800 && cp <= 0xdfff) continue;
  const s = String.fromCodePoint(cp), l = s.toLowerCase();
  if (l !== s) rows.push([cp, l]);
}
const esc = (str) => [...str].map((ch) => '\\U' + ch.codePointAt(0).toString(16).padStart(8, '0')).join('');
const lines = [
  '// 由 tools/update-js-lower-map.cjs 生成，不要手改。',
  `// Node ${process.version}，ICU ${process.versions.icu}，Unicode ${process.versions.unicode}；共 ${rows.length} 个码位。`,
  'namespace BeyondShell.SignalBridge;',
  '',
  'internal static partial class JsLowerMap',
  '{',
  '    static readonly (int CodePoint, string Lower)[] Rows =',
  '    {',
];
for (let k = 0; k < rows.length; k += 4) lines.push('        ' + rows.slice(k, k + 4).map(([cp, l]) => `(0x${cp.toString(16)}, "${esc(l)}")`).join(', ') + ',');
lines.push('    };', '}', '');
const target = path.join(__dirname, '..', 'src', 'SignalBridge', 'JsLowerMap.cs');
fs.writeFileSync(target, lines.join('\n'));
console.log('wrote', rows.length, 'code points ->', target);
