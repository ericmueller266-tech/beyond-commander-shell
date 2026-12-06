'use strict';
const $ = id => document.getElementById(id);
const api = window.bt;
let S = null;

// Native Chromium windows and the Electron shell have separate focus owners.
function bindWorkspaceFocus(doc, api, state) {
  const command = 'button, [role="button"], [role="tab"], [role="menuitem"]';
  const toolbar = '.titlebar button, .navrow button';
  const fields = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  let owner = 'shell', lastShellIntent = 0;
  const notify = action => {
    const s = state();
    if (s?.activeId != null && !s.locked) api.inputOwner(action, s.activeId, s.layoutEpoch, Date.now());
  };
  function claim(action) {
    owner = 'shell'; lastShellIntent = Date.now(); notify(action);
  }
  doc.addEventListener('pointerdown', e => {
    if (e.button === 0 && e.target.closest(toolbar)) return;
    claim(e.target.closest(fields) ? 'edit' : 'shell');
  }, true);
  doc.defaultView.addEventListener('focus', () => {
    if (owner === 'page') notify('page');
  });
  doc.addEventListener('focusin', e => {
    if (e.target.closest(fields)) claim('edit');
    else if (e.target.closest('.modal-root, .lock, .cm')) claim('shell');
    else if (owner === 'page' && e.target.closest(command)) {
      e.target.blur(); notify('page');
    }
  }, true);
  doc.addEventListener('focusout', e => {
    if (e.target.closest(fields) && !e.relatedTarget?.closest(fields)) notify('endEdit');
  }, true);
  doc.addEventListener('mousedown', e => {
    if (e.button !== 0 || !e.target.closest(toolbar)) return;
    // Keep click, drag, and Tab navigation. Do not park the keyboard on a
    // momentary title-bar button after a mouse click.
    e.preventDefault();
    const previous = doc.activeElement;
    if (previous?.closest(command)) previous.blur();
  }, true);
  doc.addEventListener('click', e => {
    if (owner === 'page' && e.isTrusted && e.detail === 0 && e.target.closest(command)) {
      e.preventDefault(); e.stopImmediatePropagation(); notify('page');
    }
  }, true);
  doc.addEventListener('click', e => {
    if (e.detail > 0 && e.target.closest('#wMax')) notify('toolbar');
  });
  doc.addEventListener('keydown', e => {
    if (e.key === 'Tab') { claim('shell'); return; }
    if (owner === 'page' && e.target === doc.body && !e.repeat) notify('page');
    if (owner === 'page' && e.target.closest(command) && !e.target.closest(fields)) {
      // A packet delivered to an old shell control must not operate it.
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) notify('page');
    }
  }, true);
  doc.addEventListener('keyup', e => {
    if (owner === 'page' && e.target.closest(command) && !e.target.closest(fields)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  api.on('pagePointer', message => {
    const s = state();
    if (doc.getElementById('modalRoot')?.hidden === false) return;
    if (!s || s.locked || s.activeId !== message.tabId || s.layoutEpoch !== message.epoch || message.at < lastShellIntent) return;
    owner = 'page';
    const old = doc.activeElement;
    if (old?.closest(command + ', ' + fields)) old.blur();
  });
  const selectionChanged = s => {
    if (s?.layoutEpoch < state()?.layoutEpoch) return;
    if (s?.locked || s?.activeId !== state()?.activeId || s?.layoutEpoch !== state()?.layoutEpoch) owner = 'shell';
  };
  api.on('state', selectionChanged);
  api.on('selection', selectionChanged);
}
bindWorkspaceFocus(document, api, () => S);

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
}
const svg = (...paths) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  for (const d of paths) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); }
  return s;
};
const I = {
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
  close: ['M12 3v8', 'M7.5 6.5a7 7 0 1 0 9 0'],
  trash: ['M5 7h14', 'M10 7V5h4v2', 'M7 7l1 13h8l1-13'],
  remove: ['M6 12h12'],
  back: ['M9 14L4 9l5-5', 'M4 9h11a5 5 0 0 1 0 10h-3'],
  gear: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
  chev: ['M6 9l6 6 6-6'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  go: ['M7 17L17 7', 'M8 7h9v9'],
  rename: ['M4 7V5h16v2', 'M12 5v14', 'M9 19h6'],
  image: ['M4 5h16v14H4z', 'M4 15l4-4 4 4 3-3 5 5', 'M15.5 9.5h.01'],
  folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  data: ['M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  up: ['M12 19V5', 'M6 11l6-6 6 6'],
  down: ['M12 5v14', 'M6 13l6 6 6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
};
// 类型：颜色、标签
const KIND = {
  chrome: { c: 'var(--chrome)', c2: 'var(--chrome-2)', soft: 'var(--chrome-soft)', label: '谷歌 Chrome' },
  ads: { c: 'var(--ads)', c2: 'var(--ads-2)', soft: 'var(--ads-soft)', label: 'AdsPower' },
  bit: { c: 'var(--bit)', c2: 'var(--bit-2)', soft: 'var(--bit-soft)', label: '比特浏览器' },
  capture: { c: 'var(--ext)', c2: 'var(--ext-2)', soft: 'var(--ext-soft)', label: '外部窗口' },
  adsui: { c: 'var(--ads)', c2: 'var(--ads-2)', soft: 'var(--ads-soft)', label: 'AdsPower 客户端' },
};
const LOCAL_NOTE = '本机 IP，无指纹隔离';
function paint(node, type) { const k = KIND[type] || KIND.capture; node.style.setProperty('--c', k.c); node.style.setProperty('--c-2', k.c2); node.style.setProperty('--c-soft', k.soft); return node; }
const badgeText = n => (n > 99 ? '99+' : String(n));
// 工作区图标：自定义的（图片 / 颜色 + 文字或表情）优先，否则用类型色 + 名称首字
const isEmoji = t => /\p{Extended_Pictographic}/u.test(t || '');
function flag(type, name, state, unread = 0, icon = null) {
  if (type === 'signal' && !icon) icon = { img: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAK00lEQVR4AdWaBY8kORKF8yfsL7gdhmZm7mNmZmZmZmZmZuYTj1jHLTy+W94VL4knHb78KvdVRoWya7CrZiw9RdgRtt8LO7Nqpro46LZ2v3xo+T7p6av3sY+t3Cf9bPXeaW/l3uV1VT8LK/dOxhgxcpZ37W0LW/lhzC2uxrZ6n7yFYAmtBEqoh3nf53mwxtK2fY01r2jRmw/L13ByS7vpdi90eReh1i78AlHdkOu4TdyMK1U4gnvECxrzxYiIczUW12AvbtjQC1FdzZdBBpJLO6U50dgoSDCKAJSL3zLX1Nf66je27NyIwarWi22nPCNy/Un39QOIVfPr4oCYLxv88rqB3Yblndw5dUgt7qQMICErEfR9jnwvSP32dTSu/BAP69zD6eUHKn5xyz7GZgj04tpJJxdvGd8uTeLwl3ZMcfNFFJQf0Zm7a46Hve2gnvevscHCNhvJyhc8WWwyxmI85sZ1oli/VhxnjJhA4eB6WcVXC+8F4SLaCNxqfE7TixFJb4V+BdJawO+FH9eN8+F8+U5em2xVkI3C+0KkTPM1p+9aylMMaA4x9cUvFPrSb8LcZvm2RjSg8oYfEIsQhakv4hITx2JuRDJszO03j/fWRX/Gs8D8VhTMWG2rAhlW/vxmMmKgIUws5ee/3PLDHl+vdettOd91d+42/H/9OzOPHHK1dtxTfGSV0x+bF/jpML+ZD81vlbdDXEBce1/E8GVLw249MOUvfs26Yj/yKevk3HJPASgEvgpAjBwasV/9LueHPs7Yy7pFdnsBFURjOghxAWhB0/lf/Y10XWexjdKw+0Nxcpv8nQel/N0f5Z72l72cX/2mlGMRZZmDTw65vqkQrB8PQkVRMYi38Z7fSGfOS/zMeno6YiRKBFWQ2Qry/Ti5YHajFsOpAm4AfcXI336QdQQ996Wpgyc+k6L17kn8C1/Nxg3hNtDnRhHTWloPW3PwB+Kt/Pyyc159Tl9i6sW1gdtY8SCeU+e0yEEYhBlXnxiC9msI/eVvrXMLKDRzH/wY6xQIn/nf/aFp78BLPnD8FOfw1svbj83la4r92vRa/lgnWUIB/npvH8uYFkeori0i6BOvbpN9+FN6B1xYo1Bvf6+41IVQ8XhfsAfr14eBXxp9Xwxi4q8cPtn2PX0qRHK9qLGBTa+VxpigTf0YhEQaoow9/hmJ/iU3rTkXivDnv2Zx9PwcT/H2BehzC3j2K2TABITLBz6mOOBKiujWA+pNPvQJxi5v4yYhlj1UBB45xgJPwTzXUJS3t775Z9aaRZhEX9DCysFu3N94ZrunRPzzX7F8UI214aWbwN7TNTdruMMN/ipM4M/YWrq999lfTVsSyoLA9Q2oIFWuYSEB5GM5+YNu7AEXboIOAbQdmu97DQDNhdr4on1N4qdWuwnmfaDJ1bjp5HnWyXvgoywPqrEnXJ/1ovoFy2OIQDiGwxNfQYUh7+OF2uRKuo4gwlQEWYHFBYmlAPiM4Q+qsRecOHl9wqzfD54cWgtvd6ACmgva6cV8SIM9WKltgFUT7Re/se4zyfhb30N/sI1Hgb0/9+WGC9yAuAL128AnX8EPECQhGGiC7yuu8VtuzTROX/2BN04ePpy8+uIYdcjGcT75irGl8m0uCMz3sRPLzQI8d/ocJvflr6c/nAYXOP7xL00/aAGhAMxhzDJf/IqJlfQzBNbJSsAiHJQG8AGnzvVDOH0eh2E19oYvXOB0/0eId4ev4ctqHOhQxxbLnxcTS2lP4tykNhiT2ZC+NuH6D6uxNxw8T39Ywn6a0N75BNAi40uVXbKQZF3Q/8c/c/7Hv3L3t7thNzhMLhvFAEFDXxjaC00Q6kJY9uP0NXbnXfULh/6jn5KGrZ9r73l5HfK56iYdWF+kgsEIEuTHIujq4T/jBcO/AXCAix5FfAHh8qUhxvkWmAUGvT/mYiSPLSZTAfCvlALATwUQV2mBJ+gRzzigAKMLJACJVIKsR3PV6HP9ht14DOHZ4VUBP/JGV5smilGMzqfrxhaaIL6S8CkQwAe33FLfAMb4CWvYDQ6AlzMQbywcvY260F6MzpV7SqqBT5Kz86XJbxYHFGS4H4NwGws8pYexIBhffUN7MbqYfjYy3wgnCetFY4X7PDTl933E8ktfW/d/9qs81C9CcIALnOCGFon0mkbQ48coHF+EqgkfG1FCZQGLaBIxFYVxvfj4+skY/WG1F7/a4AQXGlzE2WSJqwheH+CfAcXpOXvaiALnCV44NH6gZCH6w7j+cOHU1ZfgHszpIHWIjdbj0+nhnX8O0zk9l4xkQX0tIh98+ouWaVjysINub3ibwUlceBSdhv56pAntBY234WkGmuS+4OTZlI8dfox8+BNsKKe/+xDLN9+SadwE8TOsfEBu1HdqtryuUDsxU3789Gxpp2YJdhOstjUUZxzo2uPzLA6yIRw+FJ4CcPriKkT+gvTx34CF2tHJs1suAWu9k1QEw3ZP/A9/yp3+N747uALwtkccRZAF4npypjnIIFoxkNFc+FYFbydAwsmZTjLWYgUZVxEA/t//MRjxPO9w4ndEnfz8Vg8/8xy76OghhiZiXP/QTkzb25UMal+iOzDFXvjK+rd+fH5/G0R7zwcNDpXg5rnn5sEBUbJAByjhXgeWT74iNn4u4haQ1MW0fIQ3C4gA4p/8nIO9/uxFsf3J07h1jHm+J6ZdAQB+Y404Go+M1W//1luA6BPTyWqrBRpAgsb3bnI+9XlRbYh9/Tt8TBm5WEhfcOMly6nXwvhtrxHPu4fiSzRxcdbBKYbvwQu/VbxuQTXpdhbUojWajbj+tJ/8ItO3T37OjCI8+dnGj6rKh7D6WfN++kujQP1OmxzWYg6EK6HGLcMnRnGJeRjcVIDjU/ilqXCOO7Hr9j19tSPjZ19eL6TFDJ+F6JtO/LVvgaTGEWz4kK9OyDjBjiDy+SlbJAC/5XGtyUUcceb7fegzl3UAxfRr+FzGsV6wjyt2aLQ8v78rPjqRzlQLmIqgDQGkdVpcUU5Ep6q/4tAVdo1ryy1QsbDAPEEsOeS6xh4UQHMkyonsgTlfcfKvK863cU2Ojpe3x8UErn/b9eUvOYjzwyWWYpB70y3Nm/zYZDIKRoEYZx4+lv3IUQF5vKrbEkV5VOuVVq3Z02+s5vV58fV7FJisxSHuN+NP2SDIowDJekPD9uTJUhwVRgVQUzGYRw65Ye/oO0ik+tq/6aOluJh2eDx9TIsJ9GWPTmAbUAD5LuZg2IhqndKwbXPCerZfXDHWAho7MnH27cWltGrjr7G5ICHaTOP4kXDog5DT3tdcvx+xuC+++m22wteLS288DmkPAuDIeOksqIkLriChHwsW0Z4bRUcwDhfgc+BcXM6mm8BGWLeRtwGeVITmSATWtL6LxTnkyrbnwLU4iMbzVG3aQyDiEsfxfT/CJFo+1q3BZ/3Hi4NsvFH5iGSzw2OeHH2IRD/CsOcLA9rL27gvnOBWDKLxmXpoNF1XkTE2d+QMgYwp1iZKcwT6Yazxw5gEAxWEL25wKgbd+GpJITzJ+hqqjy8xlwcSDQ6N6NSH2Kg83xcgE8XSr+CsCmK5/YSJ64SVr7j1CL92JL09/sXn0AuhGyHiFUkLRZAfCyQgNBbuyhYem/6P8drRs1+nGBLuCuIFMgZMNuSB63izs2ZxNTZuBj9AcHKHRtLPKkF7iPKiAWPE7jVS/qzK+xi3aRAvtv8DZGfiZtagWO4AAAAASUVORK5CYII=' };
  const initial = Array.from(String(name || '?').trim())[0] || '?';
  const text = icon && icon.text ? icon.text : initial.toUpperCase();
  const f = el('span', { class: 'flag' + (icon ? ' custom' : '') + (icon && isEmoji(icon.text) ? ' emoji' : '') + (icon && icon.img ? ' img' : ''), 'aria-hidden': 'true' },
    icon && icon.img ? el('img', { src: icon.img, alt: '' }) : el('span', { class: 'l', text }));
  if (icon && icon.bg) f.style.setProperty('--ibg', icon.bg);
  else if (icon && !icon.img && !isEmoji(icon.text)) f.style.setProperty('--ibg', 'linear-gradient(140deg, var(--c-2), var(--c))');
  const mark = unread > 0 ? el('span', { class: 'badge', text: badgeText(unread) })
    : state === 'open' ? el('span', { class: 'state' }) : state === 'starting' ? el('span', { class: 'state starting' }) : null;
  if (mark) f.append(mark);
  return paint(f, type);
}
function countPill(n) { return n > 0 ? el('span', { class: 'ws-count', title: `${n} 条未读`, text: badgeText(n) }) : null; }

// ---------- 显示区位置 → 主进程（被嵌入的浏览器铺满这里）
const host = $('host');
let rectTimer = 0;
let reportedEpoch, reportedActive;
function reportHostRect() {
  reportedEpoch = S?.layoutEpoch; reportedActive = S?.activeId ?? null;
  const r = host.getBoundingClientRect();
  api.hostRect({ x:r.left, y:r.top, w:r.width, h:r.height, radius:parseFloat(getComputedStyle(host).borderTopLeftRadius)||0, epoch:S?.layoutEpoch, activeId:S?.activeId ?? null });
}
function sendRect() {
  cancelAnimationFrame(rectTimer);
  rectTimer = requestAnimationFrame(reportHostRect);
}
new ResizeObserver(sendRect).observe(host);
window.addEventListener('resize', sendRect);

// ---------- 渲染
// 显示的名字：自己起的名字优先（Chrome 分身的真名是文件夹名，删除等操作仍然用真名）
const nm = w => (w && (w.alias || w.name)) || '';
const matches = (q, ...parts) => !q || parts.join(' ').toLowerCase().includes(q);
// 有浏览器显示着时，指挥舱不要自己的顶栏：浏览器的标签栏顶到最上面，就是整个窗口的顶栏
function mergedTop(s) {
  if (s.activeId == null || s.navMode) return false;   // R42：用自己的顶栏时，指挥舱顶栏照常显示
  const w = (s.workspaces || []).find(x => x.tabId === s.activeId), x = (s.external || []).find(e => e.id === s.activeId);
  const type = w ? w.type : x ? x.type : '';
  return type === 'chrome' || type === 'ads' || type === 'bit' || type === 'capture';
}
// 侧栏只在显示的内容真的变了才重建（以前每次状态推送——包括切换窗口、来一条新消息——都整表拆掉重建）。
// 只是换了选中的窗口：原地改一下高亮。
let listSig = '', listQuery = null, nowSig = '', activeRow = null;
// Reuse account rows while the user narrows and clears the same search.
const searchRows = new Map();
const iconSig = i => i ? [i.bg || '', i.text || '', i.img ? i.img.length + ':' + i.img.slice(-32) : ''].join('|') : '';
function markActive(list, activeId) {
  if (activeRow && Number(activeRow.dataset.tab) === activeId) return;
  activeRow?.classList.remove('active');
  activeRow = Number.isSafeInteger(activeId) ? list.querySelector('.ws[data-tab="' + activeId + '"]') : null;
  activeRow?.classList.add('active');
}
let lockedId, seenUnread = new Map();
// 侧栏总览仪表：总未读、在线数 / 总数、三路连接灯
let deckSig = '';
// 这台电脑和哪些浏览器有关：连上了、装了、或者列表里已经有它的环境。
// 用户群体里有的只用谷歌、有的用 ADS、有的用比特：不相关的分组、选项、状态灯都不显示（免得像是出了故障）。
function relevance(s) {
  const e = s?.engines || {}, ws = s?.workspaces || [];
  const ads = !!(e.ads || e.adsInstalled || ws.some(w => w.type === 'ads'));
  const bit = !!(e.bit || e.bitInstalled || ws.some(w => w.type === 'bit'));
  const chrome = !!(e.chrome || ws.some(w => w.type === 'chrome')) || (!ads && !bit);   // 什么都没检测到时至少显示谷歌（保底）
  return { chrome, ads, bit };
}
function signalState(e) { return e.signalHealth || { ready: false, label: '检测中' }; }
function renderDeck(s, e) {
  paintClientButton(s);
  const all = [...s.workspaces, ...s.external];
  const unread = all.reduce((a, w) => a + (w.unread || 0), 0), open = s.workspaces.filter(w => w.state === 'open').length + s.external.length;
  const rel = relevance(s);
  const sig = [unread, open, all.length, !!e.chrome, !!e.ads, !!e.bit, signalState(e).label, signalState(e).ready, rel.chrome, rel.ads, rel.bit].join();
  if (sig === deckSig) return;
  deckSig = sig;
  const u = $('dkUnread');
  u.classList.toggle('zero', !unread);
  u.querySelector('b').textContent = unread > 99999 ? '99999+' : String(unread);
  const bc = $('brandCount'); bc.hidden = !unread; bc.textContent = badgeText(unread); bc.title = `${unread} 条未读，点这里回首页看`;   // R28：总未读放在标志旁边
  $('dkLive').querySelector('b').textContent = String(open);
  $('dkLiveText').textContent = `在线 · 共 ${all.length}`;
  $('dkGauge').setAttribute('stroke-dasharray', `${all.length ? Math.round(open / all.length * 100) : 0} 100`);
  // 三个灯：谷歌 Chrome / 指纹浏览器（ADS、比特，用哪个算哪个）/ Signal；和这个用户无关的灯不显示
  const leds = $('dkEng').querySelectorAll('.leds i');
  const fpOk = (!rel.ads || !!e.ads) && (!rel.bit || !!e.bit);
  const shown = [rel.chrome, rel.ads || rel.bit, true], ok = [e.chrome, fpOk, signalState(e).ready];
  leds.forEach((i, k) => { i.hidden = !shown[k]; i.classList.toggle('ok', !!ok[k]); });
  const lines = [rel.chrome ? `谷歌 Chrome：${e.chrome ? '已找到' : '未找到'}` : null, rel.ads ? `AdsPower：${e.ads ? '已连接' : '未连接'}` : null,
    rel.bit ? `比特浏览器：${e.bit ? '已连接' : '未连接'}` : null, `Signal：${signalState(e).label}`].filter(Boolean);
  $('dkEng').title = lines.join('\n');
}
// ---------- R24 锁屏：6 位 PIN。锁着时主进程把浏览器全藏起来，这里盖一层锁屏
// 6 个格子：其实是一个透明的输入框盖在上面（点哪都能输、能粘贴），格子只负责显示圆点
function pinBoxes(onFull, label = 'PIN', small = false) {
  const input = el('input', { class: 'pin-input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', 'aria-label': label, spellcheck: 'false' });
  const cells = Array.from({ length: 6 }, () => el('i'));
  const node = el('label', { class: 'pin' + (small ? ' pin-sm' : '') }, input, ...cells);
  const paint = () => {
    const n = input.value.length, focused = document.activeElement === input;
    cells.forEach((c, i) => { c.classList.toggle('on', i < n); c.classList.toggle('cur', focused && i === Math.min(n, 5)); });
  };
  input.addEventListener('input', () => {
    const v = input.value.replace(/\D/g, '').slice(0, 6);
    if (v !== input.value) input.value = v;
    paint();
    if (v.length === 6) onFull?.(v);
  });
  input.addEventListener('focus', paint); input.addEventListener('blur', paint);
  return { node, input, get value() { return input.value; }, clear() { input.value = ''; paint(); }, focus() { input.focus(); paint(); }, shake() { node.classList.remove('shake'); void node.offsetWidth; node.classList.add('shake'); } };
}
let lockShown = false, lockWaitTimer = 0, lockQuitArmed = 0;
const lockPin = pinBoxes(pin => tryUnlock(pin), '解锁 PIN');
$('lockPin').append(lockPin.node);
function lockReset() {
  clearInterval(lockWaitTimer); lockWaitTimer = 0; lockQuitArmed = 0;
  lockPin.input.disabled = false; lockPin.clear();
  $('lockErr').textContent = ''; $('lockSub').textContent = '输入 6 位 PIN 解锁';
  $('lockHelp').hidden = true; $('lockPin').hidden = false; $('lockForgot').hidden = false;
}
function renderLock(s) {
  const on = !!s.locked;
  document.body.classList.toggle('locked', on);
  if (on === lockShown) return;
  lockShown = on;
  $('lock').hidden = !on;
  if (on) { menuClose?.(null); lockReset(); setTimeout(() => { if (lockShown) lockPin.focus(); }, 30); }
  else lockReset();
}
async function tryUnlock(pin) {
  const r = await api.unlock(pin);
  if (r?.ok) return;                                   // 主进程推状态过来时锁屏就收起
  lockPin.clear(); lockPin.shake();
  if (r?.wait) {
    let left = r.wait; lockPin.input.disabled = true;
    const tick = () => { $('lockErr').textContent = `输错太多次了，${left} 秒后再试。`; if (left-- <= 0) { clearInterval(lockWaitTimer); lockWaitTimer = 0; lockPin.input.disabled = false; $('lockErr').textContent = ''; lockPin.focus(); } };
    clearInterval(lockWaitTimer); tick(); lockWaitTimer = setInterval(tick, 1000);
  } else {
    $('lockErr').textContent = r && r.left != null ? `PIN 不对，还能再试 ${r.left} 次。` : 'PIN 不对。';
    lockPin.focus();
  }
}
$('lock').addEventListener('mousedown', ev => { if (!ev.target.closest('button, .lock-help')) setTimeout(() => lockPin.focus(), 0); });
window.addEventListener('focus', () => { if (lockShown && !lockPin.input.disabled) lockPin.focus(); });
$('lockMin').onclick = () => api.win('min');
$('lockMax').onclick = () => api.win('max');
// 锁屏上的 ×：点两下才退出（防误点）
$('lockClose').onclick = () => {
  if (Date.now() < lockQuitArmed) { api.quit(); return; }
  lockQuitArmed = Date.now() + 3000; $('lockSub').textContent = '再点一次 × 退出指挥舱';
  setTimeout(() => { if (Date.now() >= lockQuitArmed && lockShown && $('lockSub').textContent.startsWith('再点一次')) $('lockSub').textContent = '输入 6 位 PIN 解锁'; }, 3100);
};
$('lockForgot').onclick = () => { $('lockHelp').hidden = false; $('lockPin').hidden = true; $('lockForgot').hidden = true; $('lockErr').textContent = ''; $('lockSub').textContent = '忘记 PIN'; };
$('lockHelpBack').onclick = () => { lockReset(); lockPin.focus(); };
$('lockQuit').onclick = () => api.quit();

// 设置 / 修改 / 关闭锁屏 PIN
async function lockDialog(mode) {
  const err = el('p', { class: 'lock-dlg-err', role: 'alert' });
  const cur = mode !== 'set' ? pinBoxes(() => (nw ? nw.focus() : submit()), '现在的 PIN', true) : null;
  const nw = mode !== 'off' ? pinBoxes(() => again.focus(), '新 PIN', true) : null;
  const again = mode !== 'off' ? pinBoxes(() => submit(), '再输一次新 PIN', true) : null;
  const field = (label, p) => el('div', { class: 'pin-field' }, el('span', { text: label }), p.node);
  let busy = false;
  async function submit() {
    if (busy) return;
    if (cur && cur.value.length !== 6) { err.textContent = '先输入现在的 PIN。'; cur.focus(); return; }
    if (nw && nw.value.length !== 6) { err.textContent = '新 PIN 要 6 位数字。'; nw.focus(); return; }
    if (nw && nw.value !== again.value) { err.textContent = '两次输入的新 PIN 不一样。'; again.clear(); again.shake(); again.focus(); return; }
    busy = true;
    const r = mode === 'off' ? await api.clearLock(cur.value) : await api.setLockPin(nw.value, cur ? cur.value : '');
    busy = false;
    if (r?.ok) { closeModal(true); status(mode === 'off' ? '已关闭锁屏。' : mode === 'set' ? '锁屏 PIN 已设置。点左下角的锁可以马上锁上。' : '锁屏 PIN 已修改。', 'ok'); return; }
    err.textContent = r?.error || '没有成功，再试一次。';
    if (cur) { cur.clear(); cur.shake(); cur.focus(); }
  }
  const title = mode === 'set' ? '设置锁屏 PIN' : mode === 'change' ? '修改锁屏 PIN' : '关闭锁屏';
  const intro = mode === 'set' ? '设一个 6 位数字的 PIN。之后启动指挥舱要先输 PIN；离开电脑一会儿、电脑锁屏或睡眠时也会自动锁上。锁着时所有浏览器窗口都藏起来。'
    : mode === 'change' ? '先输现在的 PIN，再设新的。' : '输入现在的 PIN，关闭后启动和离开电脑时都不再锁。';
  const p = openModal(title, [el('p', { text: intro }), cur && field('现在的 PIN', cur), nw && field('新 PIN', nw), again && field('再输一次', again), err].filter(Boolean),
    [btn('取消', () => closeModal(null)), btn(mode === 'off' ? '关闭锁屏' : '保存', submit, mode === 'off' ? 'danger' : 'primary')]);
  setTimeout(() => (cur || nw).focus(), 40);
  return p;
}
$('btnLock').onclick = () => { if (S?.lock?.on) api.lockNow(); else lockDialog('set'); };

function render(s, selectionOnly = false) {
  if (S && s.layoutEpoch < S.layoutEpoch) return;
  // R58：体检按钮上的小圆点（最近 10 分钟有需要注意的异常时亮）
  if (s.health) { const b = $('btnHealth'); if (b) { b.dataset.level = s.health.level || 'ok'; b.title = s.health.n ? '指挥舱体检：最近 10 分钟有 ' + s.health.n + ' 个地方要注意' : '指挥舱体检（输入法不对时按 Ctrl+Alt+D 记下那一刻）'; } }
  if (!selectionOnly) {
    const muted=new Set(s.mutedBrowsers || []);
    s={...s,workspaces:s.workspaces.map(w=>muted.has(w.key)
      ? {...w,muted:true,actualUnread:w.actualUnread ?? w.unread ?? 0,unread:0} : w)};
  }
  const previousTheme = S?.theme;
  if (S?.activeId !== s.activeId || !s.navMode || s.locked) {
    if (navEditing) $('navAddr').blur();
    if (pinDrag) endPinDrag(false);
  }
  S = s;
  renderLock(s);
  maybeNotice(s);
  if (s.locked) { navViews.clear(); navState = null; }
  else {
    if (!selectionOnly) {
      const live = new Set([...s.workspaces.map(w => w.tabId), ...s.external.map(w => w.id)]);
      for (const id of navViews.keys()) if (!live.has(id)) navViews.delete(id);
    }
    navState = navViews.get(s.activeId) || null;
  }
  const merged = mergedTop(s);
  // 顶部横带只在浏览器显示着时跟它的标签栏同色；首页、AdsPower 客户端用指挥舱自己的颜色。高度保留，切回首页时横带不跳
  if (!merged || previousTheme !== s.theme) for (const k of ['--frame-color', '--frame-ink']) document.body.style.removeProperty(k);
  document.body.classList.toggle('merged', merged);
  document.body.classList.toggle('navmode', !!s.navMode);
  // R47：切到浏览器、顶栏数据还没到时：两排先占好位置（按钮先灰着），数据到了再填，界面不跳
  if (navState && navState.tabId === s.activeId) renderNav(navState); else navPlaceholder(!!s.navMode);
  const e = s.engines;
  renderRest(s, e);  // Report the new host rectangle before rebuilding a long sidebar.
  renderSidebar(s, selectionOnly);
  if (s.activeId !== lockedId) {
    lockedId = s.activeId;
    const a = activeRow;
    if (a) { a.classList.add('locking'); setTimeout(() => a.classList.remove('locking'), 320); }
  }
  if (!selectionOnly) { renderDeck(s, e); checkPendingIcon(s); }
}
function renderSidebar(s, sameData = false) {
  const list = $('list'), q = $('search').value.trim().toLowerCase();
  const sig = sameData ? listSig : JSON.stringify([s.theme, [...collapsed], s.sidebarOrder, s.groups, s.workspaces.map(w => ({ ...w, actualUnread:undefined, icon: iconSig(w.icon) })), s.external]);
  if (sidebarDrag || (sig === listSig && q === listQuery)) {
    markActive(list, s.activeId);
    return;
  }
  if (sig !== listSig) searchRows.clear();
  const focused = document.activeElement;
  let restoreFocus = '';
  if (!s.locked && $('modalRoot').hidden && list.contains(focused)) {
    if (focused.dataset.workspace) restoreFocus = '[data-workspace="' + CSS.escape(focused.dataset.workspace) + '"]';
    else if (focused.dataset.tab) restoreFocus = '.ws[data-tab="' + CSS.escape(focused.dataset.tab) + '"]';
    else if (focused.matches('.group-head')) restoreFocus = '[data-section="' + CSS.escape(focused.parentElement.dataset.section) + '"] > .group-head';
  }
  const next = document.createDocumentFragment();
  buildList(s, q, next);
  list.replaceChildren(next);
  if (restoreFocus) (list.querySelector(restoreFocus) || $('search')).focus({preventScroll:true});
  activeRow = list.querySelector('.ws.active');
  listSig = sig;
  listQuery = q;
  seenUnread = new Map(s.workspaces.map(w => [w.key, w.unread || 0]));
}
function buildList(s, q, list) {
  const groups = s.groups || [], buckets = new Map(groups.map(g => [g.id, []]));
  const loose = [];
  for (const w of s.workspaces) (buckets.get(w.group) || loose).push(w);
  const match = w => matches(q, nm(w), w.name, w.note, w.serial, w.seq, w.remark);
  function workspaceRow(w) {
    let node = searchRows.get(w.key);
    if (!node) { node = row(w); searchRows.set(w.key, node); }
    else {
      node.classList.toggle('active', w.state === 'open' && w.tabId === s.activeId);
      node.classList.remove('fresh');
    }
    return node;
  }
  const sorted = (items, id) => SidebarOrder.ordered(items, s.sidebarOrder?.[id], w => w.key);
  const sumUnread = items => items.reduce((a,w)=>a + (w.unread || 0),0);
  // 自定义分组（谷歌、ADS 都能放；收起来也照样显示未读数）
  for (const g of groups) {
    const items = buckets.get(g.id);
    const shown = q ? items.filter(match) : items;
    if (q && !shown.length) continue;
    const sec = group('g:' + g.id, g.name, shown.length, sumUnread(shown), { custom: g });
    if (!items.length) sec.append(el('p', { class: 'group-empty', text: '把左侧的窗口拖到这里，或者右键窗口 → 移到分组。' }));
    if (!sec.classList.contains('collapsed')) for (const w of sorted(shown, 'g:' + g.id)) sec.append(workspaceRow(w));
    list.append(sec);
  }


  if (s.sidebarOrder?.sections?.length) {
    list.append(...SidebarOrder.ordered([...list.children],s.sidebarOrder.sections,sec=>sec.dataset.section));
  }
  // R55：没分组的窗口单独成一组“未分组”，固定在最下面（可以收起，收起来也显示未读数）；
  // 组里面仍按谷歌 / ADS / 比特排，拖动排序、拖进别的分组都和以前一样。
  const visibleLoose = q ? loose.filter(match) : loose;
  const looseShown = ['chrome','ads','bit','signal'].map(type => [type, sorted(visibleLoose.filter(w=>w.type===type),type)]).filter(([,rows]) => rows.length);
  if (looseShown.length) {
    const box = group('ungrouped', groups.length ? '未分组' : '全部窗口', visibleLoose.length, sumUnread(visibleLoose), { fixed: true });
    if (!box.classList.contains('collapsed')) for (const [type, rows] of looseShown) {
      const sec=group(type,'',0,0,{flat:true,accept:type});
      for (const w of rows) sec.append(workspaceRow(w));
      box.append(sec);
    }
    list.append(box);
  }
  for (const x of s.external.filter(x=>matches(q,x.name))) list.append(extRow(x));
  if (!q) list.append(el('button', { class: 'add-group', onclick: () => newGroup() }, svg('M12 5v14M5 12h14'), '新建分组'));
  else if (!list.childElementCount) list.append(el('p', { class:'group-empty', role:'status', text:'没有匹配的账号或窗口' }),
    el('button', {class:'add-group', onclick:clearWorkspaceSearch}, '清除搜索'));
}
function renderRest(s, e) {
  // Signal
  $('signalRow').classList.toggle('on', signalState(e).ready);
  $('sigState').textContent = signalState(e).label;
  $('signalRow').title = '在设置中打开 Signal 账号管理 · ' + signalState(e).label;

  // 标题栏：当前窗口
  const cur = s.workspaces.find(w => w.tabId != null && w.tabId === s.activeId) || s.external.find(x => x.id === s.activeId);
  const now = $('now');
  const nsig = JSON.stringify(cur ? [cur.type, nm(cur), cur.unread || 0, cur.serial || '', iconSig(cur.icon)] : null);
  if (nsig !== nowSig) { nowSig = nsig; now.replaceChildren();
  if (cur) {
    const type = cur.type;
    // append(null) 会把 “null” 当文字插进去：没有的项先过滤掉
    now.append(...[flag(type, nm(cur), 'open', 0, cur.icon), el('span', { class: 'nm', text: nm(cur) }), cur.unread ? el('span', { class: 'now-unread', text: badgeText(cur.unread) + ' 条未读' }) : null,
      type === 'chrome' ? el('span', { class: 'pill local', text: LOCAL_NOTE }) : type === 'ads' ? el('span', { class: 'pill ads', text: 'AdsPower' + (cur.serial ? ' 编号 ' + cur.serial : '') }) : type === 'bit' ? el('span', { class: 'pill bit', text: '比特浏览器' + (cur.seq ? ' 编号 ' + cur.seq : '') }) : (KIND[type]?.label || '外部窗口') !== nm(cur) ? el('span', { class: 'pill ext', text: KIND[type]?.label || '外部窗口' }) : null].filter(Boolean));
  } else now.append(el('span', { class: 'nm', text: '首页' }));
  }

  // AdsPower 客户端窗口有最小宽度：切到它时自动收起侧栏，切走时恢复
  const curType = cur ? cur.type : null;
  if (curType !== lastType) { if (curType === 'adsui') setRail(true, true); else if (lastType === 'adsui' && railAuto) setRail(false); lastType = curType; }

  applyTheme(s.theme);
  const showing = s.activeId != null;
  $('home').hidden = showing;
  host.classList.toggle('busy', showing);
  // 浏览器已经露出来了：撤掉垫在下面的“窗口载入中”（点进网页、最小化再还原时浏览器换窗口的那一两帧，不再闪出加载动画）
  host.classList.toggle('shown', showing && s.shownId != null && s.shownId === s.activeId);
  if (!showing) renderHome(s);
  // 点了别的窗口（布局编号变了）：马上报位置，浏览器等着它才显示；只是未读数之类变了：下一帧再报，不在这里强制排版
  if (s.layoutEpoch !== reportedEpoch || (s.activeId ?? null) !== reportedActive) reportHostRect(); else sendRect();
}

// 分组可以折叠（记在本机，下次打开还是折叠的）
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const collapsed = new Set(store.get('cmd:collapsed', []));
function group(id, title, count, unread, opts = {}) {
  const searching = !!$('search').value.trim(), shut = !opts.flat && collapsed.has(id) && !searching;   // 搜索时全部展开
  const sec = el(opts.flat ? 'div' : 'section', { 'data-section': id, class: (opts.flat ? 'flat-accounts' : 'group') + (shut ? ' collapsed' : '') + (opts.custom ? ' custom' : '') });
  const head = opts.flat ? null : el('button', { class: 'group-head', 'aria-expanded': String(!shut), title: (shut ? '展开' : '收起') + (opts.fixed ? '' : '（拖动分组标题可以调整顺序，或右键 → 上移 / 下移分组）'), draggable: opts.fixed ? null : 'true',
    ondragstart: ev => { if (opts.fixed) return ev.preventDefault(); startSidebarDrag(ev, 'section', id); }, ondragend: endSidebarDrag,
    onclick: () => { collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id); store.set('cmd:collapsed', [...collapsed]); renderSidebar(S); },
    oncontextmenu: ev => { ev.preventDefault(); if (!opts.fixed) groupMenu(id, opts.custom); } },
    svg(...I.chev), el('span', { class: 'gname', text: title }), el('span', { class: 'count', text: String(count) }),
    unread > 0 ? el('span', { class: 'group-unread', title: `${unread} 条未读`, text: badgeText(unread) }) : null);
  if (head) sec.append(head);
  function target(ev) {
    if (!sidebarDrag) return null;
    const { kind, key } = sidebarDrag;
    if (kind === 'section') {
      if (opts.flat || opts.fixed || key === id) return null;
      return { bucket: 'sections', node: head, anchor: id, edge: dropEdge(ev, head) };
    }
    const type = key.split(':')[0];
    if (!opts.custom && opts.accept !== type) return null;
    const row = ev.target.closest?.('[data-workspace]');
    if (row?.dataset.workspace === key) return null;
    return row
      ? { bucket: id, node: row, anchor: row.dataset.workspace, edge: dropEdge(ev, row) }
      : { bucket: id, node: sec, anchor: null, edge: 'end' };
  }
  sec.addEventListener('dragover', ev => {
    if (ev.defaultPrevented) return;   // R55：里面的小节（未分组里的谷歌 / ADS / 比特）已经处理了
    const dest = target(ev);
    markDrop(dest);
    if (dest) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; }
  });
  sec.addEventListener('dragleave', ev => { if (!sec.contains(ev.relatedTarget)) markDrop(null); });
  sec.addEventListener('drop', ev => {
    if (ev.defaultPrevented) return;
    const dest = target(ev), source = sidebarDrag?.key;
    if (dest) { ev.preventDefault(); moveInSidebar(dest.bucket, source, dest.anchor, dest.edge); }
    endSidebarDrag();
  });
  return sec;
}
let sidebarDrag = null, dropMark = null;
function dropEdge(ev, node) {
  const rect = node.getBoundingClientRect();
  return ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}
function markDrop(dest) {
  if (dropMark?.node === dest?.node && dropMark?.edge === dest?.edge) return;
  if (dropMark) delete dropMark.node.dataset.dropEdge;
  dropMark = dest;
  if (dest) dest.node.dataset.dropEdge = dest.edge;
}
function startSidebarDrag(ev, kind, key) {
  sidebarDrag = { kind, key, node: ev.currentTarget };
  ev.currentTarget.classList.add('dragging');
  ev.dataTransfer.effectAllowed = 'move';
  ev.dataTransfer.setData('text/plain', key);
}
function endSidebarDrag() {
  if (!sidebarDrag) return;
  sidebarDrag.node.classList.remove('dragging');
  sidebarDrag = null;
  markDrop(null);
  if (S) render(S);
}
async function moveInSidebar(bucket, key, anchor, edge) {
  try { await api.moveSidebar(bucket, key, anchor, edge); }
  catch (e) { status('排序未保存：' + e.message, 'warn'); }
}
async function newGroup(moveKey) {
  const f = field('分组名称', '', '比如：不常用、欧洲客户、展会线索');
  const err = el('div', { class: 'err' });
  const ok = () => { const v = f.input.value.trim(); if (!v) { err.textContent = '请填写分组名称'; return; } if ((S.groups || []).some(g => g.name === v)) { err.textContent = `已经有叫「${v}」的分组了`; return; } closeModal(v); };
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const name = await openModal('新建分组', [f.node, el('p', { class: 'hint', text: '谷歌分身和 ADS 环境都能放进去。不常用的分组可以收起来，收起来时仍然显示未读数。' }), err],
    [btn('取消', () => closeModal(null)), btn('新建', ok, 'primary')]);
  if (!name) return;
  const id = await api.addGroup(name);
  if (id && moveKey) await api.setGroup(moveKey, id);
  if (id) status(`已新建分组「${name}」。` + (moveKey ? '' : '把窗口拖进去，或者右键窗口 → 移到分组。'), 'ok');
}
async function groupMenu(section, g) {
  const list = SidebarOrder.ordered((S.groups || []).map(g => 'g:' + g.id), S.sidebarOrder?.sections, id => id);
  const i = list.indexOf(section);
  const items = [{ id: 'up', icon: I.up, label: '上移分组', enabled: i > 0 }, { id: 'down', icon: I.down, label: '下移分组', enabled: i >= 0 && i < list.length - 1 }];
  if (g) items.push({ sep: true }, { id: 'rename', icon: I.edit, label: '重命名…' }, { id: 'del', icon: I.trash, label: '删除分组…', danger: true });
  const id = await ctxMenu(items);
  if (id === 'rename') {
    const f = field('分组名称', g.name);
    f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
    const v = await openModal('重命名分组', [f.node], [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
    if (v) await api.renameGroup(g.id, v);
  } else if (id === 'up' || id === 'down') moveInSidebar('sections', section, list[i + (id === 'up' ? -1 : 1)], id === 'up' ? 'before' : 'after');
  else if (id === 'del') {
    const ok = await confirmBox(`删除分组「${g.name}」？`, [el('p', { text: '只删除这个分组。里面的窗口会显示在未分组的账号列表中，窗口和资料都不受影响。' })], '删除分组', true);
    if (ok) await api.delGroup(g.id);
  }
}
// 主题：浅色 / 深色，存在指挥舱的设置里（重启不会变回去），本机再缓存一份，启动时不闪
let themeShown = '';
function applyTheme(t) {
  t = t === 'dark' ? 'dark' : 'light';
  if (t === themeShown && document.documentElement.dataset.theme === t) return;   // 每次刷新都重写一遍本机缓存、重建图标没必要
  themeShown = t;
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  try { localStorage.setItem('cmd:theme', t); } catch {}
  $('btnTheme').title = $('btnTheme').ariaLabel = t === 'dark' ? '切到浅色' : '切到深色';
  $('btnTheme').replaceChildren(t === 'dark' ? svg('M12 4V2.5M12 21.5V20M4 12H2.5M21.5 12H20M6.3 6.3l-1-1M18.7 18.7l-1-1M6.3 17.7l-1 1M18.7 5.3l-1 1', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z') : svg('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'));
}
let lastType = null, railAuto = false;
function setRail(on, auto = false) {
  document.body.classList.toggle('rail', on); railAuto = on && auto;
  $('btnRail').title = on ? '展开侧栏' : '收起侧栏'; $('btnRail').setAttribute('aria-label', $('btnRail').title);
  sendRect();
}
function row(w) {
  const open = w.state === 'open', starting = w.state === 'starting';
  // 第二行只放能帮你认出它的：谷歌分身标“本机 IP”（完整说明在悬停提示和标题栏里），ADS 环境放编号，再加备注
  const sub = w.type === 'chrome'
    ? [el('span', { class: 'pill local', text: w.ordinary ? '普通 Chrome' : '本机 IP', title: w.ordinary ? '独立资料 · 浏览器原生顶栏' : LOCAL_NOTE }), w.note ? el('span', { class: 'note', text: w.note }) : null]
    : w.type === 'bit'
    ? [el('span', { class: 'pill bit', text: '#' + (w.seq || '-'), title: '比特浏览器编号 ' + (w.seq || '-') }), (w.note || w.remark) ? el('span', { class: 'note', text: w.note || w.remark }) : null]
    : [el('span', { class: 'pill ads', text: '#' + (w.serial || '-'), title: 'AdsPower 编号 ' + (w.serial || '-') }), w.note ? el('span', { class: 'note', text: w.note }) : null];
  const patchLabels = {offline:'补丁未启用', partial:'页面补丁未就绪'};   // R59：“待确认”多半是补丁后台在休眠，不在侧栏挂标签了，体检里能看到
  const patchLabel = patchLabels[w.patchHealth];
  if (open && patchLabel) sub.unshift(el('span', {class:'pill', text:patchLabel, title:patchLabel}));
  if (w.restored) sub.push(el('span', { class: 'note', text: '上次会话，点击启动' }));
  // 行上不再放按钮（容易误点）：编辑备注、改代理指纹、关闭、删除 都在右键菜单里
  const go = () => { if (open) api.select(w.tabId); else if (!starting) api.openWs(w.key); };
  const fresh = (w.unread || 0) > (seenUnread.get(w.key) ?? (w.unread || 0)) ? ' fresh' : '';
  return paint(el('div', { class: `ws ${open ? 'open' : starting ? 'starting' : 'closed'}${w.unread > 0 ? ' hot' : ''}${fresh}${open && w.tabId === S.activeId ? ' active' : ''}`, role: 'button', tabindex: '0', 'data-tab': open ? String(w.tabId) : null,
    oncontextmenu: ev => { ev.preventDefault(); wsMenu(w); },
    'data-workspace': w.key, draggable: 'true', ondragstart: ev => startSidebarDrag(ev, 'account', w.key), ondragend: endSidebarDrag,
    title: nm(w) + (w.unread ? `（${w.unread} 条未读）` : '') + (open ? '' : starting ? '（正在打开…）' : w.restored ? '（上次会话，点击启动）' : '（点击打开）'), onclick: go, onkeydown: ev => { if (ev.target === ev.currentTarget && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); go(); } } },
    flag(w.type, nm(w), w.state, w.unread || 0, w.icon), el('div', { class: 'ws-text' }, el('span', { class: 'ws-name', text: nm(w) }), el('span', { class: 'ws-sub' }, sub)), countPill(w.unread || 0)), w.type);
}
function extRow(x) {
  return paint(el('div', { class: `ws open${x.unread > 0 ? ' hot' : ''}${x.id === S.activeId ? ' active' : ''}`, role: 'button', tabindex: '0', 'data-tab': String(x.id), title: x.name, onclick: () => api.select(x.id),
    oncontextmenu: ev => { ev.preventDefault(); extMenu(x); },
    onkeydown: ev => { if (ev.target === ev.currentTarget && ev.key === 'Enter') api.select(x.id); } },
    flag(x.type, x.name, 'open', x.unread || 0), el('div', { class: 'ws-text' }, el('span', { class: 'ws-name', text: x.name }), el('span', { class: 'ws-sub' }, el('span', { class: 'pill ext', text: KIND[x.type]?.label || '外部窗口' }))), countPill(x.unread || 0)), x.type);
}

// R49：AdsPower、比特浏览器自己的程序图标（主进程从装在电脑上的程序里取）；取不到就还是字母
let APP_ICONS = null, appIconsLoading = null;
function loadAppIcons() {
  if (APP_ICONS || appIconsLoading || !api.appIcons) return appIconsLoading || Promise.resolve(APP_ICONS);
  appIconsLoading = api.appIcons().then(v => { APP_ICONS = v || {}; appIconsLoading = null; return APP_ICONS; }, () => { appIconsLoading = null; return null; });
  return appIconsLoading;
}
function choiceIcon(type) {
  if (type === 'chrome') return typeof CHROME_ICON !== 'undefined' ? { img: CHROME_ICON } : null;
  const img = APP_ICONS && APP_ICONS[type];
  return img ? { img } : null;
}
function choiceButtons(onPick) {
  const e = S?.engines || {};
  const choice = (type, name, title, sub, pillText, pillCls, enabled, value) => paint(el('button', { class: 'choice' + (/New$/.test(value) ? ' is-new' : value === 'chrome' ? '' : ' is-add'), disabled: !enabled, onclick: () => onPick(value) },
    (() => { const f = flag(type, name, 'closed', 0, choiceIcon(type)); if (type !== 'chrome') f.append(el('span', { class: 'choice-mark', 'aria-hidden': 'true' }, svg(...(/New$/.test(value) ? ['M12 6v12', 'M6 12h12'] : ['M5 12h11', 'M12 7l5 5-5 5'])))); return f; })(), el('span', {}, el('b', { text: title }), el('small', { text: enabled ? sub : (type === 'chrome' ? '没检测到谷歌 Chrome。' : type === 'bit' ? '比特浏览器没连上，先打开比特浏览器。' : 'AdsPower 没连上，先打开 AdsPower 客户端。') }),
      el('span', { class: 'pill ' + pillCls, text: pillText }))), type);
  const rel = relevance(S), missing = [!rel.chrome && '谷歌 Chrome', !rel.ads && 'AdsPower', !rel.bit && '比特浏览器'].filter(Boolean);
  return [
    ...(rel.chrome ? [choice('chrome', 'G', '谷歌 Chrome 分身', '使用独立的 Chrome 资料目录，与日常浏览器分开。', LOCAL_NOTE, 'local', !!e.chrome, 'chrome')] : []),
    // 装了就能选（没开会自动启动）；没装的不列出来
    ...(rel.ads ? [
      // R49：只留“添加已有”（新建环境在 AdsPower / 比特浏览器里做）
      choice('ads', 'A', '添加 ADS 环境', '选择 AdsPower 里已有的环境，支持一次添加多个。', '指纹、代理由 AdsPower 管理', 'ads', !!(e.ads || e.adsInstalled), 'ads')] : []),
    ...(rel.bit ? [
      choice('bit', 'B', '添加比特环境', '选择比特浏览器里已有的环境，支持一次添加多个。', '指纹、代理由比特浏览器管理', 'bit', true, 'bit')] : []),
    missing.length ? el('p', { class: 'choices-hint', text: `没检测到 ${missing.join('、')}。装好后点＋时会自动检测，这里就会出现对应的选项（也可以在设置里点“重新检测”）。` }) : null,
  ].filter(Boolean);
}
const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
// 首页：先看哪里有人在等你回复（按未读数从多到少），再是全部窗口。添加窗口的三个选项只在还没有窗口时摊开。
function tickClock() {
  const d = new Date(), p2 = n => String(n).padStart(2, '0');
  $('today').replaceChildren(el('span', { text: `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}` }), el('b', { text: `${p2(d.getHours())}:${p2(d.getMinutes())}` }));
}
setInterval(() => { if (!$('home').hidden) tickClock(); }, 15000);
// R55：首页“全部窗口”里每个打开的浏览器窗口后面标出后台运行方式：保持活跃 / 自动省电 / 深度静默，
// 正在省电或已静默时再加“中”字样。右键窗口 → 后台运行 可以改。
function bgTag(w) {
  if (!['chrome', 'ads', 'bit', 'signal'].includes(w.type) || S?.bgSaver === false || S?.bgSaverReady === false) return null;
  const mode = S?.bgModes?.[w.key] || 'auto', level = S?.bgLevels?.[w.key] || 'normal';
  const text = mode === 'keep' ? '保持活跃' : mode === 'deep' ? (w.frozen ? '已冻结' : level === 'deep' ? '已静默' : '深度静默') : (level === 'saving' ? '省电中' : '自动省电');
  return el('span', { class: 'bg-tag ' + (mode === 'keep' ? 'keep' : mode === 'deep' ? 'deep' : 'auto') + (level !== 'normal' ? ' now' : ''), text, title: '后台运行方式（右键窗口 → 后台运行 可以改）' });
}
// R56：首页标出“随指挥舱启动”的窗口（右键窗口 → 随指挥舱启动 可以改）
function autoTag(w) {
  if (!S?.autoLaunch?.[w.key]) return null;
  return el('span', { class: 'bg-tag auto-launch', text: '随启动', title: '随指挥舱启动（右键窗口可以改）' });
}
const homeTiles = new Map();
function renderHomeTiles(tiles, s) {
  const grid = $('allTiles');
  if (!tiles.length) {
    homeTiles.clear();
    if (!grid.firstElementChild?.classList.contains('tiles-empty')) grid.replaceChildren(el('p', {class:'tiles-empty', text:'还没有窗口。'}));
    return;
  }
  const keyOf = w => w.key ?? w.id;
  const keys = new Set(tiles.map(keyOf));
  for (const [key, tile] of homeTiles) if (!keys.has(key)) { tile.node.remove(); homeTiles.delete(key); }
  if (grid.firstElementChild?.classList.contains('tiles-empty')) grid.firstElementChild.remove();
  let cursor = grid.firstElementChild;
  for (const w of tiles) {
    const key = keyOf(w);
    let tile = homeTiles.get(key);
    if (!tile) {
      tile = {node:el('button'), fields:[]};
      tile.node.onclick = () => openOrSelect(tile.workspace);
      tile.node.oncontextmenu = ev => { ev.preventDefault(); const item = tile.workspace; item.key ? wsMenu(item) : extMenu(item); };
      homeTiles.set(key,tile);
    }
    tile.workspace = w;
    const on = w.state === 'open', starting = w.state === 'starting';
    const name = nm(w), sub = on ? '运行中' : starting ? '正在打开…' : subText(w);
    const fields = [name, sub, w.state, w.type, w.unread, w.icon?.img, w.icon?.text, w.icon?.bg, !!w.icon, w.frozen,
      s.bgSaver, s.bgSaverReady, s.bgModes?.[w.key], s.bgLevels?.[w.key], s.autoLaunch?.[w.key]];
    if (fields.some((value, i) => value !== tile.fields[i])) {
      tile.fields = fields;
      const button = paint(tile.node,w.type);
      button.className = 'tile ' + (on ? 'open' : starting ? 'starting' : 'closed');
      button.title = name;
      button.replaceChildren(...[flag(w.type,name,w.state,w.unread || 0,w.icon),
        el('span',{class:'t-text'},el('span',{class:'t-name',text:name}),el('span',{class:'t-sub' + (on ? ' on' : ''),text:sub},on ? bgTag(w) : null,autoTag(w))),
        countPill(w.unread || 0)].filter(Boolean));
    }
    if (tile.node !== cursor) grid.insertBefore(tile.node,cursor);
    cursor = tile.node.nextElementSibling;
  }
}
function renderHome(s) {
  tickClock();
  // R54e：右键“关闭此浏览器通知”的窗口，首页的未读总数、“待处理”、“最多的是”都不再算它（以前首页特意把它的未读又加了回来）
  const all = [...s.workspaces, ...s.external.map(x => ({ ...x, state: 'open', tabId: x.id }))];
  const waiting = all.filter(w => (w.unread || 0) > 0).sort((a, b) => b.unread - a.unread);
  const total = waiting.reduce((a, w) => a + w.unread, 0);
  const openN = s.workspaces.filter(w => w.state === 'open').length + s.external.length;
  const menuFor = w => ev => { ev.preventDefault(); w.key ? wsMenu(w) : extMenu(w); };
  const h1 = $('homeTitle'); h1.className = total ? '' : 'clear';
  const exact = n => (n > 99999 ? '99999+' : String(n));   // 首页地方够：写实际数字，不写 99+
  h1.replaceChildren(...(total ? [el('span', { class: 'n', text: exact(total) }), el('span', { class: 'u', text: '条未读消息' })]
    : [el('span', { class: 'u', text: !all.length ? '添加第一个窗口' : openN ? '没有未读消息' : '选一个窗口开始' })]));
  const top = waiting[0];
  $('heroSub').replaceChildren(...(total ? ['来自 ', el('b', { text: String(waiting.length) }), ' 个窗口，最多的是「', el('b', { text: nm(top) }), '」']
    : [!all.length ? `${[relevance(s).chrome && '谷歌分身', relevance(s).ads && 'AdsPower 环境', relevance(s).bit && '比特环境'].filter(Boolean).join('、')}都能收进来，所有消息在这里一眼看完。` : openN ? `${openN} 个窗口在线，暂时没有人在等你回复。` : '点下面任意一个窗口就能打开。']));
  $('heroStats').replaceChildren(...[
    stat(openN, '运行中', openN ? 'live' : ''),
    relevance(s).chrome ? stat(s.workspaces.filter(w => w.type === 'chrome').length, '谷歌分身') : null,
    relevance(s).ads ? stat(s.workspaces.filter(w => w.type === 'ads').length, 'ADS 环境') : null,
    relevance(s).bit ? stat(s.workspaces.filter(w => w.type === 'bit').length, '比特环境') : null,
    s.external.length ? stat(s.external.length, '外部窗口') : null].filter(Boolean));
  renderScope(s, menuFor);
  $('unreadSum').textContent = waiting.length ? String(waiting.length) : '';
  $('unreadList').replaceChildren(...(waiting.length ? waiting.map(w => paint(el('button', { class: 'unread-item', title: `打开「${nm(w)}」`, onclick: () => openOrSelect(w), oncontextmenu: menuFor(w) },
      flag(w.type, nm(w), 'open', 0, w.icon), el('span', { class: 'ui-name' }, el('b', { text: nm(w) }), el('small', { text: subText(w) })),
      signalBar(w.unread, waiting[0].unread), el('span', { class: 'ui-count', title: `${w.unread} 条未读`, text: exact(w.unread) }), svg('M9 5.5l6.5 6.5L9 18.5')), w.type))
    : [el('div', { class: 'all-clear' }, svg(...I.check), el('span', { text: openN ? '开着的窗口都没有未读消息。' : '还没有打开的窗口，在下面点一个就能打开。' }))]));
  const order = { open: 0, starting: 1, closed: 2 };
  const tiles = all.slice().sort((a, b) => (order[a.state] ?? 2) - (order[b.state] ?? 2) || a.name.localeCompare(b.name, 'zh'));
  $('allSum').textContent = all.length ? String(all.length) : '';
  renderHomeTiles(tiles, s);
  // 还一个窗口都没有：只摊开“从这里开始”的三个选项，其它空的区块先不显示
  $('homeStart').hidden = all.length > 0;
  for (const id of ['secUnread', 'secAll', 'heroStats']) $(id).hidden = !all.length;
  if (!all.length && !APP_ICONS) loadAppIcons().then(v => { if (v && S) renderHome(S); });
  if (!all.length) $('homeChoices').replaceChildren(...choiceButtons(v => v === 'chrome' ? newChrome() : v === 'adsNew' ? newAds() : v === 'bitNew' ? newBit() : v === 'bit' ? addBit() : addAds()));
  const e = s.engines;
  const eng = (name, ok, text, stateLabel) => el('span', { class: 'engine' + (ok ? ' ok' : ''), title: name + '：' + text }, el('i'), el('b', { text: name }), stateLabel || !ok ? el('span', { text: stateLabel || '未连接' }) : null);
  const rel = relevance(s);
  $('engines').replaceChildren(
    ...(rel.chrome ? [eng('谷歌 Chrome', e.chrome, e.chrome ? '已找到' : '没找到，装好后在设置里点“重新检测”')] : []),
    ...(rel.ads ? [eng('AdsPower', e.ads, e.ads ? '已连接，随指挥舱启动和退出' : '没连上，点 ADS 环境会自动启动；或打开并登录后在设置里点“重新检测”')] : []),
    ...(rel.bit ? [eng('比特浏览器', e.bit, e.bit ? '已连接，随指挥舱启动和退出' : '没连上，点比特环境会自动启动；或打开并登录后在设置里点“重新检测”')] : []),
    hyChip(e.hy),
    el('button', { class: 'engine engine-btn' + (signalState(e).ready ? ' ok' : ''), type: 'button', onclick: signalSettings, title: '在设置中打开 Signal 账号管理' },
      el('i'), el('b', { text:'Signal' }), el('span', { text:signalState(e).label })));
}
// R38：腾讯混元本地翻译模型（可选）。点这个标签：没下载 → 问要不要下载；下载中 → 可以取消；下载好了 → 看状态 / 删除
function hyChip(h) {
  h = h || {};
  const state = h.busy ? (h.step || '准备中') + (h.pct ? ' ' + h.pct + '%' : h.mb ? ' ' + h.mb + ' MB' : '') : h.running ? '' : h.starting ? '启动中' : h.needRuntime ? '缺运行库' : h.installed ? '未启动' : '未下载';
  const tip = h.busy ? '正在下载，点一下可以取消' : h.running ? '运行中：翻译设置里选“腾讯混元”就会用它，不走外网。点一下可以删除' : h.error ? h.error : h.installed ? '已下载。点一下查看' : '可选：点一下下载到指挥舱目录（约 1.2 GB）';
  const chip = el('button', { type: 'button', class: 'engine engine-btn' + (h.running ? ' ok' : ''), title: '腾讯混元：' + tip, onclick: () => hyClick(h) }, el('i'), el('b', { text: '腾讯混元' }), state ? el('span', { class: h.busy || h.starting ? 'engine-progress' : '', text: state }) : null);
  return chip;
}
async function hyClick(h) {
  if (h.busy) { if (await confirmBox('取消下载腾讯混元？', [el('p', { text: '已经下载的部分会删掉，下次要重新下载。' })], '取消下载', true)) await bt.hyCancel(); return; }
  if (h.installed && h.needRuntime) {   // R61：缺微软运行库
    const ok = await confirmBox('腾讯混元需要微软运行库', [
      el('p', { text: '这台电脑没装微软 VC++ 运行库，腾讯混元的运行程序启动不了（重新下载模型也没用）。' }),
      el('p', { text: '点“安装”会从微软官网下载安装包（约 25 MB）并安装，Windows 会弹一次管理员确认，请点“是”。装好后自动启动腾讯混元。' })], '安装');
    if (ok) await bt.hyInstallRuntime();
    return;
  }
  if (h.installed) {
    const ok = await confirmBox('腾讯混元翻译模型', [
      el('p', { text: h.running ? '运行中。在翻译设置里把通道选成“腾讯混元”就会用它；翻译在这台电脑上完成，不走外网。' : h.starting ? '正在启动（加载模型要几秒到几十秒）。' : (h.error || '已下载，但没在运行。重启指挥舱会再启动一次。') }),
      el('p', { text: '保存位置：' + (h.dir || 'LocalHY') + '（约 1.2 GB）。不想用了可以删除，以后还能再下载。' })], '删除模型', true);
    if (ok) await bt.hyRemove();
    return;
  }
  const ok = await confirmBox('下载腾讯混元翻译模型？', [
    el('p', { text: '腾讯开源的 Hy-MT2 1.8B 翻译模型，免费，下载后在这台电脑上离线翻译。一个模型支持各语言互译，口语比内置的小引擎自然，但更慢（每句大约 1–3 秒）。' }),
    el('p', { text: '要下载约 1.2 GB（模型 + 运行程序），保存到指挥舱目录下的 LocalHY 文件夹；运行时大约占 1.5 GB 内存。下载快慢看网络，可以随时取消或删除。' }),
    h.error ? el('p', { text: '上次没成功：' + h.error }) : null], '下载');
  if (ok) await bt.hyInstall();
}
const stat = (n, label, cls = '') => el('span', { class: 'stat' + (cls ? ' ' + cls : '') }, el('b', { text: String(n) }), el('span', { text: label }));
// 信号强度：按对数算（128 条和 3 条都看得出长短）
function signalBar(n, max) {
  const i = el('i'); i.style.setProperty('--p', String(Math.max(.04, Math.log1p(n) / Math.log1p(Math.max(1, max)))));
  return el('span', { class: 'ui-bar', 'aria-hidden': 'true' }, i);
}

// ---------- 首页声呐：每个窗口一个目标点。外圈黄铜刻度上刻着分组名；有未读的发红光，运行中的发青光，关着的是暗点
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
const subText = w => w.type === 'chrome' ? (w.note || LOCAL_NOTE) : w.type === 'ads' ? `编号 ${w.serial || '-'}${w.note ? '，' + w.note : ''}` : w.type === 'bit' ? `比特编号 ${w.seq || '-'}${(w.note || w.remark) ? '，' + (w.note || w.remark) : ''}` : (KIND[w.type]?.label || '外部窗口');
function openOrSelect(w) { if (w.state === 'open' && w.tabId != null) api.select(w.tabId); else if (w.state !== 'starting' && w.key) api.openWs(w.key); }

// ---------- 右键菜单（系统菜单：会显示在嵌入的浏览器上面，不用先把浏览器藏起来）
async function wsMenu(w) {
  const bucket = SidebarOrder.sectionOf(w);
  const peers = SidebarOrder.ordered(S.workspaces.filter(other => SidebarOrder.sectionOf(other) === bucket), S.sidebarOrder?.[bucket], other => other.key);
  const index = peers.findIndex(other => other.key === w.key);
  const open = w.state === 'open';
  const items = [
    { id: 'open', icon: I.go, label: open ? '切换到这个窗口' : w.state === 'starting' ? '正在打开…' : '打开', enabled: w.state !== 'starting' },
    open && w.tabId === S.activeId ? { id: 'repairInput', icon: I.edit, label: '恢复聊天输入法' } : null,
    open ? { id: 'close', icon: I.close, label: '关闭窗口…' } : null,
    { sep: true },
    w.type === 'chrome' ? { id: 'chromeMode', icon: I.gear, label: w.ordinary ? '启用全套补丁…' : '兼容选项：手动管理扩展…', enabled: w.state === 'closed' } : null,
    w.type === 'chrome' && w.ordinary ? { id: 'setupPatch', icon: I.gear, label: '手动装翻译补丁…' } : null,
    { id: 'notifications', icon: I.gear, label: w.muted ? '开启此浏览器通知' : '关闭此浏览器通知' },
    // R56：随指挥舱启动（打勾 = 每次打开指挥舱自动把这个窗口也打开）
    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { id: 'autoLaunch', icon: I.gear, label: '随指挥舱启动', checked: !!S.autoLaunch?.[w.key] } : null,
    // R55：后台运行方式。默认切走 15 秒后自动省电（照常收消息）；常用的设“保持活跃”；不急的设“深度静默”
    ['chrome', 'ads', 'bit', 'signal'].includes(w.type) ? { icon: I.gear, label: '后台运行：' + ({ keep: '保持活跃', deep: '深度静默' }[S.bgModes?.[w.key]] || '自动省电'), sub: [
      { id: 'bg:auto', label: '自动省电（切走 15 秒后让出 CPU，照常收消息）', checked: !S.bgModes?.[w.key] },
      { id: 'bg:keep', label: '保持活跃（常用窗口，切走也全速）', checked: S.bgModes?.[w.key] === 'keep' },
      { id: 'bg:deep', label: '深度静默（切走 1 分钟后冻结网页，几乎不占 CPU；不收新消息，切回来马上更新）', checked: S.bgModes?.[w.key] === 'deep' },
    ] } : null,
    { id: 'rename', icon: I.rename, label: '重命名…' },
    { id: 'note', icon: I.edit, label: w.note ? '修改备注…' : '添加备注…' },
    { id: 'icon', icon: I.image, label: '更换图标…' },
    { id: 'up', icon: I.up, label: '上移一位', enabled: index > 0 },
    { id: 'down', icon: I.down, label: '下移一位', enabled: index >= 0 && index < peers.length - 1 },
    { icon: I.folder, label: '移到分组', sub: [
      ...(S.groups || []).map(g => ({ id: 'grp:' + g.id, label: g.name, checked: w.group === g.id })),
      ...((S.groups || []).length ? [{ sep: true }] : []),
      { id: 'grp:new', icon: I.plus, label: '新建分组并移进去…' },
      { id: 'grp:none', label: '移出自定义分组', enabled: !!w.group },
    ] },
    w.type === 'ads' ? { id: 'adsui', icon: I.gear, label: '在 AdsPower 里改代理、指纹' } : null,
    w.type === 'bit' ? { id: 'bitui', icon: I.gear, label: '在比特浏览器里改代理、指纹' } : null,
    open ? { id: 'data', icon: I.data, label: '这个窗口的资料与备份' } : null,
    { sep: true },
    w.type === 'chrome' ? { id: 'del', icon: I.trash, label: '删除分身…', danger: true } : { id: 'remove', icon: I.remove, label: '从列表移除…', danger: true },
  ].filter(Boolean);
  const id = await ctxMenu(items);
  if (id === 'open') openOrSelect(w);
  else if (id === 'notifications') await api.setBrowserNotifications(w.key, !!w.muted);
  else if (id && id.startsWith('bg:')) await api.setBgMode(w.key, id.slice(3));
  else if (id === 'autoLaunch') await api.setAutoLaunch(w.key, !S.autoLaunch?.[w.key]);
  else if (id === 'repairInput') await api.repairChatInput(w.tabId);
  else if (id === 'close') confirmClose(w);
  else if (id === 'chromeMode') {
    const ordinary = !w.ordinary;
    const ok = await confirmBox(ordinary ? '用普通 Chrome 打开这个分身？' : '为这个分身启用全套补丁？',
      [el('p', { text: ordinary ? CHROME_MODE_HELP : '下次打开时由指挥舱自动加载翻译补丁，并恢复跨窗口的客户跟进同步和顶栏联动。' })], '切换');
    if (ok && await api.setOrdinaryChrome(w.key, ordinary)) {
      if (ordinary) await setupChromePatch(w.key); else status('下次打开将自动加载全套补丁。', 'ok');
    }
  }
  else if (id === 'setupPatch') await setupChromePatch(w.key);
  else if (id === 'rename') renameWs(w);
  else if (id === 'note') editNote(w);
  else if (id === 'icon') editIcon(w);
  else if (id === 'up' || id === 'down') moveInSidebar(bucket, w.key, peers[index + (id === 'up' ? -1 : 1)]?.key, id === 'up' ? 'before' : 'after');
  else if (id === 'grp:new') newGroup(w.key);
  else if (id === 'grp:none') api.setGroup(w.key, null);
  else if (id && id.startsWith('grp:')) api.setGroup(w.key, id.slice(4));
  else if (id === 'adsui') { status(`在 AdsPower 里找到编号 ${w.serial || '-'} 的环境，点“编辑”即可改代理和指纹。`); api.adsEditor(); }
  else if (id === 'bitui') { status(`在比特浏览器里找到编号 ${w.seq || '-'} 的环境，点“编辑”即可改代理和指纹。`); api.bitEditor(); }
  else if (id === 'data') { await api.select(w.tabId); api.openDataPage(); }
  else if (id === 'del') confirmDeleteChrome(w);
  else if (id === 'remove') (w.type === 'bit' ? confirmRemoveBit(w) : confirmRemoveAds(w));
}
async function extMenu(x) {
  const id = await ctxMenu([{ id: 'open', icon: I.go, label: '切换到这个窗口' }, { sep: true }, { id: 'back', icon: I.back, label: '放回桌面…', danger: true }]);
  if (id === 'open') api.select(x.id); else if (id === 'back') confirmRelease(x);
}

let msgTimer = 0;
function status(text, kind = 'info') {
  const m = $('msg'); m.textContent = text; m.className = 'msg ' + kind;
  const sm = $('sideMsg'); if (sm) { sm.textContent = text; sm.className = 'side-msg ' + kind; }
  clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.textContent = ''; m.className = 'msg';  const sm2 = $('sideMsg'); if (sm2) sm2.textContent = ''; }, 8000);
}

// ---------- R58 指挥舱体检
const H_LEVEL = { ok: '正常', info: '记录', warn: '注意', bad: '严重' };
const hTime = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); };
async function healthPanel() {
  const box = el('div', { class: 'health' });
  let alive = true, timer = 0;
  const FIX = { taskmgr: '打开任务管理器', saverOff: '关掉后台省电' };
  async function draw() {
    if (!alive) return;
    let h; try { h = await api.healthSnapshot(); } catch { h = null; }
    if (!alive || !h) return;
    const bad = h.checks.filter(c => c.level !== 'ok').length;
    box.replaceChildren(
      el('div', { class: 'h-verdict', 'data-level': bad ? h.checks.some(c => c.level === 'bad') ? 'bad' : 'warn' : 'ok' },
        el('span', { class: 'h-ball' }), el('b', { text: bad ? '有 ' + bad + ' 处要注意' : '现在一切正常' }),
        el('small', { text: '每 2 秒刷新一次' })),
      el('p', { class: 'h-tip', text: '输入法切不了、左上角弹出小框的时候：先别点任何地方，直接按 Ctrl+Alt+D。那一刻键盘焦点在哪会被记下来，显示在下面“最近发生的”里，导出诊断包也会带上。' }),
      el('div', { class: 'h-rows' }, ...h.checks.map(c => el('div', { class: 'h-row', 'data-level': c.level },
        el('span', { class: 'h-dot2', title: H_LEVEL[c.level] }), el('b', { text: c.name }), el('span', { class: 'h-text', text: c.text }),
        c.fix && FIX[c.fix] ? btn(FIX[c.fix], async () => { await api.healthFix(c.fix); draw(); }) : null))),
      el('h5', { text: '最近焦点去了哪' }),
      h.focus.length ? el('ol', { class: 'h-focus' }, ...h.focus.slice(0, 8).map(f => el('li', {}, el('time', { text: hTime(f.at) }), el('span', { text: f.text })))) : el('p', { class: 'h-empty', text: '还没有记录（指挥舱在最前面时才记）。' }),
      el('h5', { text: '最近发生的' }),
      h.issues.length ? el('ul', { class: 'h-issues' }, ...h.issues.slice(0, 40).map(x => el('li', { 'data-level': x.level },
        el('time', { text: hTime(x.last) }), el('span', { class: 'h-dot2' }),
        el('span', { class: 'h-text', text: x.text + (x.count > 1 ? '（' + x.count + ' 次，从 ' + hTime(x.first) + ' 起）' : '') }),
        x.detail ? el('small', { text: '之前的焦点：' + x.detail }) : null))) : el('p', { class: 'h-empty', text: '指挥舱这次打开以来没发现异常。' }));
  }
  await draw();
  timer = setInterval(draw, 2000);
  const v = await openModal('指挥舱体检', [box], [
    btn('清空记录', () => closeModal('clear')), btn('记下此刻', () => closeModal('mark')),
    btn('导出诊断包', () => closeModal('diag')), btn('关闭', () => closeModal(null), 'primary')], true);
  alive = false; clearInterval(timer);
  if (v === 'clear') { await api.healthClear(); healthPanel(); }
  else if (v === 'mark') { await api.healthMark(); healthPanel(); }
  else if (v === 'diag') { const r = await api.diagExport(); if (r?.ok) status('诊断包已导出到：' + r.file, 'ok'); }
}

// ---------- 弹窗（打开时暂时隐藏嵌入的浏览器，否则会被它挡住）
let modalResolve = null;
function openModal(title, body, actions, wide = false) {
  if (modalResolve) closeModal(null);
  api.overlay(true);
  $('modalTitle').textContent = title;
  $('modalBody').replaceChildren(...[].concat(body).filter(Boolean));
  $('modalActions').replaceChildren(...actions.filter(Boolean));
  $('modalRoot').querySelector('.modal').classList.toggle('wide', wide);
  $('modalRoot').hidden = false;
  return new Promise(r => { modalResolve = r; setTimeout(() => ($('modalBody').querySelector('input:not([type=radio]):not([type=checkbox]),.choice:not(:disabled)') || $('modalActions').querySelector('.primary,.danger') || $('modalActions').querySelector('button'))?.focus(), 0); });
}
function closeModal(value) {
  $('modalRoot').hidden = true; api.overlay(false);
  const r = modalResolve; modalResolve = null; r?.(value);
}
$('modalRoot').addEventListener('mousedown', ev => { if (ev.target === $('modalRoot')) closeModal(null); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('modalRoot').hidden) closeModal(null); });
const btn = (text, onclick, kind) => el('button', { class: 'btn' + (kind ? ' ' + kind : ''), text, onclick });
const confirmBox = (title, body, okText, danger = false) =>
  openModal(title, body, [btn('取消', () => closeModal(false)), btn(okText, () => closeModal(true), danger ? 'danger' : 'primary')]);

const badName = v => (!v ? '请填写名称' : v.length > 60 ? '名称太长了' : /[<>:"/\\|?*]/.test(v) ? '不能包含 \\ / : * ? " < > | 这些字符' : /[. ]$/.test(v) ? '结尾不能是空格或点' : '');
function field(label, value = '', placeholder = '') {
  const input = el('input', { type: 'text', value, placeholder, spellcheck: 'false', 'aria-label': label });
  return { input, node: el('label', { class: 'field' }, el('span', { text: label }), input) };
}

// ---------- 添加窗口：两个选项
async function addMenu() {
  const box = el('div', { class: 'choices' }, choiceButtons(x => closeModal(x)));
  if (!APP_ICONS) loadAppIcons().then(v => { if (v && box.isConnected) box.replaceChildren(...choiceButtons(x => closeModal(x))); });
  const rel0 = relevance(S);
  if (!rel0.ads || !rel0.bit) {
    // 还有没检测到的：弹窗先打开，后台再查一次；新装的检测到了就直接把选项补进这个弹窗
    api.detectInstalled().then(async () => {
      const fresh = await api.state(); if (fresh) render(fresh);
      const rel1 = relevance(S);
      if (box.isConnected && (rel1.ads !== rel0.ads || rel1.bit !== rel0.bit)) box.replaceChildren(...choiceButtons(x => closeModal(x)));
    }).catch(() => {});
  }
  const v = await openModal('添加窗口', box, [btn('取消', () => closeModal(null))], true);
  if (v === 'chrome') newChrome(); else if (v === 'adsNew') newAds(); else if (v === 'ads') addAds(); else if (v === 'bitNew') newBit(); else if (v === 'bit') addBit();
}
const CHROME_MODE_HELP = '兼容模式：指挥舱不再自动给这个分身加载翻译补丁，登录资料照常保留。需要翻译、中文拦截和客户跟进时，要在 Chrome 里手动装一次翻译补丁；跨窗口的客户跟进同步和顶栏联动只有“全套补丁”模式才有。一般用不到这个模式，只在网页和补丁有冲突时临时用。';
async function setupChromePatch(key) {
  const v = await openModal('手动装翻译补丁', [
    el('p', { text: '打开这个分身，在地址栏输入 chrome://extensions。如果“出海指挥舱 翻译补丁”已经启用，直接回到聊天页面就行。' }),
    el('p', { text: '第一次装：打开右上角的“开发者模式”，点“加载已解压的扩展程序”，粘贴下面按钮复制的文件夹位置。装好后刷新聊天页面。' })
  ], [btn('完成', () => closeModal(null)), btn('复制补丁文件夹位置', () => closeModal('copy'), 'primary')]);
  if (v === 'copy') {
    const result = await api.copyPatchFolder(key);
    if (result?.copied) status(result.requested ? '已复制补丁文件夹位置，并在这个分身里打开了扩展管理页。' : '已复制补丁文件夹位置。打开这个分身，在地址栏输入 chrome://extensions。', 'ok');
  }
}
async function newChrome() {
  if (!S?.engines.chrome) return status('没检测到谷歌 Chrome。', 'warn');
  const n = field('分身名称', '', '比如：美国客户-01'), note = field('备注（可选）', '', '方便自己辨认'), pick = iconPicker('chrome');
  const err = el('div', { class: 'err' });
  const ok = () => {
    const v = n.input.value.trim(), msg = badName(v) || (S.workspaces.some(w => w.type === 'chrome' && w.name.toLowerCase() === v.toLowerCase()) ? `已经有叫「${v}」的分身了` : '');
    if (msg) { err.textContent = msg; n.input.focus(); return; }
    closeModal({ name: v, note: note.input.value.trim() });
  };
  for (const f of [n, note]) f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const r = await openModal('新建谷歌 Chrome 分身', [n.node, note.node, pick.node, err],
    [btn('取消', () => closeModal(null)), btn('新建并打开', ok, 'primary')]);
  if (r) { await applyIcon(['chrome:' + r.name.toLowerCase()], pick.get()); await api.newChrome(r.name, r.note); }
}
async function newAds() {
  // R49：先选图标（可跳过），再去 AdsPower 里建；建好保存、自动加进来时用这个图标
  const pick = iconPicker('ads');
  const r = await openModal('新建 ADS 环境', [el('p', { text: '接下来会打开 AdsPower 的新建页面，在那里填代理、指纹并保存；保存后环境会自动加进左侧列表。' }), pick.node],
    [btn('取消', () => closeModal(null)), btn('去 AdsPower 新建', () => closeModal({ icon: pick.get() }), 'primary')]);
  if (!r) return;
  pendingAdsIcon = r.icon ? { icon: r.icon, at: Date.now(), before: new Set((S?.workspaces || []).filter(w => w.type === 'ads').map(w => w.key)) } : null;
  status('正在打开 AdsPower…');
  await api.adsEditor(true);
}
// R67 C#：“添加已有环境”一个都没得选时照实说：没连上 / 读列表出错 / 客户端里一个环境都没有 / 真的都加进来了
function emptyEnvText(kind) {
  const e = S?.engines || {}, ads = kind === 'ads', app = ads ? 'AdsPower' : '比特浏览器';
  const all = (ads ? S?.adsAll : S?.bitAll) || [], err = ads ? e.adsListError : e.bitListError;
  if (!(ads ? e.ads : e.bit)) return `还没连上${app}，读不到里面的环境。请先打开${app}并登录（本地 API 要开着），再点一次。`;
  if (err) return `读取${app}的环境列表失败：${err}`;
  if (!all.length) return `${app}里还没有环境（读到 0 个）。要新建环境，先在${app}里建好，再回来添加。`;
  return `${app}里的环境都已经加进来了。要新建环境，先在${app}里建好，再回来添加。`;
}
async function addAds() {
  await api.reloadAds();
  const fresh = await api.state(); if (fresh) render(fresh);
  const avail = S.adsAll.filter(a => !a.added);
  const search = el('input', { type: 'search', placeholder: '搜索名称或编号', 'aria-label': '搜索环境', spellcheck: 'false' });
  const box = el('div', { class: 'pick', 'aria-label': '已有环境' });
  const picked = new Set();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = avail.filter(a => matches(q, a.name, a.serial, a.group));
    box.replaceChildren(...(items.length ? items.map(a => {
      const cb = el('input', { type: 'checkbox', value: a.id, checked: picked.has(a.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(a.id) : picked.delete(a.id); addBtn.textContent = picked.size ? `加入列表（${picked.size}）` : '加入列表'; });
      return el('label', {}, cb, el('span', { text: a.name || '环境 ' + a.serial }), el('span', { class: 'sub', text: '编号 ' + a.serial + (a.group ? '，' + a.group : '') }));
    }) : [el('p', { class: 'pick-empty', text: '没有匹配的环境。' })]));
  };
  const addBtn = btn('加入列表', () => { if (picked.size) closeModal({ ids: [...picked] }); else status('先勾选要加入的环境。', 'warn'); }, 'primary');
  search.addEventListener('input', draw); draw();
  const pick = iconPicker('ads');
  const r = await openModal('添加已有 ADS 环境', [
    el('p', { text: avail.length ? '勾选要加进左侧列表的环境（可多选）。要新建环境，先在 AdsPower 里建好，再回来添加。' : emptyEnvText('ads') }),
    avail.length ? el('label', { class: 'field' }, search) : null, avail.length ? box : null, avail.length ? pick.node : null,
  ], [btn('取消', () => closeModal(null)), avail.length ? addBtn : null], true);
  if (!r) return;
  if (r.ids?.length) { await applyIcon(r.ids.map(id => 'ads:' + id), pick.get()); await api.addAds(avail.filter(a => r.ids.includes(a.id)).map(a => ({ id: a.id, name: a.name, serial: a.serial }))); status(`已加入 ${r.ids.length} 个环境，点左侧的环境就能打开。`, 'ok'); }
}

// ---------- 比特浏览器：新建 / 添加已有 / 从列表移除
async function newBit() {
  const n = field('环境名称', '', '比如：美国客户-01'), remark = field('备注（可选）', '', '方便自己辨认');
  const type = el('select', { 'aria-label': '代理类型' }, ...[['noproxy', '不使用代理'], ['http', 'HTTP'], ['https', 'HTTPS'], ['socks5', 'SOCKS5'], ['ssh', 'SSH']].map(([v, t]) => el('option', { value: v, text: t })));
  const host = field('代理地址', '', '比如：1.2.3.4'), port = field('端口', '', '比如：1080'), user = field('代理账号（可选）'), pass = el('input', { type: 'password', 'aria-label': '代理密码（可选）', autocomplete: 'off' });
  const proxyBox = el('div', { class: 'bit-proxy', hidden: true }, host.node, port.node, user.node, el('label', { class: 'field' }, el('span', { text: '代理密码（可选）' }), pass));
  type.addEventListener('change', () => { proxyBox.hidden = type.value === 'noproxy'; });
  const err = el('div', { class: 'err' });
  const ok = () => {
    const name = n.input.value.trim();
    if (!name) { err.textContent = '请填写环境名称'; n.input.focus(); return; }
    if (name.length > 60) { err.textContent = '名称太长了'; n.input.focus(); return; }
    let proxy = null;
    if (type.value !== 'noproxy') {
      const h = host.input.value.trim(), pt = port.input.value.trim();
      if (!h) { err.textContent = '请填写代理地址'; host.input.focus(); return; }
      if (!/^\d{1,5}$/.test(pt) || +pt < 1 || +pt > 65535) { err.textContent = '端口要是 1–65535 的数字'; port.input.focus(); return; }
      proxy = { type: type.value, host: h, port: pt, user: user.input.value.trim(), pass: pass.value };
    }
    closeModal({ name, remark: remark.input.value.trim(), proxy });
  };
  for (const f of [n, remark, host, port, user]) f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const pick = iconPicker('bit');
  const r = await openModal('新建比特环境', [n.node, remark.node, pick.node, el('label', { class: 'field' }, el('span', { text: '代理' }), type), proxyBox,
    el('p', { class: 'hint', text: '指纹由比特浏览器按默认随机生成；更细的指纹、代理设置，建好后右键环境 →“在比特浏览器里改代理、指纹”。' }), err],
    [btn('取消', () => closeModal(null)), btn('新建并打开', ok, 'primary')]);
  if (!r) return;
  status('正在比特浏览器里新建环境…');
  const res = await api.createBit(r);
  if (res?.id) { await applyIcon(['bit:' + res.id], pick.get()); status(`已新建「${r.name}」，正在打开…`, 'ok'); }
}
async function addBit() {
  status('正在读取比特浏览器里的环境…');
  await api.reloadBit();
  const fresh = await api.state(); if (fresh) render(fresh);
  if (!S?.engines?.bit) return status('比特浏览器还没连上：请打开并登录比特浏览器，确认“本地 API”已开启（设置里可以改接口地址和 Key）。', 'warn');
  const avail = (S.bitAll || []).filter(b => !b.added);
  const search = el('input', { type: 'search', placeholder: '搜索名称、编号或备注', 'aria-label': '搜索环境', spellcheck: 'false' });
  const box = el('div', { class: 'pick', 'aria-label': '已有环境' });
  const picked = new Set();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const items = avail.filter(b => matches(q, b.name, b.seq, b.remark, b.group));
    box.replaceChildren(...(items.length ? items.slice(0, 300).map(b => {
      const cb = el('input', { type: 'checkbox', value: b.id, checked: picked.has(b.id) });
      cb.addEventListener('change', () => { cb.checked ? picked.add(b.id) : picked.delete(b.id); addBtn.textContent = picked.size ? `加入列表（${picked.size}）` : '加入列表'; });
      return el('label', {}, cb, el('span', { text: b.name || '比特环境 ' + b.seq }), el('span', { class: 'sub', text: '编号 ' + (b.seq || '-') + (b.group ? '，' + b.group : '') + (b.remark ? '，' + b.remark : '') }));
    }) : [el('p', { class: 'pick-empty', text: '没有匹配的环境。' })]));
  };
  const addBtn = btn('加入列表', () => { if (picked.size) closeModal({ ids: [...picked] }); else status('先勾选要加入的环境。', 'warn'); }, 'primary');
  search.addEventListener('input', draw); draw();
  const pick = iconPicker('bit');
  const r = await openModal('添加已有比特环境', [
    el('p', { text: avail.length ? '勾选要加进左侧列表的环境（可多选）。要新建环境，先在比特浏览器里建好，再回来添加。' : emptyEnvText('bit') }),
    avail.length ? el('label', { class: 'field' }, search) : null, avail.length ? box : null, avail.length ? pick.node : null,
  ], [btn('取消', () => closeModal(null)), avail.length ? addBtn : null], true);
  if (!r?.ids?.length) return;
  await applyIcon(r.ids.map(id => 'bit:' + id), pick.get());
  await api.addBit(avail.filter(b => r.ids.includes(b.id)).map(b => ({ id: b.id, name: b.name, seq: b.seq, remark: b.remark })));
  status(`已加入 ${r.ids.length} 个比特环境，点左侧的环境就能打开。`, 'ok');
}
async function confirmRemoveBit(w) {
  const ok = await confirmBox('确认从列表移除吗？', [el('p', { text: `把「${nm(w)}」从指挥舱的列表里移除。` }),
    el('p', { text: '只是不在这里显示，比特浏览器里的环境和数据不会被删除。想加回来：添加窗口 → 添加已有比特环境。' }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭。' }) : null], '移除');
  if (ok) await api.removeBit(w.bitId);
}
async function bitSettings() {
  const url = field('本地接口地址', S?.bitUrl || '', '默认 127.0.0.1:54345');
  const key = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false', autocomplete: 'off', placeholder: S?.hasBitKey ? '已填写；不改就留空' : '没开 API Key 就留空' });
  const v = await openModal('比特浏览器', [url.node, el('label', { class: 'field' }, el('span', { text: 'API Key（可选）' }), key),
    el('p', { class: 'hint', text: '以比特浏览器“设置 → 本地 API”里显示的地址为准；没开 API Key 就不用填。Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), S?.hasBitKey ? btn('清除 Key', () => closeModal({ url: url.input.value.trim(), key: '' })) : null, btn('保存并连接', () => closeModal({ url: url.input.value.trim(), ...(key.value.trim() ? { key: key.value.trim() } : {}) }), 'primary')].filter(Boolean));
  if (!v) return;
  status('正在连接比特浏览器…');
  await api.setBitConfig(v);
}

// ---------- R49：新建 / 添加环境时顺手选图标（以后也能右键 → 更换图标）
// 一排小图标：自动（名称首字 / 编号）、常用平台、几个表情。选好的图标在环境建好 / 加进来以后存上。
function iconPicker(type) {
  let chosen = null;
  const grid = el('div', { class: 'ic-grid ic-quick', role: 'radiogroup', 'aria-label': '图标' });
  const opts = [];
  const add = (label, icon, ...kids) => {
    const b = el('button', { type: 'button', class: 'ic-opt' + (icon ? '' : ' auto'), title: label, 'aria-label': label, role: 'radio', 'aria-checked': String(!icon),
      onclick: () => { chosen = icon; for (const o of opts) o.setAttribute('aria-checked', String(o === b)); } }, ...kids);
    opts.push(b); grid.append(b);
  };
  add('自动（名称首字或编号）', null, el('i', { text: '自动' }));
  for (const [n, src] of (typeof BRAND_ICONS !== 'undefined' ? BRAND_ICONS : [])) add(n, { img: src }, el('img', { src, alt: '' }));
  for (const [n, t, c] of PRESETS) { const i = el('i', { text: t }); i.style.setProperty('background', c); add(n, { bg: c, text: t }, i); }
  for (const e of EMOJIS.slice(0, 10)) add(e, { text: e }, e);
  return { node: el('div', { class: 'field ic-field' }, el('span', { text: '图标（可选）' }), grid), get: () => chosen };
}
// 把选好的图标存给这些环境（图片先转成指挥舱要的 PNG）
async function applyIcon(keys, icon) {
  if (!icon || !keys.length) return;
  try {
    const next = { bg: icon.bg || '', text: icon.text || '', img: icon.img || '' };
    if (next.img && !next.img.startsWith('data:image/png;base64,')) next.img = await squareImage(next.img);
    for (const k of keys) await api.setIcon(k, next);
  } catch { status('图标没存上，可以右键环境 → 更换图标再试。', 'warn'); }
}
// “新建 ADS 环境”是在 AdsPower 里建的，建好保存后才自动加进来：先记着选的图标，等新环境出现了再存上（10 分钟内）
let pendingAdsIcon = null;
function checkPendingIcon(s) {
  const p = pendingAdsIcon; if (!p) return;
  if (Date.now() - p.at > 600000) { pendingAdsIcon = null; return; }
  const fresh = s.workspaces.filter(w => w.type === 'ads' && !p.before.has(w.key) && !w.icon);
  if (!fresh.length) return;
  pendingAdsIcon = null; applyIcon(fresh.map(w => w.key), p.icon);
}
// ---------- 更换图标：常用平台 / 颜色 + 文字 / 表情 / 图片
const SWATCHES = ['#0b5fe0', '#0f97b4', '#17845a', '#5aa93a', '#e0a100', '#f07a1a', '#ec4639', '#d63384', '#7653db', '#4b5bd6', '#334155', '#8b5e3c'];
// 常用平台：有真实图标的用 BRAND_ICONS（brand-icons.js）；下面这几个两个开源图标库都没有收录，用品牌色 + 文字
const PRESETS = [['TextNow', 'TN', '#6c2bd9'], ['Google Voice', 'GV', '#1e8e3e'], ['Plenty of Fish', 'P', '#f26b21'], ['Amazon', 'A', '#ff9900']];
const EMOJIS = ['💬', '🛍️', '💎', '👜', '👟', '👗', '⌚', '🧴', '📦', '🚀', '⭐', '🔥', '🎯', '🌍', '🌸', '🍀', '🐱', '🦊', '🐼', '💼', '📱', '🎁', '❤️', '✅'];
async function editIcon(w, savePinnedIcon) {
  let imagePending = null, imageGeneration = 0;
  let icon = { bg: w.icon?.bg || '', text: w.icon?.text || '', img: w.icon?.img || '' };
  const prev = el('div', { class: 'icon-prev' });
  const drawPrev = () => { prev.replaceChildren(paint(flag(w.type, nm(w), 'closed', 0, icon.bg || icon.text || icon.img ? icon : null), w.type), el('b', { text: nm(w) }), el('small', { text: savePinnedIcon ? '用于这个固定标签页' : '左侧、首页、标题栏都会用这个图标' })); for (const b of picks) b.setAttribute('aria-pressed', String(b.dataset.img ? icon.img === b.dataset.img : b.dataset.v === `${icon.bg}|${icon.text}`)); };
  const picks = [];
  const opt = (cls, label, v, set, ...kids) => { const b = el('button', { class: 'ic-opt ' + cls, title: label, 'aria-label': label, 'data-v': v, onclick: () => { imageGeneration++; imagePending = null; set(); txt.value = icon.text; drawPrev(); } }, ...kids); picks.push(b); return b; };
  const txt = el('input', { type: 'text', value: icon.text, placeholder: '1~2 个字', maxlength: '4', 'aria-label': '图标文字', spellcheck: 'false' });
  txt.addEventListener('input', () => { imageGeneration++; imagePending = null; icon = { ...icon, img: '', text: Array.from(txt.value.trim()).slice(0, 2).join('') }; drawPrev(); });
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    const generation = ++imageGeneration;
    const pending = squareImage(f); imagePending = pending;
    try { const img = await pending; if (generation === imageGeneration) { icon = { bg:'', text:'', img }; drawPrev(); } }
    catch { if (generation === imageGeneration) status('这张图片读不出来，图标未保存。', 'warn'); }
    file.value = '';
  });
  const brandBtns = (typeof BRAND_ICONS !== 'undefined' ? BRAND_ICONS : []).map(([n, src]) => {
    const b = opt('brand', n, 'img:' + n, () => { icon = { bg: '', text: '', img: src }; }, el('img', { src, alt: '' }), n);
    b.dataset.img = src; return b;
  });
  const presetBtns = PRESETS.map(([n, t, c]) => { const i = el('i', { text: t }); i.style.setProperty('background', c); return opt('preset', n, `${c}|${t}`, () => { icon = { bg: c, text: t, img: '' }; }, i, n); });
  const swatches = SWATCHES.map(c => { const b = opt('sw', '颜色 ' + c, `${c}|${icon.text}`, () => { icon = { ...icon, bg: c, img: '' }; }); b.style.setProperty('background', c); return b; });
  const emojis = EMOJIS.map(e => opt('emo', e, `|${e}`, () => { icon = { bg: '', text: e, img: '' }; }, e));
  drawPrev();
  const v = await openModal(`更换「${nm(w)}」的图标`, [el('div', { class: 'icon-ed' }, prev, el('div', {},
    el('div', { class: 'ic-sec' }, el('span', { text: '常用平台' }), el('div', { class: 'ic-grid' }, brandBtns, presetBtns)),
    el('div', { class: 'ic-sec' }, el('span', { text: '颜色 + 文字' }), el('div', { class: 'ic-grid' }, swatches), el('div', { class: 'ic-row' }, txt, el('small', { class: 'hint', text: '不填就用名称的第一个字' }))),
    el('div', { class: 'ic-sec' }, el('span', { text: '表情' }), el('div', { class: 'ic-grid' }, emojis)),
    el('div', { class: 'ic-sec' }, el('span', { text: '图片' }), el('div', { class: 'ic-row' }, btn('选一张图片…', () => file.click()), el('small', { class: 'hint', text: '会裁成正方形、缩小后保存' }), file))))],
    [btn('恢复默认', () => closeModal({ reset: true }), 'ghost'), btn('取消', () => closeModal(null)), btn('保存', () => closeModal({ icon }), 'primary')], true);
  if (!v) return;
  try {
    if (!v.reset && imagePending) await imagePending;
    let next = v.reset ? null : { ...icon };
    if (next?.img && !next.img.startsWith('data:image/png;base64,')) next.img = await squareImage(next.img);
    if (next && !next.bg && !next.text && !next.img) next = null;
    const result = savePinnedIcon ? await savePinnedIcon(next) : await api.setIcon(w.key, next);
    if (!result?.ok) { status('图标未保存，请检查程序目录权限和磁盘空间后重试。', 'warn'); return; }
    status(v.reset ? '已恢复默认图标。' : '图标已更换。', 'ok');
  } catch { status('图标处理或保存失败，原图标保留，请重试。', 'warn'); }
}
// 图片 → 居中裁成正方形 → 96×96 PNG
function squareImage(file) {
  return new Promise((resolve, reject) => {
    const im = new Image(), rd = new FileReader();   // 读成 data: 地址（界面的安全策略只允许 data: 图片）
    im.onload = () => {
      try {
      if (!im.naturalWidth || !im.naturalHeight) throw new Error('empty image');
      const s = Math.min(im.naturalWidth, im.naturalHeight), c = document.createElement('canvas'); c.width = c.height = 96;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
      g.drawImage(im, (im.naturalWidth - s) / 2, (im.naturalHeight - s) / 2, s, s, 0, 0, 96, 96);
      resolve(c.toDataURL('image/png'));
      } catch (error) { reject(error); }
    };
    im.onerror = () => reject(new Error('bad image'));
    rd.onload = () => { im.src = rd.result; }; rd.onerror = () => reject(new Error('read fail'));
    if (typeof file === 'string') {
      if (file.startsWith('data:image/svg+xml;base64,')) {
        try {
          const bytes = Uint8Array.from(atob(file.slice(file.indexOf(',') + 1)), c => c.charCodeAt(0));
          const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'image/svg+xml');
          if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw new Error('bad SVG');
          // Explicit viewport prevents viewBox-only SVGs from rasterizing into a small corner.
          doc.documentElement.setAttribute('width', '96');
          doc.documentElement.setAttribute('height', '96');
          im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(doc.documentElement));
        } catch (error) { reject(error); }
      } else im.src = file;
    } else rd.readAsDataURL(file);
  });
}

// ---------- 行内操作（都先二次确认）
async function renameWs(w) {
  const f = field('名称', nm(w), w.type === 'chrome' ? `只改指挥舱里显示的名字，分身文件夹（${w.name}）不变。留空恢复原名。` : '留空恢复原名。');
  const sync = el('input', { type: 'checkbox', checked: true, 'aria-label': '同时改 AdsPower 里的名字' });
  const syncRow = w.type === 'ads' ? el('label', { class: 'check-row' }, sync, el('span', { text: '同时改 AdsPower 里的环境名称' })) : null;
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
  const v = await openModal(`重命名「${nm(w)}」`, [f.node, syncRow].filter(Boolean), [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
  if (v === null || v === undefined) return;
  await api.rename(w.key, v, w.type === 'ads' && sync.checked && !!v);
}
async function editNote(w) {
  const f = field(`「${nm(w)}」的备注`, w.note || '', '留空就是清除备注');
  f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) closeModal(f.input.value.trim()); });
  const v = await openModal('编辑备注', [f.node], [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value.trim()), 'primary')]);
  if (v !== null && v !== undefined) await api.setNote(w.key, v);
}
async function confirmClose(w) {
  const ok = await confirmBox('确认关闭吗？', [el('p', { text: `关闭「${nm(w)}」的窗口。` }), el('p', { text: ['chrome', 'signal'].includes(w.type) ? '登录状态和资料会保存好，下次点它会重新打开。' : w.type === 'bit' ? '环境会通过比特浏览器正常关闭，下次点它会重新打开。' : '环境会通过 AdsPower 正常关闭，下次点它会重新打开。' })], '关闭');
  if (ok) await api.closeWs(w.key);
}
async function confirmDeleteChrome(w) {
  const root = S.profilesRoot;
  const ok = await confirmBox('确认删除这个分身吗？', [el('p', { text: `删除谷歌 Chrome 分身「${nm(w)}」。` }),
    el('p', { class: 'warnbox', text: `将永久删除，无法恢复：文件夹 ${root}\\${w.name}，以及它的登录状态、翻译设置、API Key 和客户资料。` }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭再删除。' }) : null], '删除', true);
  if (ok) await api.deleteChrome(w.name, root);
}
async function confirmRemoveAds(w) {
  const ok = await confirmBox('确认从列表移除吗？', [el('p', { text: `把「${nm(w)}」从指挥舱的列表里移除。` }),
    el('p', { text: '只是不在这里显示，AdsPower 里的环境和数据不会被删除。想加回来：添加窗口 → AdsPower 环境。' }),
    w.state === 'open' ? el('p', { text: '它现在开着，会先关闭。' }) : null], '移除');
  if (ok) await api.removeAds(w.userId);
}
async function confirmRelease(x) {
  const ok = await confirmBox('确认放回桌面吗？', [el('p', { text: `把「${x.name}」从指挥舱里拿出来，放回桌面。窗口不会被关闭。` })], '放回桌面');
  if (ok) await api.closeTab(x.id);
}
async function askQuit() {
  // 锁着时（任务栏上关窗口、Alt+F4）：和锁屏右上角的 × 一样，连着两次才退出；不弹看不见的确认框
  if (S?.locked) { $('lockClose').onclick(); return; }
  const saved = store.get('cmd:closeAction', 'ask');
  if (saved === 'quit') { await api.quit(); return; }
  if (saved === 'tray' && await api.win('tray')) return;
  const remember = el('input', { type: 'checkbox' });
  const action = await openModal('关闭出海指挥舱', [
    el('p', { text: '收进托盘后，当前工作区继续运行。点击右下角的指挥舱图标可恢复窗口。' }),
    el('p', { text: '选择退出会关闭已打开的分身和环境，并释放收进来的外部窗口。' }),
    el('label', {}, remember, ' 记住此选择')
  ], [btn('取消', () => closeModal(null)),
      btn('退出指挥舱', () => closeModal('quit')),
      btn('收进托盘', async () => { if (await api.win('tray')) closeModal('tray'); }, 'primary')]);
  if (action !== 'quit' && action !== 'tray') return;
  store.set('cmd:closeAction', remember.checked ? action : 'ask');
  if (action === 'quit') await api.quit();
}

// ---------- 工具
async function capture() {
  if (!S?.embedding) return status('当前环境不支持窗口嵌入。', 'warn');
  const list = await api.captureList() || [];
  if (!list.length) return status('桌面上没有正在独立运行的 Chrome / AdsPower 浏览器窗口。', 'warn');
  const box = el('div', { class: 'pick' }, list.map(w => el('label', {}, el('input', { type: 'checkbox', value: String(w.hwnd) }), el('span', { text: w.title }),
    el('span', { class: 'sub', text: w.proc === 'chrome.exe' ? 'Chrome' : 'AdsPower 浏览器' }))));
  const v = await openModal('收进外部窗口', [el('p', { text: '勾选要收进指挥舱的窗口。放回桌面时原样还给你，不会被关闭。' }), box],
    [btn('取消', () => closeModal(null)), btn('收进来', () => closeModal([...box.querySelectorAll('input:checked')].map(i => list.find(w => String(w.hwnd) === i.value))), 'primary')]);
  if (v?.length) await api.capture(v);
}
let themeRequestSerial=0;
async function requestTheme(theme) {
  const serial=++themeRequestSerial;
  $('btnTheme').disabled=true;
  let result;
  try { result=await api.setTheme(theme); }
  catch { if(serial===themeRequestSerial)status('主题同步未完成，请重试或导出主题诊断。','warn');return; }
  finally { if(serial===themeRequestSerial)$('btnTheme').disabled=false; }
  if(serial!==themeRequestSerial||result?.superseded)return;
  if(!result?.ok)return status('主题设置未确认保存，请检查程序状态。','warn');
  if(result.failures){
    const failed=result.details?.find(r=>!r.verified&&r.code!=='superseded');
    const reasons={'no-connection':'调试连接不可用','no-window-context':'设置页缺少浏览器窗口上下文','theme-api-unavailable':'原生主题接口不可用','theme-service-unconfirmed':'浏览器未确认主题更改','theme-service-disconnected':'主题服务连接中断','policy-controlled':'主题受浏览器策略控制','settings-unavailable':'外观设置页不可用','settings-not-ready':'外观设置页未就绪','protocol-unavailable':'浏览器调试请求失败','runtime-error':'主题接口执行失败','theme-timeout':'主题同步超时'};
    return status((failed?.browser||'浏览器')+' 顶栏未确认：'+(reasons[failed?.code]||'主题更改未确认')+'。可在设置中导出主题诊断。','warn');
  }
  if(result.paintConfirmed===false||result.captionConfirmed===false||result.pageFailures)return status('主题已保存，部分界面绘制未确认；可在设置中导出主题诊断。','warn');
  status(result.scheme==='dark'?'已切换为深色。':'已切换为浅色。','ok');
}
// 设置里的“锁屏”一节
function lockSection() {
  const L = S?.lock || { on: false, autoMinutes: 10, onSystemLock: true };
  const auto = el('div', { class: 'seg', role: 'group', 'aria-label': '离开多久自动锁上' }, ...[[0, '不自动'], [5, '5 分钟'], [10, '10 分钟'], [30, '30 分钟'], [60, '1 小时']].map(([m, t]) =>
    el('button', { 'aria-pressed': String(L.on && L.autoMinutes === m), disabled: !L.on, text: t, onclick: async ev => {
      const selected = ev.currentTarget;
      const saved = await api.setLockAuto(m);
      if (saved?.autoMinutes === m) for (const b of auto.children) b.setAttribute('aria-pressed', String(b === selected));
    } })));
  const sys = el('input', { type: 'checkbox', checked: L.on && L.onSystemLock, disabled: !L.on, 'aria-label': '电脑锁屏或睡眠时一起锁上' });
  sys.addEventListener('change', async () => {
    const desired = sys.checked;
    sys.disabled = true;
    try { const saved = await api.setLockOnSystem(desired); sys.checked = saved ? saved.onSystemLock : !desired; }
    catch { sys.checked = !desired; status('锁屏设置未保存。', 'warn'); }
    finally { sys.disabled = false; }
  });
  return el('div', { class: 'set-sec' }, el('h4', { text: '锁屏' }),
    el('div', { class: 'setrow' }, el('b', { text: '锁屏 PIN' }),
      L.on ? el('div', { class: 'btn-row' }, btn('修改', () => closeModal('lockChange')), btn('关闭锁屏', () => closeModal('lockOff'))) : btn('设置', () => closeModal('lockSet')),
      el('small', { text: L.on ? '已开启。启动指挥舱要先输 PIN；点左下角的锁可以马上锁上。锁着时所有浏览器窗口都藏起来。' : '设一个 6 位数字的 PIN：启动时要先输 PIN，离开电脑一会儿也会自动锁上。锁着时所有浏览器窗口都藏起来。' })),
    el('div', { class: 'setrow' }, el('b', { text: '离开多久自动锁上' }), auto, el('small', { text: '按整台电脑多久没有键盘、鼠标操作来算。' })),
    el('label', { class: 'setrow' }, el('b', { text: '电脑锁屏或睡眠时一起锁上' }), sys, el('small', { text: '按 Win + L 锁电脑、合上笔记本时，指挥舱也锁上。' })));
}
// R67：设置最上面显示当前版本（装完更新包一打开设置就能确认装上了没有）。“复制”把版本信息整段复制下来，发给我时直接粘贴
const fmtWhen = at => { const d = new Date(at); return isNaN(d) ? '' : d.toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
async function versionSection() {
  let v = null; try { v = await api.versionInfo?.(); } catch {}
  const main = v ? [`出海指挥舱 ${v.label}`, v.patch && `翻译补丁 ${v.patch}`, v.bridge && `Signal 网页桥 ${v.bridge}`].filter(Boolean).join(' · ') : '读不到版本信息';
  const lu = v?.lastUpdate;
  const sub = lu ? `上次更新：${fmtWhen(lu.at)}${lu.fromLabel && lu.toLabel && lu.fromLabel !== lu.toLabel ? `，${lu.fromLabel} → ${lu.toLabel}` : ''}` : '';
  const copyText = v ? [
    `出海指挥舱 ${v.label}（${v.build || '未知'}）`,
    v.patch ? `翻译补丁 ${v.patch}` : '', v.bridge ? `Signal 网页桥 ${v.bridge}（随指挥舱附带的版本）` : '',
    lu ? `上次更新 ${fmtWhen(lu.at)}（${lu.from || '?'} → ${lu.to || '?'}）` : '',
    `运行环境：${v.electron} · ${v.chromium} · ${v.os}`,
  ].filter(Boolean).join('\n') : '';
  const copy = btn('复制', async () => {
    if (!copyText) return;
    let ok = false; try { ok = !!(await api.copyText(copyText)); } catch {}
    copy.textContent = ok ? '已复制' : '复制失败';
    setTimeout(() => { copy.textContent = '复制'; }, 1600);
  });
  if (!v) copy.disabled = true;
  return el('div', { class: 'set-sec set-version' }, el('h4', { text: '版本' }),
    el('div', { class: 'setrow' }, el('b', { class: 'ver-main', text: main, title: v?.build || '' }), copy,
      el('small', { text: !v ? '版本信息没读出来，重启指挥舱后再打开设置看看。' : (sub || '联系客服时，点“复制”把版本信息一起发过去。') })));
}
// ---------- 使用须知：新用户第一次打开时弹一次；以后在“设置 → 帮助 → 使用须知”里随时再看
// 内容大改时把 NOTICE_VERSION 加 1，所有人会再看到一次
const NOTICE_VERSION = 1;
const NOTICE_ICONS = {
  diff: ['M12 3.5l2.3 6.2 6.2 2.3-6.2 2.3-2.3 6.2-2.3-6.2-6.2-2.3 6.2-2.3z'],
  finger: ['M6.8 6.2A7.5 7.5 0 0 1 19.5 11.5v1.2', 'M4.6 9.4A7.5 7.5 0 0 1 5.4 7.8', 'M4.5 12.8v-1.3', 'M8.2 20.2a11 11 0 0 1-.9-4.4v-3.9a4.7 4.7 0 0 1 9.4 0v1', 'M12 11.8v4a7.6 7.6 0 0 0 2.3 5.3', 'M16.7 16.8a10.6 10.6 0 0 0 .5 3.2'],
  chat: ['M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5v-3.5h0A1.5 1.5 0 0 1 4 15V6.5A1.5 1.5 0 0 1 5.5 5z', 'M8.5 10.5h7', 'M8.5 13h4.5'],
};
function noticeCard(icon, title, lead, points) {
  return el('section', { class: 'nt-card' },
    el('div', { class: 'nt-head' }, el('span', { class: 'nt-ico' }, svg(...NOTICE_ICONS[icon])), el('h4', { text: title })),
    lead ? el('p', { class: 'nt-lead', text: lead }) : null,
    el('ul', { class: 'nt-list' }, ...points.map(([b, t]) => el('li', {}, el('b', { text: b }), el('span', { text: t })))));
}
async function commanderTour() {
  const steps = [
    ['认识首页', '首页的“待处理”汇总未读，“全部窗口”列出已添加的窗口。点左上角名称回到首页，右键名称可改名。', '回到首页', () => $('btnHome').click()],
    ['添加窗口', '在“添加窗口”里选谷歌分身，或选择你在用的 AdsPower、比特环境。已有窗口可以直接从侧栏打开。', '查看添加选项', addMenu],
    ['切换工作窗口', '点左侧窗口名称切换当前工作窗口。需要整理时，可以把窗口放进分组；收起分组后仍能看到未读数。', '去看窗口列表', () => $('btnHome').click()],
    ['使用 Signal 网页桥', '侧栏的 Signal 状态会打开设置中的账号管理。点“Signal 使用引导”查看扫码和启动步骤。', '打开 Signal 控制面板', () => $('signalRow').click()],
    ['设置与帮助', '点侧栏齿轮打开设置。在“帮助”里可以重看引导，遇到问题可以从设置导出诊断包。', '打开设置', settings],
  ];
  let index = 0;
  while (index < steps.length) {
    const [title, instruction, label, visit] = steps[index];
    const result = await openModal('指挥舱使用引导', [
      el('h4', { text: title }),
      el('p', { text: instruction }),
      btn(label, () => closeModal('visit')),
    ], [
      btn('退出引导', () => closeModal(null)),
      index > 0 && btn('上一步', () => closeModal('back')),
      btn(index === steps.length - 1 ? '完成' : '下一步', () => closeModal('next'), 'primary'),
    ]);
    if (result === 'visit') return visit();
    if (result === 'next') index++;
    else if (result === 'back') index--;
    else return;
  }
}

async function showNotice(first = false) {
  const body = el('div', { class: 'notice' },
    el('p', { class: 'nt-intro', text: first ? '欢迎使用出海指挥舱。开始之前花一分钟看看下面三点，用起来会更顺手。' : '出海指挥舱和其他翻译器的区别、指纹隔离和 Signal 的用法。' }),
    noticeCard('diff', '和你以前用的翻译器有什么不同', null, [
      ['中文不会误发', '默认“拦中文”：含中文（包括中文标点）的消息发不出去，按回车会先翻译。确实要发中文时，可以切换成“放中文”，每一条含中文的消息都要你单独确认才会发出。对方发来的中文消息，照样可以引用回复。'],
      ['用真浏览器', '聊天网页在真的谷歌 Chrome、AdsPower、比特浏览器里打开，不是软件自带的仿制浏览器。翻译功能由指挥舱直接加进网页，不用另外装扩展。'],
      ['资料留在本机', '客户跟进、翻译记录、翻译设置和 API Key 都加密保存在这台电脑上；聊天记录由各个平台自己保存，和平时用浏览器一样。我们没有服务器收集这些资料，翻译请求从你的电脑直接发给你选的翻译服务。'],
      ['不按字数收费', '指挥舱不卖字数包：微软、谷歌这两个免费通道和在这台电脑上运行的腾讯混元都不要钱；用你自己的 API Key 时，按翻译服务商的价格直接付给他们。'],
    ]),
    noticeCard('finger', '指纹隔离：为什么交给 AdsPower 和比特浏览器', '平台判断几个账号是不是同一个人在用，主要看浏览器指纹（设备、显卡、字体、时区等）和 IP。', [
      ['不自己改指纹', '很多翻译器是在自带的浏览器里，用脚本把这些参数改成别的值。改出来的指纹容易露出破绽，网站一旦发现参数被改过，反而会把它当成异常浏览器。'],
      ['交给专业的', 'AdsPower 和比特是专门做指纹浏览器的：在浏览器内核里把每个环境的指纹、Cookie、缓存分开，配合每个环境自己的代理 IP，并且一直跟着平台的检测在更新。'],
      ['怎么选', '需要防关联的账号，请在 ADS 或比特的环境里打开。谷歌分身只把登录和 Cookie 分开，用的是这台电脑本来的指纹和 IP，适合不怕关联的账号。'],
    ]),
    noticeCard('chat', 'Signal 账号从哪里打开？', null, [
      ['使用网页桥', '点侧栏的 Signal 状态打开控制面板。在“我的账号”启动账号，再点“打开聊天”。'],
    ]),
    first ? el('p', { class: 'nt-foot', text: '以后可以在“设置 → 帮助 → 使用须知”里再看这份说明。' }) : null);
  const action = await openModal('使用须知', body, first ? [btn('跳过引导', () => closeModal(null)), btn('认识指挥舱', () => closeModal('tour'), 'primary')] : [btn('关闭', () => closeModal(null), 'primary')], true);
  if (first) {
    if (S) S.noticeVersion = NOTICE_VERSION;
    try { await api.noticeSeen?.(NOTICE_VERSION); } catch {}
    if (action === 'tour') await commanderTour();
  }
}
// 第一次打开：启动动画放完、没有别的弹窗、没锁着的时候再弹
let noticeQueued = false;
function maybeNotice(s) {
  if (noticeQueued || !s || typeof s.noticeVersion !== 'number' || s.noticeVersion >= NOTICE_VERSION) return;
  noticeQueued = true;
  const tryShow = () => {
    if (!S || S.noticeVersion >= NOTICE_VERSION) return;
    if (S.locked || !$('modalRoot').hidden) return setTimeout(tryShow, 1500);
    showNotice(true);
  };
  setTimeout(tryShow, 2600);
}

async function signalSettings() {
  const origin = 'http://127.0.0.1:7790';
  const box = el('div', { class: 'signal-settings' });
  const notice = el('p', { role: 'status' });
  const retry = btn('重新连接', connect);
  const feedback = el('div', { class: 'signal-feedback' }, notice, retry);
  box.append(feedback);
  let frame, timer;
  function connect() {
    clearTimeout(timer);
    frame?.remove();
    feedback.hidden = false;
    retry.hidden = true;
    notice.textContent = '正在连接本机 Signal 面板…';
    frame = el('iframe', { title: 'Signal 账号管理', hidden: true, referrerpolicy: 'origin',
      sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
      allow: 'clipboard-write', src: origin + '/?manage=1&embed=cockpit' });
    box.append(frame);
    timer = setTimeout(() => {
      notice.textContent = '尚未连上内置账号管理。请确认本机 Signal 面板已启动并已更新。';
      retry.hidden = false;
    }, 7000);
  }
  function ready(event) {
    if (event.origin !== origin || event.source !== frame?.contentWindow || event.data !== 'bt-signal-settings-ready') return;
    clearTimeout(timer);
    feedback.hidden = true;
    frame.hidden = false;
  }
  window.addEventListener('message', ready);
  let result;
  try {
    const closed = openModal('设置 · Signal 账号管理', [box], [
      btn('返回设置', () => closeModal('settings'), 'ghost'), btn('关闭', () => closeModal(null), 'primary')], true);
    connect();
    result = await closed;
  } finally {
    clearTimeout(timer);
    window.removeEventListener('message', ready);
    frame?.remove();
  }
  if (result === 'settings') return settings();
}
async function networkReview() {
  const note=el('p',{class:'hint',text:'正在读取网络连接…'});
  const explanation=el('p',{class:'hint',text:'本机每 15 秒抽查已建立的 TCP 连接，包括局域网。无法看到代理后的最终去向、UDP 或所有短连接。未标记不等于恶意，未命中也不能排除远控。'});
  const filter=el('input',{type:'search',placeholder:'搜索程序、IP 或端口','aria-label':'搜索连接'});
  const list=el('div',{class:'set-sec'}), tabs=el('div',{class:'btn-row'});
  let data=null,view=0,limit=40,busy=false;
  const labels=['当前连接','待核实记录','已确认例外'];
  async function change(key,label){
    if(busy)return;
    busy=true;
    let ok=false;
    try{ok=await api.netRule(key,label);}catch{}
    finally{busy=false;}
    if(!note.isConnected)return;
    await refresh();
    if(!ok)note.textContent='例外未更改。可能已取消、连接已变化，或本机无法保存。';
  }
  function draw(){
    if(!data)return;
    const groups=[data.current.rows,data.history,data.rules];
    tabs.replaceChildren(...labels.map((s,i)=>btn(s+' · '+groups[i].length,()=>{view=i;limit=40;draw()},i===view?'primary':'')));
    const query=filter.value.trim().toLowerCase();
    const entries=groups[view].filter(r=>(r.file+' '+r.ip+' '+r.port+' '+(r.reason||r.label)).toLowerCase().includes(query));
    list.replaceChildren();
    if(view===1)list.append(el('small',{text:'本次运行保留最近 24 小时、最多 500 条，退出后清空。'}));
    if(!entries.length)list.append(el('p',{class:'hint',text:'没有可显示的记录。'}));
    for(const r of entries.slice(0,limit)){
      const actions=el('div',{class:'btn-row'});
      if(view===2)actions.append(btn('移除例外',()=>change(r.key,'')));
      if(view===0 && r.hash && r.level>0 && r.level<3 && !r.reason.startsWith('历史风险'))
        for(const role of ['自己的代理','超级眼管理端']) actions.append(btn(role,()=>change(r.key,role)));
      const summary=(r.reason||r.label)+(r.seen?' · '+new Date(r.seen).toLocaleString()+' · PID '+r.pid:'');
      const line=el('div',{class:'setrow'},el('b',{text:r.file.split('\\').pop()}),actions,
        el('small',{text:(r.ip.includes(':')?'['+r.ip+']':r.ip)+':'+r.port+' · '+summary}),
        el('small',{text:r.file,title:r.hash||''}));
      line.style.overflowWrap='anywhere';
      if(r.level>=2)line.style.borderLeft='3px solid '+(r.level>=3?'#ce3449':'#cb811e');
      list.append(line);
    }
    if(entries.length>limit)list.append(btn('显示更多',()=>{limit+=40;draw()}));
  }
  async function refresh(){
    if(busy)return;
    busy=true;
    try{
      data=await api.netConnections();
      const s=data.current;
      note.textContent=(s.partial?'连接检查不完整。':'快照 '+new Date(s.time).toLocaleTimeString()+'。')+
        (s.uncheckedFiles?s.uncheckedFiles+' 条连接未核实文件指纹。':'')+
        (data.rulesError?'本机例外读取失败。':'仅确认你核实过的程序、文件指纹、IP 和端口组合。');
      draw();
    }catch{data=null;tabs.replaceChildren();list.replaceChildren();note.textContent='检查失败，无法判断网络风险。';}
    finally{busy=false;}
  }
  filter.oninput=()=>{limit=40;draw()};
  const result=openModal('电脑安全 · 外部连接',[explanation,note,tabs,filter,list],
    [btn('返回设置',()=>closeModal('back')),btn('刷新',refresh),btn('关闭',()=>closeModal(null),'primary')],true);
  refresh();if(await result==='back')await settings();
}
function securityRow(){
  const info=el('small',{text:'正在读取本次排查状态…'});
  const restore=btn('恢复启动提示',async()=>{
    try{if(!await api.securityReset())throw Error();await refresh();}
    catch{info.textContent='未能恢复启动提示，请重试。';}
  });
  restore.hidden=true;
  const review=btn('查看报告 / 重新排查',async()=>{
    review.disabled=true;
    try{if(!await api.securityReport())throw Error();await refresh();}
    catch{info.textContent='无法打开报告，请先别登录，联系管理员。';}
    finally{review.disabled=false;}
  });
  async function refresh(){
    try{
      const r=await api.securityStatus();if(!r)throw Error();
      restore.hidden=!r.fast;
      info.textContent=(r.fast?'启动后后台排查':'启动前排查并确认')+' · '+(r.summary||'暂无结果');
    }catch{info.textContent='安全排查状态未知。';}
  }
  refresh();
  return el('div',{class:'setrow'},el('b',{text:'远控风险排查'}),el('div',{class:'btn-row'},review,restore),info);
}
async function settings() {
  const closeAction = el('select', { 'aria-label': '点击关闭按钮时' },
    ...[['ask', '每次询问'], ['tray', '收进托盘'], ['quit', '退出指挥舱']].map(([value, text]) => el('option', { value, text })));
  closeAction.value = store.get('cmd:closeAction', 'ask');
  closeAction.onchange = () => store.set('cmd:closeAction', closeAction.value);
  const restore = el('input', { type: 'checkbox', checked: S?.restoreOnStart !== false, 'aria-label': '启动时后台恢复上次的分身' });
  restore.addEventListener('change', () => api.setRestore(restore.checked));
  const service = el('input', { type: 'checkbox', checked: S?.adsServiceMode === true, 'aria-label': 'ADS 无界面服务启动' });
  service.addEventListener('change', async () => {
    await api.setAdsServiceMode(service.checked);
    const fresh = await api.state();
    if (fresh) { service.checked = fresh.adsServiceMode === true; render(fresh); }
  });
  const cur = S?.theme === 'dark' ? 'dark' : 'light';
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': '主题' }, ...[['light', '浅色'], ['dark', '深色']].map(([v, t]) =>
    el('button', { 'aria-pressed': String(v === cur), text: t, onclick: ev => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget)); requestTheme(v); } })));
  // R49：极光背景一直慢慢漂；电脑吃力时可以关掉（启动、打开窗口时的动效照常）
  const round = el('input', { type: 'checkbox', checked: S?.roundWindow !== false, 'aria-label': '窗口玻璃边' });   // R52b
  round.addEventListener('change', () => { document.body.classList.toggle('no-round', !round.checked); api.setRoundWindow(round.checked); });
  const bgs = el('input', { type: 'checkbox', checked: S?.bgSaver !== false, 'aria-label': '后台窗口省电' });   // R55
  bgs.addEventListener('change', () => api.setBgSaver(bgs.checked));
  const still = el('input', { type: 'checkbox', checked: store.get('g:still', false) !== true, 'aria-label': '背景极光流动' });
  still.addEventListener('change', () => { store.set('g:still', !still.checked); document.body.classList.toggle('g-still', !still.checked); });
  // R63 兼容显示模式：指挥舱界面不用显卡画（屏幕偶尔黑一下的电脑用）；要重启指挥舱才生效
  const compat = el('input', { type: 'checkbox', checked: S?.compatDisplay === true, 'aria-label': '兼容显示模式' });
  const compatNote = el('span', { text: '' });
  const compatText = () => {
    const want = compat.checked, now = S?.compatDisplayOn === true;
    compatNote.textContent = want === now
      ? '屏幕在用指挥舱时偶尔黑一下（最小化就不黑）可以打开。打开后指挥舱自己的界面不用显卡，背景极光和毛玻璃效果会关掉；里面的浏览器不受影响。'
      : '重启指挥舱后生效。';
    compatRestart.hidden = want === now;
  };
  // 点两下才重启：第一下先说清楚浏览器会先关掉
  const compatRestart = btn('现在重启指挥舱', async (event) => {
    if (event) { event.preventDefault(); event.stopPropagation(); }   // 在 label 里：别顺手把开关又点回去
    if (compatRestart.dataset.armed !== '1') { compatRestart.dataset.armed = '1'; compatRestart.textContent = '再点一下确认重启（浏览器窗口会先关掉，重启后自动恢复）'; return; }
    compatRestart.disabled = true; compatRestart.textContent = '正在重启…';
    await api.restartCommander();
  });
  compat.addEventListener('change', async () => { await api.setCompatDisplay(compat.checked); if (S) S.compatDisplay = compat.checked; compatText(); });
  compatText();
  const v = await openModal('设置', [
    await versionSection(),
    el('div', { class: 'set-sec' }, el('h4', { text: 'Signal' }),
      el('div', { class: 'setrow' }, el('b', { text: '账号管理' }), btn('打开', () => closeModal('signalAccounts')))),
    el('div', { class: 'set-sec' }, el('h4', { text: '帮助' }),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱使用引导' }), btn('开始引导', () => closeModal('tour'))),
      el('div', { class: 'setrow' }, el('b', { text: '使用须知' }), btn('查看', () => closeModal('notice')),
        el('small', { text: '指挥舱和其他翻译器的区别、为什么用 AdsPower 和比特做指纹隔离、Signal 怎么用。' }))),
    el('div', { class: 'set-sec' }, el('h4', { text: '外观' }),
      CommanderAppearance.wallpaperRow(),
      el('div', { class: 'setrow' }, el('b', { text: '个性化' }), btn('壁纸、标志与桌宠', () => closeModal('personalize'))),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱名称' }), btn('修改…', () => closeModal('brandName')), el('small', { text: $('commanderName').textContent })),
      el('div', { class: 'setrow' }, el('b', { text: '主题' }), seg, el('small', { text: '记在指挥舱的设置里，重启后不会变回去。' })),
      el('div', { class: 'setrow' }, el('b', { text: '浏览器顶栏' }), btn('导出主题诊断', async () => { try { const r=await api.exportThemeDiagnostic();if(r?.ok)status('主题诊断已导出。','ok');else if(!r?.cancelled)status('主题诊断导出失败。','warn'); }catch{status('主题诊断导出失败。','warn');} }), el('small', { text: '导出最近一次同步结果，排查顶栏颜色未变化的问题。' })),
      el('label', { class: 'setrow' }, el('b', { text: '窗口玻璃边' }), round, el('small', { text: '不是最大化时，窗口外面一圈发光玻璃边。不喜欢可以关掉。' })),
      el('label', { class: 'setrow' }, el('b', { text: '后台窗口省电' }), bgs, el('small', { text: '没在看的浏览器窗口，切走 15 秒后让出 CPU 给你正在用的窗口；照常收消息、未读和通知。另外切走 10 分钟以上的窗口会定时让出内存；电脑内存快满时自动紧急让出并提醒你。右键窗口可以单独设“保持活跃”或“深度静默”（深度静默会冻结网页、不收新消息）。' })),
      el('label', { class: 'setrow' }, el('b', { text: '兼容显示模式' }), compat, el('small', {}, compatNote, compatRestart)),
      el('label', { class: 'setrow' }, el('b', { text: '背景极光流动' }), still, el('small', { text: '浏览器显示着时会自动停下。电脑卡的时候可以关掉，启动和打开窗口的动效不受影响。' })),
      el('div', { class: 'setrow' }, el('b', { text: '左侧栏宽度' }), btn('恢复默认', () => { setSideW(DEFAULT_W); }), el('small', { text: '拖动侧栏右边缘可以调宽窄，拖到很窄会收成只显示头像。' }))),
    el('div', { class: 'set-sec' }, el('h4', { text: '窗口' }),
      el('label', { class: 'setrow' }, el('b', { text: '点击关闭按钮时' }), closeAction),
      el('label', { class: 'setrow' }, el('b', { text: '启动时后台恢复上次的分身' }), restore, el('small', { text: '自动启动上次的分身保持在线，不自动切换当前页面。' })),
      el('div', { class: 'setrow' }, el('b', { text: '谷歌 Chrome 分身保存目录' }), btn('更改', () => closeModal('path')), el('small', { text: S?.profilesRoot || '' })),
      !relevance(S).ads ? null : el('div', { class: 'setrow' }, el('b', { text: 'AdsPower API Key' }), btn(S?.hasKey ? '修改' : '填写', () => closeModal('key')),
        el('small', { text: (S?.hasKey ? '已填写。' : '未填写。') + '启用 ADS 无界面服务时必须填写；Key 只在本机保存。' })),
      !relevance(S).ads ? null : el('label', { class: 'setrow' }, el('b', { text: 'ADS 无界面服务启动' }), service, el('small', { text: '需要 API Key。开启后先退出 ADS，再重启指挥舱。编辑 ADS 设置时需先退出服务；浏览器分身仍正常显示。' })),
      !relevance(S).bit ? null : el('div', { class: 'setrow' }, el('b', { text: '比特浏览器' }), btn('接口与 Key', () => closeModal('bit')),
        el('small', { text: (S?.engines?.bit ? '已连接（' + (S.engines.bitBase || '') + '）。' : '未连接。') + '默认 127.0.0.1:54345，以比特浏览器“设置 → 本地 API”里显示的为准；随指挥舱自动启动和退出。' })),
      el('div', { class: 'setrow' }, el('b', { text: '重新检测 Chrome、AdsPower、比特浏览器、Signal' }), btn('重新检测', () => closeModal('refresh')), el('small', { text: '刚装好或刚打开它们之后点一下。' }))),
    el('div', { class: 'set-sec' }, el('h4', {text:'电脑安全'}),
      securityRow(),
      el('div',{class:'setrow'},el('b',{text:'外部连接'}),btn('查看连接与例外',()=>closeModal('network')),
        el('small',{text:'核对联网程序、风险地址和本机已确认的代理或超级眼管理端。'})),
      el('div',{class:'setrow'},el('b',{text:'登录前检查'}),
        btn('重新检查',async e=>{
          const b=e.currentTarget;b.disabled=true;b.textContent='检查中…';
          try{if(!await api.deviceCheck())throw Error();}
          catch{status('无法确认防护状态，请先别登录，在 Windows 安全中心检查。','warn');}
          finally{b.disabled=false;b.textContent='重新检查';}
        }),el('small',{text:'启动时读取 Defender 的活动威胁和防护状态。仅在本机检查，无法排除未知木马。'}))),
    lockSection(),
    el('div', { class: 'set-sec' }, el('h4', { text: '资料与备份' }),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱设置' }), el('div', { class: 'btn-row' }, btn('导出…', () => closeModal('export')), btn('导入…', () => closeModal('import'))),
        el('small', { text: '左侧的 ADS 环境列表、备注、主题等存成一个文件，换电脑或重装时导入。不含 API Key。' })),
      el('div', { class: 'setrow' }, el('b', { text: '翻译设置、话术、客户资料' }), btn('打开资料页', () => closeModal('data')),
        el('small', { text: '在当前打开的窗口里打开“资料与备份”页，导出 / 导入资料包。每个分身、每个环境的资料各存一份。' })),
      el('div', { class: 'setrow' }, el('b', { text: '自动备份' }), el('div', { class: 'btn-row' }, btn('立即备份', () => closeModal('bkNow')), btn('从备份恢复…', () => closeModal('bkRestore')), btn('打开文件夹', () => closeModal('bkOpen'))),
        el('small', { text: '每天自动备份一次指挥舱设置（分组、备注、图标、主题）、锁屏设置和客户跟进，保留最近 7 天，在程序目录的 backups 文件夹里。' }))),
    // R51：维护
    el('div', { class: 'set-sec' }, el('h4', { text: '更新与诊断' }),
      el('div', { class: 'setrow' }, el('b', { text: '导入更新包' }), btn('选择更新包…', () => closeModal('upd')),
        el('small', { text: '选择客服发给你的更新包（zip 文件），不用自己解压。会先备份要换掉的文件，装好后自动重启；装不上会自动恢复原样。你的设置、客户资料、浏览器资料不会被动。' })),
      el('div', { class: 'setrow' }, el('b', { text: '撤销上次更新' }), btn('撤销…', () => closeModal('updUndo')),
        el('small', { text: '新版本有问题时用：换回更新前的文件并重启。' })),
      el('div', { class: 'setrow' }, el('b', { text: '指挥舱体检' }), btn('打开体检', () => closeModal('health')),
        el('small', { text: '看内存、CPU、浏览器窗口有没有卡住、键盘焦点在哪、最近出过什么异常。侧栏底部那个心电图按钮也能打开。' })),
      el('div', { class: 'setrow' }, el('b', { text: '导出诊断包' }), btn('导出…', () => closeModal('diag')),
        el('small', { text: '把日志摘要、版本号、各浏览器状态打成一个文件，遇到问题时发给客服。不含密钥、PIN、聊天内容和客户资料。' }))),
  ], [btn('完成', () => closeModal(null), 'primary')], true);
  if (v === 'signalAccounts') return signalSettings();
  if (v === 'brandName') await editCommanderName();
  if (v === 'personalize') await CommanderAppearance.edit();
  if (v === 'network') await networkReview();
  else if (v === 'tour') await commanderTour();
  else if (v === 'notice') showNotice(false);
  else if (v === 'lockSet') lockDialog('set');
  else if (v === 'lockChange') lockDialog('change');
  else if (v === 'lockOff') lockDialog('off');
  else if (v === 'path') api.pickPath();
  else if (v === 'key') setKey();
  else if (v === 'bit') bitSettings();
  else if (v === 'refresh') { status('正在重新检测…'); api.refresh(); }
  else if (v === 'export') api.exportConfig();
  else if (v === 'import') api.importConfig();
  else if (v === 'data') api.openDataPage();
  else if (v === 'upd') importUpdate();
  else if (v === 'updUndo') undoUpdate();
  else if (v === 'diag') { const r = await api.diagExport(); if (r?.ok) status('诊断包已导出到：' + r.file, 'ok'); }
  else if (v === 'health') healthPanel();
  else if (v === 'bkNow') { const r = await api.backupNow(); if (r?.ok) status('已备份（' + r.name + '）。', 'ok'); else if (r?.error) status(r.error, 'warn'); }
  else if (v === 'bkOpen') api.backupOpen();
  else if (v === 'bkRestore') restoreBackup();
}
// ---------- R51：一键更新 / 撤销 / 从备份恢复
async function importUpdate() {
  const p = await api.updatePick(); if (!p || p.cancelled) return;
  if (!p.ok) return confirmBox('这个更新包装不了', [el('p', { text: p.error || '读不了这个文件。' })], '知道了');
  const ok = await confirmBox('安装更新？', [
    el('p', { text: `更新包：${p.zip}（${p.count} 个文件）` }),
    el('p', { text: `版本：${p.from || '未知'} → ${p.to || '（这个包没换主程序）'}` }),
    p.older ? el('p', { class: 'err', text: '注意：这个包比现在装的版本旧。确定要装吗？' }) : null,
    el('p', { class: 'hint', text: '会先备份要换掉的文件，装好后指挥舱会关掉浏览器并自动重新打开。你的设置、客户资料、浏览器资料不会被动。' + (p.signal ? '这个包里还有 Signal 网页桥的更新，重启后会问你要不要一起更新。' : '') }),
  ].filter(Boolean), '安装并重启');
  if (!ok) return;
  status('正在安装更新…');
  const r = await api.updateApply();
  if (r?.ok) status(`更新装好了（换了 ${r.replaced} 个、新增 ${r.added} 个文件），正在重启…`, 'ok');
  else confirmBox('更新没装上', [el('p', { text: r?.error || '未知原因' }), el('p', { class: 'hint', text: '已经恢复原样，可以继续用。可以在设置里“导出诊断包”发给客服。' })], '知道了');
}
async function undoUpdate() {
  const u = await api.updateLast();
  if (!u) return confirmBox('没有可以撤销的更新', [el('p', { text: '只有用“导入更新包”装的更新才能撤销。' })], '知道了');
  const ok = await confirmBox('撤销上次更新？', [el('p', { text: `上次更新：${u.zip}（${new Date(u.at).toLocaleString()}）` }), el('p', { text: `会从 ${u.to || '新版本'} 换回 ${u.from || '更新前的版本'}，然后重启指挥舱。` })], '撤销并重启', true);
  if (!ok) return;
  const r = await api.updateRollback();
  if (r?.ok) status('已经换回更新前的版本，正在重启…', 'ok'); else status('撤销没成功：' + (r?.error || ''), 'warn');
}
async function restoreBackup() {
  const list = await api.backupList();
  if (!list?.length) return confirmBox('还没有备份', [el('p', { text: '指挥舱每天会自动备份一次；也可以点“立即备份”。' })], '知道了');
  const sel = el('select', { 'aria-label': '选择备份' }, ...list.map(b => el('option', { value: b.name, text: b.name.replace('_', ' ') + '（' + b.files.length + ' 个文件）' })));
  const ok = await confirmBox('从备份恢复', [el('label', { class: 'field' }, el('span', { text: '恢复到哪一天' }), sel),
    el('p', { class: 'hint', text: '会换回那一天的指挥舱设置（分组、备注、图标、主题）、锁屏设置和客户跟进中转。现在的会先另外备份一份，恢复错了还能换回来。指挥舱会关掉浏览器并重新打开。' })], '恢复并重启', true);
  if (!ok) return;
  const r = await api.backupRestore(sel.value);
  if (r?.ok) status('正在恢复并重启…', 'ok'); else status('恢复没成功：' + (r?.error || ''), 'warn');
}
// 用“导入更新包”装好、重启以后：说一声；Signal 网页桥也有更新的，问要不要现在更新
async function afterUpdate() {
  const n = await api.updateNotice?.(); if (!n) return;
  status('已更新到 ' + (n.to || '新版本') + '。', 'ok');
  if (n.signal && await confirmBox('Signal 网页桥也有新版本', [el('p', { text: '现在更新吗？会打开一个窗口自动更新并检查，等到出现 UPDATE VERIFIED 就好了。Signal 网页要按 Ctrl+F5 刷新一次。' })], '现在更新'))
    { const r = await api.signalUpdateRun(); if (!r?.ok) status(r?.error || '没能启动网页桥更新', 'warn'); }
}
setTimeout(() => { afterUpdate().catch(() => {}); }, 4000);
async function setKey() {
  const f = el('input', { type: 'password', 'aria-label': 'API Key', spellcheck: 'false' });
  f.addEventListener('keydown', ev => { if (ev.key === 'Enter') closeModal(f.value.trim()); });
  const k = await openModal('AdsPower API Key', [el('label', { class: 'field' }, el('span', { text: 'API Key' }), f),
    el('p', { class: 'hint', text: 'ADS 无界面服务必须填写有效 API Key。留空会同时关闭无界面服务选项；Key 只保存在本机，请勿发到聊天中。' })],
    [btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.value.trim()), 'primary')]);
  if (k !== null && k !== undefined) await api.setKey(k);
}

// ---------- 事件
$('btnAdd').onclick = addMenu;
$('homeAdd').onclick = addMenu;
$('btnRail').onclick = () => setRail(!document.body.classList.contains('rail'));
// R64：鼠标在左边已打开的窗口上停 120 毫秒，提前叫醒它（见主进程 prewarm）
{ let hoverTimer = 0, hoverId = null;
  document.addEventListener('pointerover', ev => {
    const row = ev.target.closest?.('[data-tab]'); const id = row ? Number(row.dataset.tab) : null;
    if (id === hoverId) return;
    hoverId = id; clearTimeout(hoverTimer);
    if (id == null || !Number.isFinite(id) || id === S?.activeId) return;
    hoverTimer = setTimeout(() => { if (hoverId === id) api.prewarm?.(id); }, 120);
  });
}
const defaultCommanderName = '出海指挥舱';
function showCommanderName(value) {
  const name = (typeof value === 'string' && value.trim()) || defaultCommanderName;
  $('commanderName').textContent = name;
  $('lockTitle').textContent = name + '已锁定';
  document.title = name;
  $('btnHome').title = name + ' · 回到首页（右键改名）';
}
async function editCommanderName() {
  const saved = store.get('cmd:displayName', '');
  const f = field('指挥舱名称', saved, defaultCommanderName);
  f.input.maxLength = 40;
  f.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); closeModal(f.input.value); }
  });
  const value = await openModal('修改指挥舱名称', [f.node, el('p', {text:'显示在这台电脑的左上角、启动页和锁屏页。清空并保存即可恢复默认名称。'})], [
    btn('取消', () => closeModal(null)), btn('保存', () => closeModal(f.input.value), 'primary')
  ]);
  if (typeof value !== 'string') return;
  const name = value.trim();
  try { localStorage.setItem('cmd:displayName', JSON.stringify(name)); }
  catch { status('名称未保存，请检查本机存储空间。', 'warn'); return; }
  showCommanderName(name);
}
showCommanderName(store.get('cmd:displayName', ''));
$('btnHome').oncontextmenu = e => { e.preventDefault(); void editCommanderName(); };
$('btnHome').onclick = () => api.select(null);
$('dkUnread').onclick = () => api.select(null);   // 点总未读：回首页看待处理
$('dkUnread').onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); api.select(null); } };
$('btnAdsUi').onclick = () => {
  // 用 ADS 的打开 AdsPower；只用比特的打开比特浏览器（只用谷歌的看不到这个按钮）
  if (!relevance(S).ads && relevance(S).bit) { status('正在打开比特浏览器…'); return api.bitEditor(); }
  status(S?.external.some(x => x.type === 'adsui' && x.id === S.activeId) ? '正在重新收进 AdsPower 窗口…' : '正在找 AdsPower 客户端窗口…'); api.adsEditor();
};
// 左下角按钮跟着用户群体变：ADS 设置 / 比特设置 / 不显示
function paintClientButton(s) {
  const b = $('btnAdsUi'), rel = relevance(s), label = rel.ads ? 'ADS 设置' : rel.bit ? '比特设置' : '';
  b.hidden = true;   // R51：按你的要求去掉侧栏左下角这个按钮（AdsPower / 比特浏览器直接在它们自己的程序里打开）
  if (!label || b.dataset.label === label) return;
  b.dataset.label = label;
  const text = [...b.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim());
  if (text) text.textContent = label;
  b.title = rel.ads ? '打开 AdsPower 客户端，在里面改代理和指纹' : '打开比特浏览器，在里面改代理和指纹';
}
$('btnCapture').onclick = capture;
$('signalRow').onclick = signalSettings;
$('btnSettings').onclick = settings;
$('btnHealth').onclick = () => healthPanel();
$('btnTheme').onclick = () => requestTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------- 拖动侧栏右边缘调宽度（150~480，跟着鼠标走）；拖到很窄（100 以下）松手才收成只显示头像；双击恢复默认
// R51：以前最窄 200、140 以下松手就收：往左一拉就“跳”成最窄，不自由
const DEFAULT_W = 272, MIN_W = 150, MAX_W = 480, RAIL_AT = 100;
function setSideW(w, save = true) {
  w = Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
  document.documentElement.style.setProperty('--side-w', w + 'px');
  if (save) store.set('cmd:sideW', w);
  sendRect();
}
(() => {
  const h = $('sideResize');
  h.addEventListener('pointerdown', ev => {
    if (ev.button !== 0) return;
    ev.preventDefault(); h.setPointerCapture(ev.pointerId); document.body.classList.add('resizing');
    let last = ev.clientX;
    const move = e => {
      last = e.clientX;
      // 窄条状态往右拖过 140：展开，跟着鼠标走；展开状态往左拖过 140：收成窄条
      if (document.body.classList.contains('rail')) { if (e.clientX >= RAIL_AT) setRail(false); else return; }
      setSideW(e.clientX, false);   // 比最窄还窄时停在最窄，不收起
    };
    const up = () => {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
      document.body.classList.remove('resizing');
      if (last < RAIL_AT) setRail(true); else { setRail(false); setSideW(Math.max(MIN_W, last)); }
    };
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
  h.addEventListener('dblclick', () => setSideW(DEFAULT_W));
  h.addEventListener('keydown', ev => {
    const cur = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--side-w')) || DEFAULT_W;
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); setSideW(cur - 16); } else if (ev.key === 'ArrowRight') { ev.preventDefault(); setSideW(cur + 16); }
  });
})();
function clearWorkspaceSearch() {
  const input = $('search');
  input.value = '';
  if (S) renderSidebar(S, true);
  input.focus();
}
$('search').addEventListener('input', () => { if (S) renderSidebar(S, true); });
$('search').addEventListener('keydown', ev => {
  if (!S || S.locked || !$('modalRoot').hidden || !ev.target.value.trim() || ev.isComposing || ev.keyCode === 229 || ev.repeat) return;
  if (ev.key === 'Escape') { ev.preventDefault(); clearWorkspaceSearch(); return; }
  if (ev.key !== 'ArrowDown' && ev.key !== 'Enter') return;
  const rows = $('list').querySelectorAll('.ws');
  if (ev.key === 'ArrowDown' && rows.length) { ev.preventDefault(); rows[0].focus(); }
  if (ev.key === 'Enter' && rows.length === 1) { ev.preventDefault(); rows[0].click(); }
});
$('wMin').onclick = () => api.win('min');
$('wMax').onclick = () => api.win('max');
$('wClose').onclick = askQuit;
document.querySelector('.titlebar').addEventListener('dblclick', ev => { if (ev.target.closest('input, button, form, .winctl')) return; api.win('max'); });
api.on('state', st => { document.body.classList.toggle('no-round', st?.roundWindow === false); document.body.classList.toggle('g-compat', st?.compatDisplayOn === true); render(st); });
api.on('selection', delta => {
  if (S && delta.layoutEpoch < S.layoutEpoch) return;
  const id = delta.activeId;
  if (!S || S.locked || (id != null && !S.workspaces.some(w => w.tabId === id) && !S.external.some(w => w.id === id))) {
    api.requestState(); return;
  }
  render({ ...S, activeId: id, navMode: delta.navMode, layoutEpoch: delta.layoutEpoch, shownId: delta.shownId }, true);
});
api.on('toast', t => status(t.text, t.kind));
api.on('maximized', m => {
  document.body.classList.toggle('win-max', !!m);   // R51：最大化时不画外圈玻璃边、四角也是直的
  $('wMax').innerHTML = m ? '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y="2.5" width="7" height="7"/><path d="M2.5 2.5V.5h7v7h-2"/></svg>' : '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9"/></svg>';
  $('wMax').title = m ? '还原指挥舱' : '最大化指挥舱';
  $('wMax').setAttribute('aria-label', $('wMax').title);
});
api.on('askQuit', askQuit);
api.state().then(s => {
  if (!s) return;
  document.body.classList.toggle('no-round', s.roundWindow === false);
  document.body.classList.toggle('g-compat', s.compatDisplayOn === true);
  render(s);
  sendRect();
  window.chrome?.webview?.postMessage?.({c:'__uiReady'});
});


// ---------- 任务栏角标：主进程报总未读数，这里画一个红色圆形数字，交回去显示在任务栏图标上
function drawBadge(n) {
  if (!n) return null;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#e5484d'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.stroke();
  const t = n > 99 ? '99+' : String(n);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${t.length > 2 ? 12 : t.length > 1 ? 16 : 19}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
  g.fillText(t, 16, 17);
  return c.toDataURL('image/png');
}
// R59b：浏览器换成独立窗口 / 拖动、缩放指挥舱的那一下，显示区盖上加载动画；画出来以后告诉主进程可以换了
api.on('imeCover', c => {
  const n = $('imeCover');
  if (!c) { n.hidden = true; return; }
  if (!n.firstChild) n.append(el('div', { class: 'g-load', 'aria-hidden': 'true' },
    el('div', { class: 'g-bar' }, el('i'), el('i'), el('i'), el('b')),
    el('div', { class: 'g-lines' }, el('span'), el('span'), el('span'), el('span'), el('span'))));
  n.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => api.coverShown(c.id)));
});
api.on('themeCommit', payload => {
  if(!payload||!Number.isSafeInteger(payload.token))return;
  if(payload.state)render(payload.state);else applyTheme(payload.theme);
  requestAnimationFrame(()=>{
    // Finish only CSS transitions under the loading page, so the sidebar and
    // shared caption do not keep fading independently after it is removed.
    if(typeof CSSTransition==='function')for(const animation of document.getAnimations?.()||[]){
      if(animation instanceof CSSTransition)try{animation.finish();}catch{}
    }
    requestAnimationFrame(()=>api.themePainted(payload.token));
  });
});
$('btnRail2').onclick = () => $('btnRail').click();
api.on('unreadTotal', n => { api.setBadge(drawBadge(n), n); });


// ---------- 右键菜单：自己画（系统菜单改不了样式）
// 尽量放在侧栏里面（右边的显示区被嵌进来的浏览器盖着，菜单伸过去会被挡住）；子菜单原地展开、不往右弹。
// 实在放不下（比如侧栏收成了窄条），菜单开着时先把浏览器藏一下，关掉再显示 —— 和弹窗一样。
let ctxPoint = null, menuClose = null;
document.addEventListener('contextmenu', ev => { ctxPoint = { x: ev.clientX, y: ev.clientY }; }, true);
// 键盘：菜单键 / Shift+F10 在当前行上打开右键菜单
document.addEventListener('keydown', ev => {
  if (!(ev.key === 'ContextMenu' || (ev.shiftKey && ev.key === 'F10'))) return;
  const row = ev.target.closest && ev.target.closest('[oncontextmenu], .ws, .group-head, .tile, .unread-item, .nav-tab');
  if (!row) return;
  ev.preventDefault();
  const r = row.getBoundingClientRect();
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom - 4 }));
});
// 右键菜单：用单独的小窗口（浮在浏览器上面，浏览器不用藏）；万一小窗口用不了，退回画在界面里的旧菜单
async function ctxMenu(items) {
  if (api.popupMenu) {
    try {
      const p = ctxPoint || { x: 40, y: 80 };
      const clean = (items || []).filter(Boolean).map(it => ({ ...it, sub: it.sub ? it.sub.filter(Boolean) : undefined }));
      const v = await api.popupMenu(clean, p.x, p.y, document.documentElement.dataset.theme || '');
      if (v && typeof v === 'object' && v.fallback) return ctxMenuInline(items);   // 小窗口没反应：这次画在界面里
      return v == null ? null : String(v);
    } catch {}
  }
  return ctxMenuInline(items);
}
function ctxMenuInline(items) {
  menuClose?.(null);
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    const root = el('div', { class: 'cm', role: 'menu', 'aria-label': '菜单' });
    let overlayOn = false, done = false;
    const finish = v => {
      if (done) return; done = true;
      root.remove();
      document.removeEventListener('mousedown', outside, true); window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
      if (overlayOn) api.overlay(false);
      menuClose = null;
      if (prevFocus && prevFocus.isConnected) prevFocus.focus();
      resolve(v);
    };
    const cancel = () => finish(null);
    const outside = ev => { if (!root.contains(ev.target)) finish(null); };
    menuClose = finish;
    const build = (list, box) => {
      for (const it of list || []) {
        if (!it) continue;
        if (it.sep) { if (box.lastChild && !box.lastChild.classList.contains('cm-sep')) box.append(el('div', { class: 'cm-sep', role: 'separator' })); continue; }
        const off = it.enabled === false;
        const b = el('button', { type: 'button', class: 'cm-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : ''), role: it.checked !== undefined && !it.sub ? 'menuitemcheckbox' : 'menuitem', tabindex: '-1' },
          el('span', { class: 'cm-ic', 'aria-hidden': 'true' }, it.checked ? svg(...I.check) : it.icon ? svg(...it.icon) : null),
          el('span', { class: 'cm-label', text: it.label || '' }),
          it.sub ? el('span', { class: 'cm-arrow', 'aria-hidden': 'true' }, svg(...I.chev)) : null);
        if (it.checked !== undefined && !it.sub) b.setAttribute('aria-checked', String(!!it.checked));
        if (off) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
        box.append(b);
        if (it.sub) {
          const subBox = el('div', { class: 'cm-sub', role: 'menu' }); subBox.hidden = true;
          build(it.sub, subBox);
          box.append(subBox);
          b.setAttribute('aria-haspopup', 'true'); b.setAttribute('aria-expanded', 'false');
          b.addEventListener('click', () => { const show = subBox.hidden; subBox.hidden = !show; b.setAttribute('aria-expanded', String(show)); b.classList.toggle('expanded', show); place(); if (show) subBox.querySelector('.cm-item:not(:disabled)')?.focus(); });
        } else b.addEventListener('click', () => finish(String(it.id)));
        b.addEventListener('mouseenter', () => { if (!b.disabled) b.focus({ preventScroll: true }); });
      }
      if (box.lastChild && box.lastChild.classList.contains('cm-sep')) box.lastChild.remove();
    };
    build(items, root);
    if (!root.querySelector('.cm-item')) return finish(null);
    document.body.append(root);
    const place = () => {
      const side = document.querySelector('.side').getBoundingClientRect();
      const mw = root.offsetWidth, mh = root.offsetHeight, p = ctxPoint || { x: side.left + 20, y: 80 };
      let x = p.x + 2, y = p.y + 2;
      if (x + mw > side.right - 6) x = side.right - mw - 6;                 // 先往左挪，尽量留在侧栏里
      x = Math.max(6, Math.min(x, window.innerWidth - mw - 6));
      if (y + mh > window.innerHeight - 6) y = Math.max(6, window.innerHeight - mh - 6);
      root.style.setProperty('left', x + 'px'); root.style.setProperty('top', y + 'px');
      const need = x + mw > side.right + 1;                                     // 伸进了显示区：先把浏览器藏起来
      if (need !== overlayOn) { overlayOn = need; api.overlay(need); }
    };
    place();
    root.addEventListener('keydown', ev => {
      const items = [...root.querySelectorAll('.cm-item')].filter(b => !b.disabled && b.offsetParent !== null);
      const i = items.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown') { ev.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      else if (ev.key === 'Home') { ev.preventDefault(); items[0]?.focus(); }
      else if (ev.key === 'End') { ev.preventDefault(); items[items.length - 1]?.focus(); }
      else if (ev.key === 'ArrowRight') { const b = document.activeElement; if (b?.getAttribute('aria-expanded') === 'false') { ev.preventDefault(); b.click(); } }
      else if (ev.key === 'ArrowLeft') { const sb = document.activeElement?.closest('.cm-sub'); if (sb) { ev.preventDefault(); const owner = sb.previousElementSibling; owner.click(); owner.focus(); } }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null); }
      else if (ev.key === 'Tab') { ev.preventDefault(); finish(null); }
    });
    setTimeout(() => {
      document.addEventListener('mousedown', outside, true); window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
      root.querySelector('.cm-item:not(:disabled)')?.focus({ preventScroll: true });
    }, 0);
  });
}

// ---------- R42：自己的浏览器顶栏（标签页、后退、前进、刷新、地址栏、显示原生顶栏）
// 数据由主进程每秒推一次（只在变了的时候）。地址栏正在输入时不覆盖。
let navState = null, navEditing = null, pinDrag = null;
const navViews = new Map();
function movePinned(tabId, pinId, anchor, after) {
  if (S.activeId === tabId && anchor && anchor !== pinId)
    return api.nav('movePin', {tabId, pinId, anchor, after});
}
function endPinDrag(commit) {
  const d = pinDrag;
  if (!d) return;
  pinDrag = null;
  d.button.classList.remove('pin-moving');
  d.marker?.classList.remove('pin-before','pin-after');
  if (d.button.hasPointerCapture(d.pointer)) d.button.releasePointerCapture(d.pointer);
  if (commit && d.moved && d.marker) movePinned(d.owner,d.id,d.marker.dataset.pin,d.after);
  if (navState) renderNav(navState);
}
function bindPinnedButton(button, owner, id) {
  button.dataset.pin = id;
  let blockClick = false;
  button.addEventListener('dragstart', e => e.preventDefault());
  button.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0 || pinDrag) return;
    blockClick = false;
    pinDrag = {button, owner, id, pointer:e.pointerId, start:e.clientX, startY:e.clientY};
    button.setPointerCapture(e.pointerId);
  });
  const track = e => {
    const d = pinDrag;
    if (!d || d.button !== button || e.pointerId !== d.pointer) return;
    if (!d.moved && Math.max(Math.abs(e.clientX-d.start),Math.abs(e.clientY-d.startY)) < 5) return;
    d.moved = blockClick = true;
    button.classList.add('pin-moving');
    const strip = $('navTabs'), bounds = strip.getBoundingClientRect();
    if (e.clientY >= bounds.top && e.clientY <= bounds.bottom) {
      if (e.clientX < bounds.left+14) strip.scrollLeft -= 18;
      else if (e.clientX > bounds.right-14) strip.scrollLeft += 18;
    }
    const hit = document.elementFromPoint(e.clientX,e.clientY)?.closest('.nav-tab.pinned');
    const anchor = hit && hit !== button && strip.contains(hit) ? hit : null;
    const r = anchor?.getBoundingClientRect();
    const after = !!r && e.clientX >= r.left + r.width/2;
    d.marker?.classList.remove('pin-before','pin-after');
    d.marker = anchor; d.after = after;
    if (anchor) anchor.classList.add(after ? 'pin-after' : 'pin-before');
  };
  button.addEventListener('pointermove', track);
  button.addEventListener('pointerup', e => {
    if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) { track(e); endPinDrag(true); }
  });
  for (const name of ['lostpointercapture','pointercancel']) button.addEventListener(name, e => {
    if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) endPinDrag(false);
  });
  button.addEventListener('click', e => {
    if (blockClick && e.detail !== 0) { blockClick = false; return; }
    if (S.activeId === owner) api.nav('openPin',{tabId:owner,pinId:id});
  });
}

const navSvgX = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1L1 9"/></svg>';
async function navTabMenu(e, owner, tab) {
  e.preventDefault(); e.stopPropagation();
  const request = (kind,value) => api.nav(kind,{tabId:owner,target:tab.id,pinId:tab.pinId,value});
  const pins = (navState?.tabs || []).filter(t=>t.pinId);
  const index = pins.findIndex(t=>t.pinId === tab.pinId);
  const left = pins[index-1]?.pinId, right = pins[index+1]?.pinId;
  const action = await ctxMenu(tab.pinId ? [
    {id:'moveLeft',label:'向左移动',enabled:!!left}, {id:'moveRight',label:'向右移动',enabled:!!right},
    {id:'pinName',label:'重命名…',icon:I.rename}, {id:'pinIcon',label:'更改图标…',icon:I.image},
    {sep:true}, {id:'unpin',label:'取消固定标签页'}
  ] : [{id:'pin',label:'固定标签页'}]);
  if (!action || S.activeId!==owner) return;
  if (action==='moveLeft') return movePinned(owner,tab.pinId,left,false);
  if (action==='moveRight') return movePinned(owner,tab.pinId,right,true);
  if (action==='pinIcon') return editIcon({type:'chrome',name:tab.title,icon:tab.customIcon},icon=>request(action,icon));
  if (action==='pinName') {
    const f=field('标签名称',tab.name || '',tab.title || '网页标题');
    f.input.maxLength=80;
    f.input.addEventListener('keydown',ev=>{if(ev.key==='Enter' && !ev.isComposing && ev.keyCode!==229)closeModal(f.input.value.trim());});
    const name=await openModal('重命名固定标签页',[f.node],[
      btn('恢复网页标题',()=>closeModal(''),'ghost'),btn('取消',()=>closeModal(null)),btn('保存',()=>closeModal(f.input.value.trim()),'primary')]);
    if (name!==null && name!==undefined) await request(action,name);
  } else await request(action);
}
function renderNav(v) {
  navState = v;
  const n = $('nav'), on = !!(S && S.navMode && v && v.tabId === S.activeId);
  if (!on) { navPlaceholder(!!(S && S.navMode)); return; }
  n.hidden = false; $('navRow').hidden = false;
  document.body.classList.toggle('browser-native',!!v.nativeBar);
  // A single local Signal chat needs no second row. Retain the new-tab
  // control in the address bar and restore the strip on other pages.
  document.body.classList.toggle('single-signal',v.tabs?.length===1 &&
    /^http:\/\/127\.0\.0\.1:\d+\/\?/.test(v.url||'') &&
    new URLSearchParams(v.url.split('?')[1]).get('chat')==='1');
  if(!$('signalPlus')){
    const plus=$('navNew').cloneNode(true);plus.id='signalPlus';
    plus.onclick=()=>$('navNew').click();$('navNative').before(plus);
  }
  $('signalPlus').disabled=!v.supported;
  $('navBack').disabled = !v.canBack; $('navFwd').disabled = !v.canFwd; $('navReload').disabled = !v.active;
  if (navEditing && (navEditing.tabId !== v.tabId || (v.supported && navEditing.target !== v.active))) $('navAddr').blur();
  $('navAddr').disabled = !navEditing && !(v.supported && v.active);
  $('navNew').disabled = !v.supported;
  const nat = $('navNative'); nat.setAttribute('aria-pressed', v.nativeBar ? 'true' : 'false');
  const tip = v.nativeBar ? '藏起原生顶栏' : '显示原生顶栏'; nat.title = tip; nat.setAttribute('aria-label', tip);
  const addr = $('navAddr');
  if (!navEditing && document.activeElement !== addr) addr.value = v.url && !/^chrome:\/\/newtab|^chrome-search:|^about:blank$/i.test(v.url) ? v.url : '';
  if (pinDrag) return;
  const box = $('navTabs'), sig = JSON.stringify([v.tabId,v.tabs,v.active]);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig; box.classList.toggle('single', (v.tabs || []).length <= 1);
  box.replaceChildren(...(v.tabs || []).map(t => {
    const selected = !!t.id && t.id===v.active;
    const b = el('button', { class: 'nav-tab' + (t.pinId ? ' pinned' : '') + (selected ? ' active' : ''), role: 'tab', title: t.title + (t.url ? '\n' + t.url : '') });
    b.setAttribute('aria-selected', String(selected));
    b.setAttribute('aria-label', (t.title || '新标签页') + (t.pinId ? '，已固定' : ''));
    b.addEventListener('contextmenu',e=>navTabMenu(e,v.tabId,t));
    const letter = () => el('span', { class: 'ico letter', 'aria-hidden': 'true', text: ((t.title || t.url || '?').replace(/^\(\d+\+?\)\s*/, '').trim()[0] || '?').toUpperCase() });
    const icon=t.customIcon;
    if (icon && !icon.img) {
      const mark=letter();
      if (icon.text) mark.textContent=icon.text;
      if (icon.bg) { mark.style.background=icon.bg; mark.style.color='white'; }
      b.append(mark);
    } else if (icon?.img || t.icon) { const img = el('img', { class: 'ico', src: icon?.img || t.icon, alt: '' }); img.addEventListener('error', () => img.replaceWith(letter())); b.append(img); } else b.append(letter());
    if (t.pinId) {
      bindPinnedButton(b,v.tabId,t.pinId);
      b.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
      return b;
    }
    b.append(el('span', { class: 't', text: t.title || t.url || '新标签页' }));
    const x = el('span', { class: 'x', title: '关闭标签页', 'aria-label': '关闭标签页' }); x.innerHTML = navSvgX;
    x.addEventListener('click', e => { e.stopPropagation(); api.nav('close', {tabId:v.tabId,value:t.id}); });
    b.append(x);
    b.addEventListener('click', () => api.nav('tab', {tabId:v.tabId,value:t.id}));
    b.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); api.nav('close', {tabId:v.tabId,value:t.id}); } });   // 鼠标中键关闭
    return b;
  }));
  const selectedKey = JSON.stringify([v.tabId,v.active]);
  if (box.dataset.selected !== selectedKey) {
    box.dataset.selected = selectedKey;
    box.querySelector('.nav-tab.active')?.scrollIntoView({ block:'nearest', inline:'nearest' });
  }
}
api.on('navbar', v => {
  if (S?.locked) return;
  if (v) {
    navViews.set(v.tabId,v);
    if (v.tabId === S?.activeId) renderNav(v);
  } else if (!S?.navMode) renderNav(null);
});
function navButton(kind, value) {
  if (navState && S.activeId === navState.tabId)
    return api.nav(kind,{tabId:navState.tabId,target:navState.active,value});
}
$('navBack').onclick = () => navButton('back');
$('navFwd').onclick = () => navButton('fwd');
$('navReload').onclick = e => navButton('reload', e.shiftKey);
$('navNew').onclick = () => navButton('new');
$('navNative').onclick = () => api.nav('native',{tabId:S.activeId});
function beginAddressEdit() {
  if (navEditing || !navState?.active || navState.tabId !== S.activeId) return;
  navEditing = {tabId:S.activeId,target:navState.active,epoch:S.layoutEpoch};
  api.nav('addressFocus',{tabId:S.activeId,epoch:S.layoutEpoch,editing:true});
}
const address = $('navAddr');
address.addEventListener('pointerdown', e => { if (e.button === 0) beginAddressEdit(); });
address.addEventListener('focus', () => {
  beginAddressEdit();
  const edit = navEditing;
  requestAnimationFrame(() => { if (edit && navEditing === edit && document.activeElement === address) address.select(); });
});
address.addEventListener('blur', () => {
  const edit = navEditing; navEditing = null;
  if (edit) api.nav('addressFocus',{tabId:edit.tabId,epoch:edit.epoch,editing:false});
  if (navState) renderNav(navState);
});
address.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape') { e.preventDefault(); address.blur(); }
});
$('navAddrForm').addEventListener('submit', async e => {
  e.preventDefault();
  const edit = navEditing, value = address.value.trim();
  if (!edit || edit.sending || !value || edit.tabId !== S.activeId) return;
  edit.sending = true;
  try {
    const ok = await api.nav('go',{tabId:edit.tabId,target:edit.target,epoch:edit.epoch,value});
    if (navEditing !== edit) return;
    if (ok && value === address.value.trim()) address.blur();
    else if (!ok) status('地址未打开。请确认当前标签和网址后再试。','warn');
  } finally { edit.sending = false; }
});
$('navTabs').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });   // 标签多了：滚轮横向翻

// R47：顶栏数据还没到：先把两排摆出来（按钮灰着、标签行空着），高度和有数据时一样
function navPlaceholder(on) {
  document.body.classList.remove('browser-native');
  document.body.classList.remove('single-signal');
  $('nav').hidden = !on; $('navRow').hidden = !on; if (!on) return;
  for (const id of ['navBack', 'navFwd', 'navReload', 'navNew']) $(id).disabled = true;
  $('navAddr').disabled = true;
  if (!navEditing) $('navAddr').value = '';
  const box = $('navTabs'); if (box.dataset.sig !== 'none') { box.dataset.sig = 'none'; box.replaceChildren(); }
}
// R47：整页永远不卷动（聚焦、滚到可见之类偶尔会把整页卷上去，浏览器嵌入的位置就跟着错了）
window.addEventListener('scroll', () => { if (window.scrollX || window.scrollY) window.scrollTo(0, 0); }, { passive: true });
for (const n of [document.querySelector('.app'), document.querySelector('.side'), document.querySelector('.main')]) n?.addEventListener('scroll', e => { if (e.target.scrollTop || e.target.scrollLeft) { e.target.scrollTop = 0; e.target.scrollLeft = 0; } }, { passive: true });
