// ---------- R49：新建 / 添加环境时顺手选图标（以后也能右键 → 更换图标）
// 一排小图标：自动（名称首字 / 编号）、常用平台、几个表情。选好的图标在环境建好 / 加进来以后存上。
function iconPicker(type,site='') {
  let chosen = null;
  const grid = el('div', { class: 'ic-grid ic-quick', role: 'radiogroup', 'aria-label': '图标' });
  const opts = [];
  const add = (label, icon, ...kids) => {
    const b = el('button', { type: 'button', class: 'ic-opt' + (icon ? '' : ' auto'), title: label, 'aria-label': label, role: 'radio', 'aria-checked': String(site?site===label:!icon),
      onclick: () => { chosen = icon; for (const o of opts) o.setAttribute('aria-checked', String(o === b)); } }, ...kids);
    if(site===label)chosen=icon;
    opts.push(b); grid.append(b);
  };
  add('自动（名称首字或编号）', null, el('i', { text: '自动' }));
  for (const [n, src] of platformIcons()) add(n, { img: src }, el('img', { src, alt: '' }));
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
function platformIcons(){
  const icons=new Map(typeof BRAND_ICONS!=='undefined'?BRAND_ICONS:[]);
  for(const [,name,src] of ADD_SITES)if(src)icons.set(name,src);
  return [...icons];
}
const PRESETS = [['Amazon', 'A', '#ff9900']];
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
  const brandBtns = platformIcons().map(([n, src]) => {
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
