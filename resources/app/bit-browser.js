'use strict';
// 比特浏览器（BitBrowser）：本地接口 + 客户端（找程序、看进程、确认环境已关闭）。
// 本地接口：全部 POST JSON，返回 { success: true, data } 或 { success: false, msg }。
// 地址以客户端“设置 → 本地 API”里显示的为准，常见默认 http://127.0.0.1:54345。
// 窗口嵌入、未读、主题、启动 / 退出客户端的时机都在 main.js 里，和 AdsPower 走同一套。

const DEFAULT_URL = 'http://127.0.0.1:54345';

function normalizeUrl(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : 'http://' + s;
}

function createBitBrowser(deps) {
  const { getConfig, log = () => {}, run, sleep, exists, path, isWin } = deps;
  const fetchImpl = deps.fetch || globalThis.fetch;
  let base = '';

  function headers() {
    const h = { 'Content-Type': 'application/json' };
    const key = String(getConfig().bitKey || '').trim();
    if (key) { h['x-api-key'] = key; h.Authorization = 'Bearer ' + key; }   // 开了 API Key 的客户端
    return h;
  }

  async function post(url, p, body, timeout) {
    const res = await fetchImpl(url + p, { method: 'POST', headers: headers(), body: JSON.stringify(body || {}), signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`比特浏览器 HTTP 请求失败（${res.status}），操作结果未确认，请检查客户端。`);
    let data;
    try { data = await res.json(); } catch { throw new Error('比特浏览器响应格式无效，操作结果未确认。'); }
    if (!data || data.success !== true) {
      const msg = typeof data?.msg === 'string' && data.msg.trim() ? data.msg.trim().slice(0, 160) : '接口返回失败';
      const e = new Error('比特浏览器：' + msg); e.bitMsg = msg; throw e;
    }
    return data.data;
  }

  async function request(p, body, timeout = 20000) {
    if (!base) throw new Error('比特浏览器本地接口没连上：请确认客户端已打开并登录、本地 API 已开启。');
    return post(base, p, body, timeout);
  }

  // 找本地接口：先试设置里填的地址，再试默认地址。/health 不认就用 /browser/list 试一下。
  async function find() {
    const cands = [...new Set([getConfig().bitUrl, DEFAULT_URL].map(normalizeUrl).filter(Boolean))];
    for (const u of cands) {
      try { await post(u, '/health', {}, 2500); base = u; return true; }
      catch (e) {
        try { await post(u, '/browser/list', { page: 0, pageSize: 1 }, 2500); base = u; return true; }
        catch (e2) { log('bit api not ready', u, e2.message); }
      }
    }
    base = ''; return false;
  }

  // 全部环境（每页最多 100 个，翻页拿完；最多 5000 个）
  async function listAll() {
    const out = [];
    for (let page = 0; page < 50; page++) {
      const d = await request('/browser/list', { page, pageSize: 100 }, 20000);
      const list = Array.isArray(d?.list) ? d.list : [];
      out.push(...list);
      const total = Number(d?.totalNum);
      if (list.length < 100 || (Number.isFinite(total) && out.length >= total)) break;
    }
    return out;
  }

  const profileOf = r => ({ id: String(r?.id || ''), name: String(r?.name || ''), seq: String(r?.seq ?? ''), remark: String(r?.remark || ''), group: String(r?.groupName || '') });

  // 打开：queue 让客户端自己排队（同时开好几个不会报并发错误）；返回 { ws, http, pid, seq, name, ... }
  async function open(id, args = []) {
    return request('/browser/open', { id: String(id), queue: true, args: args.map(String) }, 120000);
  }

  async function close(id) { return request('/browser/close', { id: String(id) }, 30000); }

  // 新建环境：名称、备注，可选代理（不填就是不使用代理）；指纹交给比特浏览器按默认随机生成
  async function create({ name, remark = '', proxy = null }) {
    const n = String(name || '').trim().slice(0, 60);
    if (!n) throw new Error('环境名称不能为空。');
    const body = { name: n, remark: String(remark || '').slice(0, 200), proxyMethod: 2, proxyType: 'noproxy', host: '', port: '', proxyUserName: '', proxyPassword: '', browserFingerPrint: {} };
    if (proxy && proxy.type && proxy.type !== 'noproxy') {
      const type = String(proxy.type).toLowerCase();
      if (!['http', 'https', 'socks5', 'ssh'].includes(type)) throw new Error('代理类型只支持 HTTP、HTTPS、SOCKS5、SSH。');
      const host = String(proxy.host || '').trim(), port = String(proxy.port || '').trim();
      if (!host || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('代理地址或端口不正确。');
      Object.assign(body, { proxyType: type, host, port, proxyUserName: String(proxy.user || ''), proxyPassword: String(proxy.pass || '') });
    }
    const d = await request('/browser/update', body, 30000);
    const id = typeof d === 'string' ? d : (d?.id || d?.browserId || '');
    if (!id) throw new Error('比特浏览器：创建结果里没有环境编号，结果未确认，请到比特浏览器里查看。');
    return { id: String(id), seq: String(d?.seq ?? ''), name: n, remark: body.remark };
  }

  // 还在运行的环境：返回 { 环境ID: 进程号 }
  async function alivePids(ids) {
    const d = await request('/browser/pids/alive', { ids: ids.map(String) }, 10000);
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  }

  // 退出前确认这些环境都已关闭（比特浏览器关环境时要保存 Cookie / 登录状态）。
  // 查询出错 = 不确定，返回 false：调用方此时不能强制结束客户端。
  async function waitClosed(ids, limitMs = 15000) {
    const want = [...new Set(ids.filter(Boolean).map(String))];
    if (!want.length) return true;
    if (!base) { log('bit envs state unknown', want.join(','), 'api unavailable'); return false; }
    const until = Date.now() + limitMs;
    while (Date.now() < until) {
      let alive;
      try { alive = await alivePids(want); } catch (e) { log('bit envs state unknown', want.join(','), e.message); return false; }
      const left = want.filter(id => Number(alive[id]) > 0);
      if (!left.length) return true;
      await sleep(800);
    }
    log('bit envs still closing', want.join(','));
    return false;
  }

  // 客户端进程（主程序名 BitBrowser*.exe / 比特浏览器*.exe）。
  // 已知程序路径时按程序名过滤、只读进程号：中文 Windows 上 tasklist 输出是 GBK，读成 UTF-8 后中文名会乱码，
  // 按名字匹配就认不出“比特浏览器.exe”；过滤条件走命令行参数（Unicode），不受影响。
  const CLIENT_RE = /^(bitbrowser|比特浏览器)[^\\/]*\.exe$/i;
  const pidsFromCsv = out => String(out).split(/\r?\n/).map(l => l.match(/^"[^"]*","(\d+)"/)).filter(Boolean).map(m => Number(m[1])).filter(n => n > 0);
  async function clientPids() {
    if (!isWin) return [];
    // R66：指挥舱自己读进程列表（Unicode，中文程序名“比特浏览器.exe”也认得出），不再每次起 tasklist
    if (typeof deps.processes === 'function') {
      try {
        const rows = await deps.processes();
        if (Array.isArray(rows) && rows.length) {
          const exe = getConfig().bitExe, image = exe ? path.basename(exe).toLowerCase() : '';
          return [...new Set(rows.filter(r => image ? r.name === image : CLIENT_RE.test(r.name)).map(r => r.pid))];
        }
      } catch {}
    }
    const exe = getConfig().bitExe;
    if (exe) {
      const image = path.basename(exe);
      return [...new Set(pidsFromCsv(await run('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${image}`])))];
    }
    const out = await run('tasklist', ['/FO', 'CSV', '/NH']);
    const pids = [];
    for (const line of String(out).split(/\r?\n/)) { const m = line.match(/^"([^"]+)","(\d+)"/); if (m && CLIENT_RE.test(m[1])) pids.push(Number(m[2])); }
    return pids;
  }

  // 找客户端程序：正在运行的 → 注册表卸载信息 → 常见安装位置
  async function findExe() {
    const cfg = getConfig();
    if (cfg.bitExe && exists(cfg.bitExe)) return cfg.bitExe;
    if (!isWin) return '';
    // 输出用 UTF-8：比特浏览器常装在带中文的路径里（如 ...\\比特浏览器\\），默认的 GBK 输出读回来是乱码，会以为没装
    const ps = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$p = Get-CimInstance Win32_Process | Where-Object { ($_.Name -like 'BitBrowser*' -or $_.Name -like '比特浏览器*') -and $_.ExecutablePath } | Select-Object -First 1 -ExpandProperty ExecutablePath
if ($p) { $p; exit }
$keys = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*', 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
foreach ($e in (Get-ItemProperty $keys | Where-Object { $_.DisplayName -like '*BitBrowser*' -or $_.DisplayName -like '*比特浏览器*' })) {
  if ($e.DisplayIcon) { $i = ($e.DisplayIcon -split ',')[0].Trim('"'); if ($i -like '*.exe' -and $i -notlike '*uninst*' -and (Test-Path -LiteralPath $i)) { $i; exit } }
  if ($e.InstallLocation) { $f = Get-ChildItem -LiteralPath $e.InstallLocation -Filter '*.exe' | Where-Object { $_.Name -match '^(BitBrowser|比特浏览器)' -and $_.Name -notmatch 'uninst' } | Select-Object -First 1; if ($f) { $f.FullName; exit } }
}`;
    let out = '';
    try { out = String(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')])).trim().split(/\r?\n/)[0] || ''; }
    catch (e) { log('bit exe lookup', e.message); }
    const bases = [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs'), process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
    const exe = [out, ...bases.flatMap(b => [path.join(b, 'BitBrowser', 'BitBrowser.exe'), path.join(b, '比特浏览器', '比特浏览器.exe')])]
      .find(f => f && /\.exe$/i.test(f) && !/uninst/i.test(f) && exists(f)) || '';
    return exe;
  }

  return { find, request, listAll, profileOf, open, close, create, alivePids, waitClosed, clientPids, findExe, normalizeUrl, pidsFromCsv, get base() { return base; }, DEFAULT_URL };
}

module.exports = { createBitBrowser, normalizeUrl, DEFAULT_URL };
