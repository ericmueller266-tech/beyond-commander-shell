// Pure request preparation and scheduling. UI and provider clients are attached
// by the isolated translator; the MAIN world never receives these functions.
function addresses(text, visit) {
  // Domains and mail require a dot. A scheme can also name a dotless host.
  if (!text.includes('.') && !text.includes('://')) return text;
  return text.replace(
    /https?:\/\/[^\s<>"“”。，、；！？]+|(?<![a-z0-9_.+-])[a-z0-9_.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}|(?<![a-z0-9_.@-])(?:www\.(?:[a-z0-9-]+\.)*[a-z0-9-]+|(?:[a-z0-9-]+\.)+(?:[a-z]{2}|com|org|net|edu|gov|mil|int|biz|info|name|pro|app|dev|xyz|online|shop|store|site|tech|cloud|live|link|top|me|tel|mobi|travel|museum|asia|club|work|news|email|digital|agency|finance|solutions|company|services|network|world|space|today|media|video|social|support|website|design|engineering|studio|art|[a-z]{3,63}(?=\/|:\d+|[?#][a-z0-9])|test|example|xn--[a-z0-9-]+)(?![a-z0-9-]))(?::\d+)?(?:[/?#][^\s<>"“”。，、；！？]*)?/gi,
    (value) => {
      let body = value.replace(/[.,!?;:'）】\]}]+$/u, '');
      if (body.endsWith(')')) {
        const extra = body.split(')').length - body.split('(').length;
        if (extra > 0) body = body.replace(/\)+$/, (s) => s.slice(Math.min(extra, s.length)));
      }
      return visit(body) + value.slice(body.length);
    },
  );
}
function isolate(text, context = [], instruction = '') {
  let prefix = '__BT_URL_';
  const all = [text, ...context, instruction].join('\n');
  while (all.toUpperCase().includes(prefix)) prefix = '_' + prefix;
  const links = [];
  const mask = (value) => addresses(value, (address) => prefix + (links.push(address) - 1) + '__');
  const skip = !/\p{Script=Han}/u.test(text) && !/\p{L}/u.test(addresses(text, () => ''));
  const wire = mask(text),
    count = links.length;
  // A reply can omit the sender's links. A translation must retain every
  // source occurrence exactly once, even when two addresses are identical.
  const restore = (value, translate = true) => {
    const seen = new Set();
    const out = value.replace(new RegExp(prefix + '(\\d+)__', 'gi'), (token, index) => {
      const id = Number(index);
      if (id >= count || (translate && seen.has(id))) return token;
      seen.add(id);
      return links[id];
    });
    if ((translate && seen.size !== count) || out.toUpperCase().includes(prefix))
      throw Error('链接或邮箱占位符异常，请核对原文后重试');
    return out;
  };
  return { text: wire, context: context.map(mask), instruction: mask(instruction), restore, skip };
}
function entityDifference(source, translation) {
  if (!source || source === translation) return '';
  function collect(value) {
    const items = [];
    const plain = addresses(value, (v) => {
      items.push([v, v]);
      return ' ';
    }).normalize('NFKC');
    // Check after normalization so compatibility digits are still counted.
    // One unsigned integer cannot contain a decimal or a grouping separator.
    const integer = /\d+/g;
    const digits = integer.exec(plain);
    if (!digits) return items;
    if (!integer.test(plain) && !/[a-z]\d|\d[a-z]|[+$¥€£-]|USD|CNY|RMB|EUR|GBP/i.test(plain)) {
      items.push([digits[0], digits[0]]);
      return items;
    }
    const money = { USD: '$', CNY: '¥', RMB: '¥', EUR: '€', GBP: '£' };
    // Keep leading zeros in identifiers. Strip grouping only in complete
    // triples, and keep the last decimal separator in mixed formats.
    const number =
      /([+-]?)\s*(?:(USD|CNY|RMB|EUR|GBP|[$¥€£])\s*)?([+-]?\d{1,3}(?:[,.'’ \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|[+-]?\d+(?:[.,]\d+)?)(?:\s*(USD|CNY|RMB|EUR|GBP|[$¥€£]))?/gi;
    const rest = plain
      .replace(/\b(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*\b/gi, (id) => {
        if (/^(?:(?:USD|CNY|RMB|GBP|EUR)\d+|\d+(?:USD|CNY|RMB|GBP|EUR))$/i.test(id)) return id;
        items.push([id, id]);
        return ' ';
      });
    for (const m of rest.matchAll(number)) {
      const unit = (m[2] || m[4] || '').toUpperCase();
      const amount = m[3]
        .replace(/['’ \u00a0\u202f]/g, '')
        .replace(/,(?=\d{3}(?:[.,]|$))|\.(?=\d{3}[.,])|(?<=\.\d{3})\.(?=\d{3}$)/g, '')
        .replace(',', '.')
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '');
      items.push([(money[unit] || unit) + m[1] + amount, m[0].trim()]);
    }
    return items;
  }
  const left = collect(source),
    right = collect(translation);
  const counts = new Map();
  for (const [k] of left) counts.set(k, (counts.get(k) || 0) + 1);
  for (const [k] of right) counts.set(k, (counts.get(k) || 0) - 1);
  function diff(list, sign) {
    const result = [];
    for (const [k, v] of list)
      if (counts.get(k) * sign > 0) {
        counts.set(k, counts.get(k) - sign);
        result.push(v.length > 90 ? v.slice(0, 42) + '…' + v.slice(-42) : v);
      }
    return result.slice(0, 6).join('、') + (result.length > 6 ? ' 等' : '');
  }
  const missing = diff(left, 1),
    added = diff(right, -1);
  return missing || added
    ? '请核对数字、金额或地址\n原文有：' + (missing || '无') + '\n译文有：' + (added || '无')
    : '';
}
function waitingTranslations() {
  const drafts = [],
    foreground = [],
    history = [];
  const queue = task => task.priority === 0 ? drafts : task.priority < 2 ? foreground : history;
  function add(task) {
    queue(task).push(task);
  }
  function remove(task) {
    const list = queue(task);
    const i = list.indexOf(task);
    if (i < 0) return false;
    list.splice(i, 1);
    return true;
  }
  function promote(task) {
    if (task.priority < 2 || !remove(task)) return false;
    task.priority = 1;
    add(task);
    return true;
  }
  function next(backgroundAllowed) {
    return drafts.shift() || foreground.shift() || (backgroundAllowed ? history.shift() : undefined);
  }
  return { add, remove, promote, next };
}
function translationPriority(lane, force, interactive) {
  return lane === 'draft' ? 0 : lane === 'bubble' && !force && !interactive ? 2 : 1;
}
function translationTint(name) {
  return {
    sea: ['#e0f2fe', '#0369a1', '#0c3550', '#102f46', '#38bdf8', '#e0f2fe'],
    mint: ['#dcfce7', '#047857', '#064e3b', '#083b32', '#34d399', '#dcfce7'],
    amber: ['#fef3c7', '#b45309', '#713f12', '#422a12', '#fbbf24', '#fef3c7'],
  }[name];
}
function renderedTranslation(source, output) {
  return output === source ? '（译文与原文相同）' : output;
}
