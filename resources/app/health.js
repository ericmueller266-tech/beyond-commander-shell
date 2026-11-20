'use strict';
// R58 指挥舱体检：一边运行一边盯着几类异常，打开“体检”就能看到哪里不对、什么时候发生、发生了几次。
// 两个来源：① 日志里本来就记着的事件（卡顿、崩溃、输入框没接上、混元退出……）；② 每 5 秒量一次的数（内存、CPU、浏览器窗口有没有响应）。
// 只在本机内存里，不上传；导出诊断包时只带“类型 + 时间 + 次数”，不带窗口名字。

// 日志行 → 异常。level：bad 严重 / warn 注意 / info 记一下
const LOG_RULES = [
  { re: /^main thread stall (\d+)/, kind: 'stall', level: m => Number(m[1]) >= 2000 ? 'bad' : 'warn', text: m => '指挥舱卡住了 ' + (Number(m[1]) / 1000).toFixed(1) + ' 秒（界面没反应）' },
  { re: /^child process gone \S+ (?!clean-exit)/, kind: 'crash', level: 'bad', text: '指挥舱内部有个进程崩溃了（已自动恢复）' },
  { re: /^(uncaught|unhandled rejection)/, kind: 'error', level: 'warn', text: '程序里出了一个错误（已拦下，没影响使用的话可以不管）' },
  { re: /^input wake (failed|gave up)/, kind: 'input', level: 'warn', text: '切到窗口后，网页输入框没接上输入法' },
  { re: /^ime typing on commander no-field/, kind: 'ime-frame', level: 'warn', text: '按键落在了指挥舱自己身上、没进网页（左上角小框就是这种时候出现）' },
  { re: /^hy exit/, kind: 'hy', level: 'warn', text: '本地混元翻译停止了（重启指挥舱会再启动）' },
  { re: /^hy error/, kind: 'hy', level: 'warn', text: '本地混元翻译出错' },
  { re: /^background saver (?!ready|saving|deep|normal|trim|unavailable)/, kind: 'saver', level: 'warn', text: '后台省电出错' },
  { re: /^background saver unavailable/, kind: 'saver', level: 'info', text: '后台省电在这台电脑上用不了' },
  { re: /^reload failed page/, kind: 'reload', level: 'info', text: '有网页没加载出来，已自动重新加载' },
  { re: /^unpark waits: window not responding/, kind: 'hung', level: 'bad', text: '有个浏览器窗口没响应' },
  { re: /^page crashed .* gave up/, kind: 'page-crash', level: 'bad', text: '有个网页 10 分钟里崩溃了 3 次以上，不再自动刷新（多半是电脑内存不够，关掉几个不用的窗口）' },
  { re: /^page crashed .* reload \d+/, kind: 'page-crash', level: 'warn', text: '有个网页崩溃了，已自动刷新（内存紧张时容易出现）' },
  { re: /^browser window gone (ads|bit)/, kind: 'gone', level: 'warn', text: '有个 ADS / 比特浏览器窗口自己关掉了（可能是浏览器崩溃）' },
  { re: /^ui unresponsive/, kind: 'ui', level: 'warn', text: '指挥舱界面有一阵没反应' },
  { re: /^ui process gone (?!clean-exit)/, kind: 'ui', level: 'bad', text: '指挥舱界面崩溃了（已自动重新加载）' },
  { re: /^ui reload gave up/, kind: 'ui', level: 'bad', text: '指挥舱界面 5 分钟内崩溃了 3 次，不再自动重新加载，请重启指挥舱' },
  { re: /^restore \S+:\S+ /, kind: 'restore', level: 'warn', text: '启动时有窗口没恢复成功（可以在左边点它重新打开）' },
  { re: /^slow reveal \S+ (\d+)/, kind: 'slow', level: 'info', text: m => '切换窗口慢（' + m[1] + ' 毫秒）' },
];

function createHealth({ now = () => Date.now(), max = 200, mergeMs = 60000 } = {}) {
  const issues = [];   // { kind, level, text, first, last, count, detail }
  function add(kind, level, text, detail = '') {
    const t = now();
    const prev = issues.find(x => x.kind === kind && x.text === text && t - x.last < mergeMs);
    if (prev) { prev.last = t; prev.count++; if (detail) prev.detail = detail; if (rank(level) > rank(prev.level)) prev.level = level; return prev; }
    const it = { kind, level, text, first: t, last: t, count: 1, detail };
    issues.push(it); if (issues.length > max) issues.splice(0, issues.length - max);
    return it;
  }
  function fromLog(line) {
    for (const r of LOG_RULES) {
      const m = r.re.exec(line); if (!m) continue;
      return add(r.kind, typeof r.level === 'function' ? r.level(m) : r.level, typeof r.text === 'function' ? r.text(m) : r.text);
    }
    return null;
  }
  // 最近 windowMs 里最严重的一级（给侧栏的小圆点用）
  function level(windowMs = 10 * 60000) {
    const t = now(); let best = 'ok';
    for (const x of issues) if (t - x.last <= windowMs && x.kind !== 'mark' && rank(x.level) > rank(best)) best = x.level;
    return best;
  }
  const list = () => issues.slice().reverse();
  const clear = () => { issues.length = 0; };
  // 诊断包里只放类型、级别、时间、次数
  const exportSafe = () => issues.map(x => ({ kind: x.kind, level: x.level, first: new Date(x.first).toISOString(), last: new Date(x.last).toISOString(), count: x.count }));
  return { add, fromLog, level, list, clear, exportSafe };
}
const rank = l => ({ ok: 0, info: 1, warn: 2, bad: 3 })[l] || 0;

// 整机 CPU：两次采样之间的忙碌比例
function cpuSampler(os = require('os')) {
  let prev = null;
  return () => {
    const cur = os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 });
    const r = prev && cur.total > prev.total ? Math.round(100 * (1 - (cur.idle - prev.idle) / (cur.total - prev.total))) : null;
    prev = cur; return r;
  };
}

module.exports = { createHealth, cpuSampler, LOG_RULES, rank };
