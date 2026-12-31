function createWorkspaceScope({ $, el, nm, openOrSelect }) {
  const SWEEP_MS = 6000, NS = 'http://www.w3.org/2000/svg', C = 220, CONTACT_R = 168;   // 刻度盘 440×440，目标点在半径 168 以内
  const sv = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  const unit = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };   // 0..1，同一个窗口每次都一样
  const polar = (deg, r) => [C + r * Math.sin(deg * Math.PI / 180), C - r * Math.cos(deg * Math.PI / 180)];
  const arcPath = (a, b, r, back = false) => { const [x1, y1] = polar(back ? b : a, r), [x2, y2] = polar(back ? a : b, r); return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} ${back ? 0 : 1} ${x2.toFixed(1)} ${y2.toFixed(1)}`; };
  let scopeSig = '', scopeIntro = true, pingRaf = 0, blips = new Map(), sectorLabels = [];
  const scopeNum = n => (n > 9999 ? '9999+' : String(n));
  function scopeSectors(s) {
    const groups = s.groups || [], inCustom = w => w.group && groups.some(g => g.id === w.group);
    return [
      { name: '谷歌分身', items: s.workspaces.filter(w => w.type === 'chrome' && !inCustom(w)) },
      { name: 'ADS 环境', items: s.workspaces.filter(w => w.type === 'ads' && !inCustom(w)) },
      { name: '比特环境', items: s.workspaces.filter(w => w.type === 'bit' && !inCustom(w)) },
      { name: 'Signal', items: s.workspaces.filter(w => (w.type === 'signalDesktop' || w.type === 'signal') && !inCustom(w)) },
      ...groups.map(g => ({ name: g.name, items: s.workspaces.filter(w => w.group === g.id) })),
      { name: '外部窗口', items: s.external.map(x => ({ ...x, state: 'open', tabId: x.id })) },
    ].filter(x => x.items.length);
  }
  const blipRank = w => w.unread > 0 ? 0 : w.state === 'open' ? 1 : w.state === 'starting' ? 2 : 3;
  // 刻度盘不变的部分（距离圈、十字、刻线）只画一次
  function scopeStatic() {
    const g = sv('g', { class: 'static' });
    for (const r of [42, 84, 126, CONTACT_R]) g.append(sv('circle', { class: 'ring', cx: C, cy: C, r }));
    g.append(sv('path', { class: 'cross', d: `M${C} ${C - CONTACT_R}V${C + CONTACT_R}M${C - CONTACT_R} ${C}H${C + CONTACT_R}` }));
    for (let a = 0; a < 360; a += 5) { const [x1, y1] = polar(a, 172), [x2, y2] = polar(a, a % 30 ? 177 : 183); g.append(sv('line', { class: 'tick' + (a % 30 ? '' : ' major'), x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1) })); }
    return g;
  }
  function renderScope(s, menuFor) {
    const sectors = scopeSectors(s), count = sectors.reduce((a, x) => a + x.items.length, 0);
    // 只有“哪些窗口、在哪组、什么状态”变了才重新排位置；未读数变了只改数字（消息进来时不重画整个声呐）
    const sig = JSON.stringify(sectors.map(x => [x.name, x.items.map(w => [w.key || w.id, blipRank(w)])]));
    const bezel = $('scopeBezel');
    if (!bezel.firstChild) bezel.append(sv('defs'), scopeStatic(), sv('g', { class: 'sectors' }));
    if (sig !== scopeSig) {
      scopeSig = sig;
      const defs = bezel.firstChild, layer = bezel.lastChild, parts = [], paths = [], placed = [];
      sectorLabels = [];
      // 分组扇区：外圈一段黄铜弧 + 刻在上面的组名；这组有未读就变红并写上未读数
      const gap = sectors.length > 1 ? 7 : 0, free = 360 - gap * sectors.length, weight = x => Math.max(x.items.length, 1.4), sum = sectors.reduce((a, x) => a + weight(x), 0);
      let at = gap / 2;
      sectors.forEach((sec, si) => {
        const span = free * weight(sec) / sum, a = at, b = at + span; at = b + gap;
        const arc = span < 359 ? sv('path', { class: 'arc', d: arcPath(a + .8, b - .8, 190) }) : null;
        if (arc) parts.push(arc);
        const mid = (a + b) / 2, bottom = mid > 95 && mid < 265, id = 'sec-' + si;
        paths.push(sv('path', { id, d: arcPath(a, b, bottom ? 208 : 197, bottom) }));
        const num = sv('tspan', { class: 'c' }), text = sv('text', {}, sv('textPath', { href: '#' + id, startOffset: '50%', 'text-anchor': 'middle' }, sec.name.length > 8 ? sec.name.slice(0, 7) + '…' : sec.name, num));
        parts.push(text); sectorLabels.push({ sec: si, arc, text, num });
        // 目标点：组内按急迫程度排，有未读的靠近圆心
        const items = sec.items.slice().sort((p, q) => blipRank(p) - blipRank(q));
        const m = Math.min(4, span * .15), step = (span - 2 * m) / items.length;
        items.forEach((w, k) => {
          const id = w.key || w.id, u = unit(id), rk = blipRank(w), r0 = [.36, .62, .62, .86][rk], jitter = rk === 3 ? .06 : .09;
          const deg = a + m + step * (k + .5) + (u - .5) * step * .36, r = (r0 + (unit('r' + id) - .5) * 2 * jitter) * CONTACT_R / C;
          placed.push({ id, deg: ((deg % 360) + 360) % 360, x: r * Math.sin(deg * Math.PI / 180), y: -r * Math.cos(deg * Math.PI / 180), cls: ['hot', 'live', 'wait', 'off'][rk] });
        });
      });
      defs.replaceChildren(...paths); layer.replaceChildren(...parts);
      blips = new Map();
      $('contacts').replaceChildren(...placed.map((c, i) => {
        const b = el('button', { class: 'blip ' + c.cls + (c.x < -.05 ? ' l' : ''), tabindex: '-1', 'data-a': (c.deg / 360).toFixed(4) }, el('i', { class: 'b-ping' }), el('i', { class: 'b-dot' }), el('span', { class: 'b-tag' }));
        b.style.setProperty('--x', c.x.toFixed(4)); b.style.setProperty('--y', c.y.toFixed(4)); b.style.setProperty('--i', String(i));
        blips.set(c.id, { b, tag: b.lastChild, n: null, key: '' });
        return b;
      }));
      if (scopeIntro) { scopeIntro = false; $('scope').classList.add('intro'); setTimeout(() => $('scope').classList.remove('intro'), 2200); countUp($('homeTitle').querySelector('.n')); }
    }
    // 数字、名字、点击目标：每次都对一下，没变就不碰页面
    const all = sectors.flatMap(x => x.items), top5 = new Set(all.filter(w => w.unread > 0).sort((a, b) => b.unread - a.unread).slice(0, 5));
    for (const w of all) {
      const v = blips.get(w.key || w.id); if (!v) continue;
      const n = w.unread || 0, key = [nm(w), n, top5.has(w), w.state].join('|');
      v.b.onclick = () => openOrSelect(w); v.b.oncontextmenu = menuFor(w);
      if (key === v.key) continue;
      v.key = key;
      v.b.setAttribute('aria-label', `${nm(w)}${n ? `，${n} 条未读` : w.state === 'open' ? '，运行中' : ''}`);
      v.tag.replaceChildren(nm(w), n ? el('em', { text: scopeNum(n) }) : '');
      if (top5.has(w)) { if (!v.n) { v.n = el('span', { class: 'b-n' }); v.b.insertBefore(v.n, v.tag); } v.n.textContent = scopeNum(n); }
      else if (v.n) { v.n.remove(); v.n = null; }
    }
    for (const L of sectorLabels) {
      const unread = sectors[L.sec].items.reduce((a, w) => a + (w.unread || 0), 0), txt = unread ? ' ' + scopeNum(unread) : '';
      if (L.num.textContent !== txt) L.num.textContent = txt;
      const hot = unread > 0;
      if (L.text.classList.contains('hot') !== hot) { L.text.classList.toggle('hot', hot); L.arc?.classList.toggle('hot', hot); }
    }
    $('scope').setAttribute('aria-label', `声呐：${count} 个窗口${top5.size ? '，有未读的在内圈' : ''}`);
    alignPings();
  }
  function countUp(node) {
    const to = Number(node?.textContent);
    if (!node || !(to > 0) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now(), ms = 900;
    const step = now => {
      if (!node.isConnected || node.textContent.endsWith('+')) return;
      const k = Math.min(1, (now - t0) / ms), v = Math.round(to * (1 - Math.pow(1 - k, 3)));
      node.textContent = String(v);
      if (k < 1) requestAnimationFrame(step); else node.textContent = String(to);
    };
    node.textContent = '0'; requestAnimationFrame(step);
  }
  // 目标点“亮一下”的时刻对齐扫描线：扫到哪个角度，哪个点亮（首页每次重新显示，动画都会从头开始，所以每次都对一下）
  function alignPings() {
    if (pingRaf) return;
    pingRaf = requestAnimationFrame(() => {
      pingRaf = 0;
      const sweep = document.querySelector('#scope .sweep')?.getAnimations?.()[0];
      if (!sweep) return;
      const t = Number(sweep.currentTime) || 0;
      for (const b of $('contacts').children) {
        const local = ((t - Number(b.dataset.a) * SWEEP_MS) % SWEEP_MS + SWEEP_MS) % SWEEP_MS;
        for (const an of b.getAnimations({ subtree: true })) if (an.animationName === 'afterglow' || an.animationName === 'ping') an.currentTime = local;
      }
    });
  }
  return renderScope;
}
