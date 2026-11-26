// 诊断 7：同一个词连搜几次，看 0 条是偶发还是页面本身（只打印状态和标记）
import { createAdultGifService } from './adult-gif-service.js';
const svc = createAdultGifService({ translator: null });
const PH = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', accept: 'text/html', cookie: 'age_verified=1; accessAgeDisclaimerPH=1; platform=pc', referer: 'https://www.pornhub.com/' };
for (const q of ['pussy', 'kissing', 'pussy', 'asian', 'pussy']) {
  const r = await fetch(`https://www.pornhub.com/gifs/search?search=${q}&page=1`, { headers: PH }); const h = await r.text();
  const s = await svc.search(q, 30, 0, 'trending', 'ph').catch((e) => ({ results: [], error: e.code || e.message }));
  console.log('ph', q, JSON.stringify({ status: r.status, len: h.length, noResults: /No Results Found/i.test(h), gifsSearch: /\bgifsSearch\b/.test(h), showing: (/Showing\s+\d+\s*-\s*\d+\s+of\s+[\d,]+/i.exec(h) || [''])[0], mp4: (h.match(/data-mp4="/g) || []).length, service: s.results.length, error: s.error || null,
    noResultsContext: /No Results Found/i.test(h) ? h.slice(Math.max(0, h.search(/No Results Found/i) - 120), h.search(/No Results Found/i) + 40).replace(/\s+/g, ' ').replace(/<[^>]+>/g, '<>') : '' }));
}
