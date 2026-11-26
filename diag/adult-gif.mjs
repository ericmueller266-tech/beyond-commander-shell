// 诊断：18禁 GIF 搜索（RedGIFs / Pornhub）在真实接口上返回什么。只打印数量、标签名和页面结构，不下载、不打印媒体
const H = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', accept: 'application/json', referer: 'https://www.redgifs.com/' };
const API = 'https://api.redgifs.com/v2';
const out = (...a) => console.log(...a);
try {
  const t = await fetch(API + '/auth/temporary', { headers: H }); const tok = await t.json(); out('auth', t.status, typeof tok.token);
  const auth = { ...H, authorization: 'Bearer ' + tok.token };
  const j = async (p) => { const r = await fetch(API + p, { headers: auth }); let d = null; try { d = await r.json(); } catch {} return { status: r.status, d }; };
  const trending = await j('/gifs/search?type=g&count=30&page=1&order=trending');
  const ids = new Set((trending.d?.gifs || []).map((g) => g.id));
  out('trending', trending.status, ids.size, trending.d?.total);
  for (const tags of ['blowjob', 'Blowjob', 'big tits', 'Big Tits', 'kissing', 'Kissing', 'lingerie', 'Lingerie', 'asian', 'Asian', 'tease', 'Tease', 'zzzqqqxx']) {
    const r = await j('/gifs/search?' + new URLSearchParams({ type: 'g', count: '30', page: '1', order: 'trending', tags }));
    const gifs = r.d?.gifs || [];
    out(JSON.stringify({ tags, status: r.status, n: gifs.length, total: r.d?.total, pages: r.d?.pages, sameAsTrending: gifs.filter((g) => ids.has(g.id)).length,
      haveTag: gifs.filter((g) => (g.tags || []).some((x) => x.toLowerCase() === tags.toLowerCase())).length, firstTags: (gifs[0]?.tags || []).slice(0, 5) }));
  }
  for (const q of ['blowjob', 'Blowjob']) { const r = await j('/gifs/search?' + new URLSearchParams({ search_text: q, order: 'trending', count: '30', page: '1', type: 'g' })); out('search_text', q, r.status, (r.d?.gifs || []).length, r.d?.total, (r.d?.gifs || []).filter((g) => ids.has(g.id)).length); }
  for (const q of ['blowjob', 'big tits', 'kiss', 'lingeri']) { const r = await j('/search/suggest?query=' + encodeURIComponent(q)); out('suggest', q, r.status, JSON.stringify(r.d).slice(0, 300)); }
  for (const p of ['https://api.redgifs.com/v1/tags', 'https://api.redgifs.com/v2/tags']) {
    const r = await fetch(p, { headers: auth }); let d = null; try { d = await r.json(); } catch {}
    const list = d?.tags || (Array.isArray(d) ? d : []); out('tags list', p, r.status, list.length, JSON.stringify(list.slice(0, 4)));
  }
} catch (e) { out('redgifs error', e.message); }
const PH = { 'user-agent': H['user-agent'], accept: 'text/html', cookie: 'age_verified=1; accessAgeDisclaimerPH=1; platform=pc', referer: 'https://www.pornhub.com/' };
for (const [name, u, term] of [['search', 'https://www.pornhub.com/gifs/search?search=blowjob&page=1', 'blow'], ['search-nonsense', 'https://www.pornhub.com/gifs/search?search=zzzqqqxx&page=1', 'zzzqqq'], ['popular', 'https://www.pornhub.com/gifs?page=1', '']]) {
  try {
    const r = await fetch(u, { headers: PH, redirect: 'follow' }); const html = await r.text();
    const sections = {}; let lastUl = '(none)';
    const re = /<ul[^>]*\sid="([^"]+)"|data-mp4="/g; let m;
    while ((m = re.exec(html))) { if (m[1]) lastUl = m[1]; else sections[lastUl] = (sections[lastUl] || 0) + 1; }
    const titles = [...html.matchAll(/data-gif-title="([^"]{1,200})"|alt="([^"]{1,200})"/g)].map((x) => x[1] || x[2]);
    out(JSON.stringify({ name, status: r.status, finalUrl: r.url, len: html.length, mp4: (html.match(/data-mp4="/g) || []).length, mp4BySection: sections,
      titlesWithTerm: term ? titles.filter((t) => t.toLowerCase().includes(term)).length : null, titles: titles.length,
      noResultMarkers: ['noResults', 'no-results', 'No results', 'did not match', 'Showing 0'].filter((k) => html.includes(k)) }));
    out('  headings', JSON.stringify([...html.matchAll(/<h[12][^>]*>([\s\S]{0,160}?)<\/h[12]>/g)].map((x) => x[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 10)));
    out('  counters', JSON.stringify([...html.matchAll(/(Showing[^<]{0,80}|[0-9,]+ (?:results|GIFs)[^<]{0,40})/g)].map((x) => x[1].trim()).slice(0, 5)));
  } catch (e) { out(name, 'error', e.message); }
}
