// 诊断 5：Pornhub 搜索页上每条动图在页面里的位置：在结果计数前 / 后、属于哪个列表（只打印位置和列表名）
const PH = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', accept: 'text/html', cookie: 'age_verified=1; accessAgeDisclaimerPH=1; platform=pc', referer: 'https://www.pornhub.com/' };
for (const q of ['kissing', 'blowjob', 'lingerie']) {
  const r = await fetch(`https://www.pornhub.com/gifs/search?search=${q}&page=1`, { headers: PH }); const h = await r.text();
  const showAt = h.search(/Showing\s+\d+\s*-\s*\d+\s+of/i), relatedAt = h.indexOf('Searches Related'), resultsHeadAt = h.indexOf('Most Relevant');
  const rows = []; const re = /data-mp4="/g; let m;
  while ((m = re.exec(h))) {
    const ul = h.lastIndexOf('<ul', m.index), ulTag = ul >= 0 ? h.slice(ul, h.indexOf('>', ul) + 1).replace(/\s+/g, ' ').slice(0, 120) : '';
    const sec = [...h.slice(Math.max(0, m.index - 20000), m.index).matchAll(/<(?:div|section)[^>]*\s(?:id|class)="([^"]{1,60})"/g)].map((x) => x[1]).filter((x) => /gif|result|search|related|popular|recommend|trend|list|wrap|container/i.test(x)).slice(-2);
    rows.push({ at: m.index, afterCounter: showAt >= 0 && m.index > showAt, afterRelated: relatedAt >= 0 && m.index > relatedAt, ul: ulTag, sec });
  }
  const groups = {}; for (const x of rows) { const k = JSON.stringify([x.ul, x.sec, x.afterCounter, x.afterRelated]); groups[k] = (groups[k] || 0) + 1; }
  console.log('ph', q, JSON.stringify({ status: r.status, showing: (/Showing\s+\d+\s*-\s*\d+\s+of\s+[\d,]+/i.exec(h) || [''])[0], showAt, resultsHeadAt, relatedAt, total: rows.length,
    firstAt: rows[0]?.at, lastAt: rows.at(-1)?.at }));
  for (const [k, n] of Object.entries(groups)) console.log('  ', n, k);
}
