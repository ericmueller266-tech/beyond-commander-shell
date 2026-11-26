// 微软免费翻译接口实测（连真的微软，在 CI 机器上跑）。结果写到日志和 GitHub 的运行摘要里，给代码审查看。
// 1. 旧接口：GET edge.microsoft.com/translate/auth 能不能拿到令牌（2026 年 7–8 月起应当拿不到）
// 2. 新接口：POST edge.microsoft.com/translate/translatetext 各个方向能不能翻出真实译文
// 说明：两个都是 Edge 浏览器自带翻译用的免费接口，不是微软正式的翻译服务（Azure Translator）。
// 用法：node tests/live/microsoft-translate.cjs        失败时退出码 1
const fs = require('fs');
const OLD_AUTH = 'https://edge.microsoft.com/translate/auth', NEW = 'https://edge.microsoft.com/translate/translatetext';
const CASES = [
  ['中→英', '你好，明天下午三点我们在店里见，记得带上合同。', 'zh-Hans', 'en', 'latin'],
  ['中→西', '这个价格可以再便宜一点吗？我想买两件。', 'zh-Hans', 'es', 'latin'],
  ['英→西', 'Thank you for your order. It will ship tomorrow morning.', '', 'es', 'latin'],
  ['西→中', '¿Puedes enviarme la factura por correo electrónico?', '', 'zh-Hans', 'han'],
  ['英→中', 'I can\'t wait to see you this weekend.', '', 'zh-Hans', 'han'],
];
const lines = [], fails = [];
const out = s => { console.log(s); lines.push(s); };
(async () => {
  try {
    const r = await fetch(OLD_AUTH, { signal: AbortSignal.timeout(15000) });
    const body = (await r.text()).trim();
    const token = r.status === 200 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(body);
    out(`旧接口取令牌：HTTP ${r.status}，${token ? '拿到了令牌（' + body.length + ' 字符）' : '没有拿到有效令牌'}`);
  } catch (e) { out('旧接口取令牌：连不上（' + e.message + '）'); }
  for (const [label, text, from, to, script] of CASES) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${NEW}?from=${from}&to=${to}&isEnterpriseClient=false`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([text]), signal: AbortSignal.timeout(15000) });
      const raw = await r.text(); let got = '';
      try { got = JSON.parse(raw)?.[0]?.translations?.[0]?.text || ''; } catch {}
      const ms = Date.now() - t0;
      const scriptOk = script === 'han' ? /[一-鿿]/.test(got) : /[A-Za-z]/.test(got) && !/[一-鿿]/.test(got);
      const ok = r.status === 200 && got.trim() && got.trim() !== text && scriptOk;
      out(`${ok ? '成功' : '失败'} ${label}（HTTP ${r.status}，${ms} 毫秒）\n    原文：${text}\n    译文：${got || raw.slice(0, 200)}`);
      if (!ok) fails.push(label);
    } catch (e) { out(`失败 ${label}：${e.message}`); fails.push(label); }
  }
  out(fails.length ? '没通过：' + fails.join('、') : '新接口全部方向都翻出了真实译文');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### 微软免费翻译接口实测\n\n```\n' + lines.join('\n') + '\n```\n');
  process.exit(fails.length ? 1 : 0);
})();
