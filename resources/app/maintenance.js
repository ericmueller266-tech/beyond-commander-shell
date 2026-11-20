'use strict';
// R51：维护工具——一键导入更新包（自动备份、校验、出错自动撤回、可以手动撤销）、导出诊断包、每天自动备份。
// 不依赖 Electron，单独可测（tests/maintenance-r51.cjs）。
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');

// ---------- zip 读写（只用到普通 zip：不加密、不分卷、不超过 4GB）
function readZip(file, onComment) {
  const buf = fs.readFileSync(file); let e = buf.length - 22;
  const limit = Math.max(0, e - 65535);
  while (e >= limit && (buf.readUInt32LE(e) !== 0x06054b50 || e + 22 + buf.readUInt16LE(e + 20) !== buf.length)) e--;
  if (e < limit) throw new Error('这不是完整的 zip 文件');
  if (onComment) onComment(buf.toString('utf8', e + 22));
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip 文件已损坏');
    const flag = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString(flag & 0x800 ? 'utf8' : 'utf8', p + 46, p + 46 + nlen);
    if (flag & 1) throw new Error('不支持加密的 zip：' + name);
    if (csize === 0xffffffff || usize === 0xffffffff) throw new Error('不支持超过 4GB 的 zip');
    const entry = { name, method, crc, size: usize, dir: name.endsWith('/') };
    entry.data = () => {
      const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(start, start + csize);
      let d;
      if (method === 0) d = Buffer.from(raw);
      else if (method === 8) { try { d = zlib.inflateRawSync(raw); } catch { throw new Error('zip 文件已损坏（下载不完整？）：' + name); } }
      else throw new Error('不支持的压缩方式：' + name);
      if (d.length !== usize || crc32(d) !== crc) throw new Error('zip 里的文件校验不对（下载不完整？）：' + name);
      return d;
    };
    out.push(entry);
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function writeZip(entries) {
  const parts = [], central = []; let off = 0;
  const now = new Date(), dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xffff, dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8'), data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), 'utf8');
    const comp = zlib.deflateRawSync(data), crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8); lh.writeUInt16LE(dt, 10); lh.writeUInt16LE(dd, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10); ch.writeUInt16LE(dt, 12); ch.writeUInt16LE(dd, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, name, comp); central.push(ch, name); off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const stamp = (d = new Date()) => d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0');

// ---------- 更新包
// 你的资料（设置、锁屏 PIN、客户跟进中转、日志、各个分身的浏览器资料、腾讯混元模型、备份）更新包永远不碰
const KEEP = [/^config\.json/i, /^lock\.json$/i, /^crm-hub\.json/i, /^commander(\.\d+)?\.log/i, /^chrome_profiles\//i, /^LocalHY\//i, /^backups\//i, /\.exe$/i, /^Signal-web\/signal-update-report\.txt$/i];
const buildOf = text => (/log\('build', '([^']+)'\)/.exec(String(text || '')) || [])[1] || '';
function planUpdate(zipFile, root) {
  let header = null;
  const entries = readZip(zipFile, comment => {
    if (comment.startsWith('Beyond-Delta-v1 ')) {
      const parts = /^Beyond-Delta-v1 ([a-z0-9-]+) ([a-z0-9-]+)$/.exec(comment);
      if (!parts) throw Error('增量包版本标记无效。');
      header = {from:parts[1],to:parts[2]};
    }
  }).filter(e => !e.dir);
  const prefix = entries.some(e => e.name.startsWith('Beyond-workspace/')) ? 'Beyond-workspace/' : '';
  if (!prefix && !entries.some(e => /^resources\/app\//.test(e.name))) throw new Error('这不是出海指挥舱的更新包（里面没有 Beyond-workspace 文件夹）');
  const files = [], skipped = [];
  for (const e of entries) {
    if (prefix && !e.name.startsWith(prefix)) continue;
    const rel = e.name.slice(prefix.length);
    if (!rel || /(^|\/)\.\.(\/|$)/.test(rel) || /^[\\/]|^[a-z]:/i.test(rel) || rel.includes('\\') || /[<>:"|?*\x00-\x1f]/.test(rel)) throw new Error('更新包里有不安全的路径：' + e.name);
    if (KEEP.some(re => re.test(rel))) { skipped.push(rel); continue; }
    files.push({ rel, entry: e });
  }
  if (!files.length) throw new Error('更新包是空的');
  const mainNew = files.find(f => f.rel === 'resources/app/main.js');
  let from = ''; try { from = buildOf(fs.readFileSync(path.join(root, 'resources/app/main.js'), 'utf8')); } catch {}
  const to = mainNew ? buildOf(mainNew.entry.data().toString('utf8')) : '';
  const legacy = !prefix && /^Beyond-R(\d+)\.(\d+)-to-R(\d+)\.(\d+)\.zip$/i.exec(path.basename(zipFile));
  const expected = header || (legacy && {
    from: 'commander-r'+legacy[1]+'-steady-fix'+legacy[2],
    to: 'commander-r'+legacy[3]+'-steady-fix'+legacy[4]
  });
  if (expected && (from !== expected.from || to !== expected.to)) throw Error('增量包版本不匹配。当前版本：'+(from || '未知')+'；此包需要：'+expected.from+'。');
  const readme = files.map(f => f.rel).find(r => /^先看我.*\.txt$/.test(r)) || '';
  const signal = files.some(f => /^Signal-web\/(signalwebapp-main\.zip|SignalPanel\.ps1|update-and-check\.ps1)$/.test(f.rel));
  return { zipFile, files, skipped, from, to, readme, signal, expectedFrom: expected ? expected.from : null, count: files.length };
}
// 先把会被覆盖的文件备份起来，再一个一个写（先写临时文件再改名），写完逐个核对；任何一步出错就整个撤回
function applyUpdate(plan, root, opts = {}) {
  if (plan.expectedFrom && plan.expectedFrom !== buildOf(fs.readFileSync(path.join(root,'resources/app/main.js'),'utf8'))) {
    throw Error('预览后程序版本已改变，请重新选择更新包。');
  }
  const dir = path.join(root, 'backups', 'update-' + stamp()), saved = path.join(dir, 'files');
  fs.mkdirSync(saved, { recursive: true });
  const replaced = [], added = [], wrote = [];
  try {
    const items = plan.files.map(f => ({ rel: f.rel, data: f.entry.data() }));   // 先全部解出来、校验通过再动硬盘
    for (const it of items) {
      const dst = path.join(root, it.rel);
      if (fs.existsSync(dst)) { fs.mkdirSync(path.dirname(path.join(saved, it.rel)), { recursive: true }); fs.copyFileSync(dst, path.join(saved, it.rel)); replaced.push(it.rel); }
      else added.push(it.rel);
    }
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ at: new Date().toISOString(), zip: path.basename(plan.zipFile), from: plan.from, to: plan.to, replaced, added, signal: plan.signal }, null, 2));
    for (const it of items) {
      if (opts.failAt === it.rel) throw new Error('模拟写入失败');
      const dst = path.join(root, it.rel), tmp = dst + '.update-tmp';
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(tmp, it.data); fs.renameSync(tmp, dst); wrote.push(it.rel);
      if (sha(fs.readFileSync(dst)) !== sha(it.data)) throw new Error('写进去的文件核对不上：' + it.rel);
    }
    return { ok: true, dir, replaced: replaced.length, added: added.length, from: plan.from, to: plan.to, signal: plan.signal, readme: plan.readme };
  } catch (e) {
    try { rollback(dir, root); } catch (e2) { e.message += '；自动撤回也失败了：' + e2.message + '（备份在 ' + dir + '）'; throw e; }
    e.message = '更新没装上，已经自动恢复原样：' + e.message; throw e;
  }
}
function rollback(dir, root) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  for (const rel of m.replaced || []) { const src = path.join(dir, 'files', rel), dst = path.join(root, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); const tmp = dst + '.rollback-tmp'; fs.copyFileSync(src, tmp); fs.renameSync(tmp, dst); }
  for (const rel of m.added || []) {
    try { fs.unlinkSync(path.join(root, rel)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    // 更新时新建的空文件夹也收掉
    for (let d = path.dirname(rel); d && d !== '.'; d = path.dirname(d)) { try { fs.rmdirSync(path.join(root, d)); } catch { break; } }
  }
  fs.writeFileSync(path.join(dir, 'rolled-back.txt'), new Date().toISOString());
  return m;
}
function lastUpdate(root) {
  const base = path.join(root, 'backups');
  let list = []; try { list = fs.readdirSync(base).filter(n => /^update-\d{8}-\d{6}$/.test(n)).sort(); } catch {}
  for (const n of list.reverse()) {
    const dir = path.join(base, n);
    if (fs.existsSync(path.join(dir, 'rolled-back.txt')) || !fs.existsSync(path.join(dir, 'manifest.json'))) continue;
    try { return { dir, ...JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) }; } catch {}
  }
  return null;
}
// 更新备份只留最近 5 个（每个只有被换掉的那些文件，不大）
function pruneUpdates(root, keep = 5) {
  const base = path.join(root, 'backups'); let list = []; try { list = fs.readdirSync(base).filter(n => /^update-\d{8}-\d{6}$/.test(n)).sort(); } catch {}
  for (const n of list.slice(0, Math.max(0, list.length - keep))) fs.rmSync(path.join(base, n), { recursive: true, force: true });
}

// ---------- 每天自动备份：设置（含分组、备注、图标）、锁屏设置、客户跟进；留 7 天
const DAILY = ['config.json', 'config.json.bak', 'lock.json', 'crm-hub.json'];
function dailyBackup(root, opts = {}) {
  const base = path.join(root, 'backups', 'daily'), d = opts.now || new Date();
  const day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const prefix = opts.manual ? day + '_' + stamp(d).slice(9) : day;
  fs.mkdirSync(base, { recursive: true });
  let dir;
  for (let seq = 0; ; seq++) {
    dir = path.join(base, seq ? prefix + '_' + String(seq).padStart(4, '0') : prefix);
    try { fs.mkdirSync(dir); break; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (!opts.manual) return { dir, skipped: true };
    }
  }
  let n = 0;
  try {
    for (const f of DAILY) {
      const src = path.join(root, f);
      if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(dir, f)); n++; }
    }
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  // 保留最近 7 天（同一天手动备份的也算在那一天里）
  const days = [...new Set(fs.readdirSync(base).map(x => x.slice(0, 10)).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)))].sort();
  for (const old of days.slice(0, Math.max(0, days.length - (opts.keep || 7)))) for (const x of fs.readdirSync(base)) if (old !== opts.preserveDay && x.startsWith(old)) fs.rmSync(path.join(base, x), { recursive: true, force: true });
  return { dir, files: n };
}
function listBackups(root) {
  const base = path.join(root, 'backups', 'daily'); let list = []; try { list = fs.readdirSync(base).filter(x => /^\d{4}-\d{2}-\d{2}/.test(x)).sort().reverse(); } catch {}
  return list.map(name => { const dir = path.join(base, name); const files = DAILY.filter(f => fs.existsSync(path.join(dir, f))); let at = 0; try { at = fs.statSync(dir).mtimeMs; } catch {} return { name, dir, files, at }; });
}
// 从备份恢复：先把现在的再备份一份（恢复错了还能回来），再把备份里的文件放回去
function restoreBackup(root, name) {
  const dir = path.join(root, 'backups', 'daily', name);
  if (!/^\d{4}-\d{2}-\d{2}(_\d{6}(_\d{4,})?)?$/.test(name) || !fs.existsSync(dir)) throw new Error('没找到这个备份');
  const files = DAILY.filter(f => fs.existsSync(path.join(dir, f)));
  if (!files.length) throw new Error('备份中没有可恢复的文件');
  const before = dailyBackup(root, { manual: true, preserveDay: name.slice(0, 10) });
  const stage = fs.mkdtempSync(path.join(root, '.restore-'));
  const applied = [];
  try {
    for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(stage, f));
    for (const f of files) {
      fs.renameSync(path.join(stage, f), path.join(root, f));
      applied.push(f);
    }
    return { restored: applied.length, before: before.dir };
  } catch (error) {
    let rollbackFailed = false;
    for (const f of applied.reverse()) {
      try {
        const original = path.join(before.dir, f), live = path.join(root, f);
        if (fs.existsSync(original)) {
          fs.copyFileSync(original, path.join(stage, f));
          fs.renameSync(path.join(stage, f), live);
        } else fs.unlinkSync(live);
      } catch { rollbackFailed = true; }
    }
    if (rollbackFailed) throw new Error('恢复中断且部分文件未能撤销。恢复前的副本位于 ' + before.dir);
    throw error;
  } finally {
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
  }
}

// ---------- 诊断包：日志、版本、各浏览器状态；不带密钥、PIN、聊天内容、客户资料
const SECRET = /key|token|secret|password|passwd|pin|cookie|proxy/i;
function sanitize(v, depth = 0) {
  if (depth > 8) return '…';
  if (Array.isArray(v)) return v.slice(0, 200).map(x => sanitize(x, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (SECRET.test(k)) out[k] = x ? '（已隐藏）' : x;
      else if (/^notes?$|^icon$|^img$/i.test(k)) out[k] = x && typeof x === 'object' ? '（' + Object.keys(x).length + ' 项，已省略）' : x ? '（已省略）' : x;
      else out[k] = sanitize(x, depth + 1);
    }
    return out;
  }
  if (typeof v === 'string' && /^data:/.test(v)) return '（图片，已省略）';
  return v;
}
function tail(file, bytes) { try { const st = fs.statSync(file), fd = fs.openSync(file, 'r'), n = Math.min(bytes, st.size), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd); return b; } catch { return null; } }
const TECH = ['gpu reset', 'hy runtime', 'resource', 'ime lift', 'translate health', 'user mark', 'ime typing on commander', 'background saver', 'restore', 'focus owner', 'ime focus back from frame', 'switch', 'input wake side effect', 'input wake ok', 'input wake no reply', 'input wake stopped', 'input shortcut', 'ime focus/caret', 'slow reveal', 'slow native', 'frame inset', 'own bar top', 'hy exit', 'hy error', 'reload failed page'];
function diagnosticLog(buffer) {
  if (!buffer) return null;
  const events = ['main thread stall', 'child process gone', 'uncaught', 'unhandled rejection',
    'input wake failed', 'input wake gave up', 'theme transition', 'theme front slow',
    'ads startup', 'shutdown', 'refresh', 'build', 'UPDATE VERIFIED', 'UPDATE NOT VERIFIED'];
  const times = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{3}Z)?)[ ]+(.*)$/;
  const lines = buffer.toString('utf8').split(/\r?\n/).filter(Boolean);
  const safe = [];
  for (const line of lines) {
    const match = times.exec(line);
    if (!match) continue;
    const event = events.find(name => match[2] === name || match[2].startsWith(name + ' ') || match[2].startsWith(name + '.'));
    if (event) { safe.push(match[1] + ' ' + event); continue; }
    // R54b：切窗口 / 输入法 / 卡顿的技术记录也带上，否则这类问题从诊断包里看不出来。
    // 只留小写英文词和 5 位以内的数字（类型、毫秒、结果），环境名、号码、窗口标题一律去掉。
    const tech = TECH.find(name => match[2].startsWith(name + ' '));
    if (tech) safe.push(match[1] + ' ' + tech + ' ' + match[2].slice(tech.length + 1).split(/\s+/).filter(w => /^[a-z][a-z0-9/_\-]*$/.test(w) || /^-?\d{1,5}$/.test(w)).join(' '));
  }
  return '采样行数 ' + lines.length + '，识别事件 ' + safe.length + '\n' + safe.slice(-1500).join('\n');
}

function safeState(state = {}) {
  const scalar = (o, keys) => Object.fromEntries(keys.filter(k =>
    typeof o?.[k] === 'boolean' || Number.isFinite(o?.[k])).map(k => [k, o[k]]));
  const versions = Object.fromEntries(['electron','chrome','node','os'].filter(k =>
    typeof state.versions?.[k] === 'string' && /^\d+(?:\.\d+){0,4}$/.test(state.versions[k])).map(k => [k, state.versions[k]]));
  return {
    versions: { ...versions, ...scalar(state.versions, ['dpi']) },
    theme: ['light','dark'].includes(state.theme) ? state.theme : undefined,
    engines: scalar(state.engines, ['chrome','ads','bit','signal','adsInstalled','bitInstalled']),
    hy: scalar(state.hy, ['installed','running','busy','progress']),
    crmSync: scalar(state.crmSync, ['contacts','browsers','rev']),
    tabs: (Array.isArray(state.tabs) ? state.tabs : []).map(t => ({
      type: ['chrome','ads','bit','adsui','capture','signal'].includes(t?.type) ? t.type : 'other',
      ...scalar(t, ['parked','deferred','topH','nativeBar','conn','themePages'])
    })),
  };
}
function diagnosticZip(root, extra = {}) {
  const entries = [];
  const add = (name, data) => { if (data != null) entries.push({ name, data }); };
  add('commander.log', diagnosticLog(tail(path.join(root, 'commander.log'), 3 * 1024 * 1024)));
  add('commander.1.log', diagnosticLog(tail(path.join(root, 'commander.1.log'), 1024 * 1024)));
  try {
    const c = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
    add('设置摘要.json', JSON.stringify({
      theme: ['light','dark'].includes(c.theme) ? c.theme : undefined,
      restoreOnStart: c.restoreOnStart === true, adsServiceMode: c.adsServiceMode === true,
      adsCount: Array.isArray(c.adsWorkspaces) ? c.adsWorkspaces.length : 0,
      bitCount: Array.isArray(c.bitWorkspaces) ? c.bitWorkspaces.length : 0,
    }, null, 2));
  } catch { add('config-读取失败.txt', '无法读取设置。'); }
  add('Signal-update-report.txt', diagnosticLog(tail(path.join(root, 'Signal-web', 'signal-update-report.txt'), 512 * 1024)));
  add('LocalHY-运行日志.txt', diagnosticLog(tail(path.join(root, 'LocalHY', 'server.log'), 512 * 1024)));
  const versions = {};
  for (const key of ['bridge', 'panel']) if (Number.isInteger(extra.versions?.[key])) versions[key] = extra.versions[key];
  try { versions.patch = JSON.parse(fs.readFileSync(path.join(root, 'resources/app/patch/manifest.json'), 'utf8')).version; } catch {}
  try { versions.commander = buildOf(fs.readFileSync(path.join(root, 'resources/app/main.js'), 'utf8')); } catch {}
  const lu = lastUpdate(root); if (lu) versions.lastUpdate = { at: lu.at, from: lu.from, to: lu.to };
  add('版本.json', JSON.stringify(versions, null, 2));
  add('状态（已隐藏密钥）.json', JSON.stringify(safeState(extra.state), null, 2));
  // R58：体检记下的异常，只有类型 / 级别 / 时间 / 次数
  // R61：显卡驱动被重置的时间（系统日志 Display 4101，最近 2 天）
  if (Array.isArray(extra.gpuResets)) add('显卡驱动重置.txt', (extra.gpuChecked ? '查询时间：' + new Date(extra.gpuChecked).toISOString() + '\n' : '还没查询\n') + (extra.gpuResets.length ? extra.gpuResets.filter(x => /^\d{4}-\d\d-\d\dT[\d:.]+Z?$/.test(x)).join('\n') : '最近 2 天没有'));
  if (Array.isArray(extra.health)) add('体检记录.json', JSON.stringify(extra.health.filter(x => x && /^[a-z-]{1,20}$/.test(x.kind) && /^(info|warn|bad)$/.test(x.level)).map(x => ({ kind: x.kind, level: x.level, first: String(x.first).slice(0, 30), last: String(x.last).slice(0, 30), count: Number(x.count) || 0 })), null, 2));
  add('说明.txt', '出海指挥舱诊断包 · ' + new Date().toLocaleString() + '\r\n包含：近期日志事件摘要、版本号、设置摘要、各浏览器连接状态。\r\n不包含：聊天内容、客户跟进、浏览器里的账号和 Cookie。\r\n');
  return writeZip(entries);
}

module.exports = { readZip, writeZip, crc32, planUpdate, applyUpdate, rollback, lastUpdate, pruneUpdates, dailyBackup, listBackups, restoreBackup, diagnosticZip, sanitize, buildOf, KEEP };
