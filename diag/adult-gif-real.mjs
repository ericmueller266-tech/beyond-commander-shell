// 诊断 2：直接用 Signal 网页端里真的 adult-gif-service.js，看选择器实际拿到什么（只打印数量和重复情况）
import { createAdultGifService } from './adult-gif-service.js';
const svc = createAdultGifService({ translator: null });
for (const src of ['rg', 'ph']) {
  let hot;
  try { hot = await svc.search('', 30, 0, 'trending', src); } catch (e) { console.log(src, 'hot error', e.code || e.message); continue; }
  const hotIds = new Set(hot.results.map((r) => r.id));
  console.log(src, 'hot', JSON.stringify({ n: hot.results.length, count: hot.count, more: hot.more, warn: hot.queryWarning || null }));
  for (const q of ['blowjob', 'kissing', 'lingerie', 'asian', 'big tits', 'tease', 'ass', 'pussy', 'dick', '口交', '接吻', '大奶', 'milf', 'zzzqqqxx']) {
    try {
      const r = await svc.search(q, 30, 0, 'trending', src);
      console.log(src, JSON.stringify(q), JSON.stringify({ n: r.results.length, rawCount: r.count, sameAsHot: r.results.filter((x) => hotIds.has(x.id)).length, translated: r.translatedQuery, warn: r.queryWarning || null, more: r.more }));
    } catch (e) { console.log(src, JSON.stringify(q), 'error', e.code || e.message); }
  }
}
