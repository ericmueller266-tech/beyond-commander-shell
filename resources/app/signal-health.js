'use strict';

// The account panel already records which local bridges it owns. Probe only those
// accounts (plus starts in progress), without waking Signal or enumerating OS processes.
const labels = {
  online: '在线', stopped: '账号未启动', starting: '正在连接', linking: '待关联',
  verification: '待验证', offline: '桌面端离线', unknown: '状态待确认',
  networkUnknown: '桌面网络待确认', recovery: '需检查桌面端', failed: '启动失败'
};
const portOK = port => Number.isInteger(port) && port > 0 && port <= 65535;
async function readLocal(port, route) {
  const response = await fetch('http://127.0.0.1:' + port + route, {
    signal: AbortSignal.timeout(1200), redirect: 'error', cache: 'no-store'
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Unexpected status'); }
  return response.json();
}
function bridgeState(row, response) {
  if (!response || !portOK(row.cdpPort) || response.cdpPort !== row.cdpPort) return 'unknown';
  if (response.status === 'ready') {
    switch (response.desktop?.state) {
      case 'online': return 'online';
      case 'offline': return 'offline';
      case 'verification': return 'verification';
      case 'connecting': return 'starting';
      default: return 'networkUnknown';
    }
  }
  if (response.status === 'recovery-required') return 'recovery';
  if (response.status === 'linking' || response.loginAvailable === true) return 'linking';
  return response.status === 'connecting' || row.starting ? 'starting' : 'unknown';
}
function createSignalMonitor(read = readLocal, now = Date.now) {
  let busy = false, offset = 0;
  const cache = new Map();
  async function poll() {
    if (busy) return null;
    busy = true;
    try {
      let panel;
      try { panel = await read(7790, '/api/cockpit-health'); }
      catch (error) {
        cache.clear();
        return { ready: false, label: error.cause?.code === 'ECONNREFUSED' ? '面板离线' : '面板状态待确认' };
      }
      if (panel?.schema !== 'beyond.signal.health.v1' || !Array.isArray(panel.accounts)) {
        cache.clear();
        return { ready: false, label: '面板状态待确认' };
      }
      const rows = panel.accounts;
      if (!rows.length) { cache.clear(); return { ready: false, label: '未添加账号' }; }
      const candidates = rows.filter(row => row && (row.managed || row.starting) && portOK(row.webPort) && portOK(row.cdpPort));
      const key = row => row.webPort + '/' + row.cdpPort;
      const active = new Set(candidates.map(key));
      for (const k of cache.keys()) if (!active.has(k)) cache.delete(k);
      const count = Math.min(12, candidates.length);
      const selected = Array.from({ length: count }, (_, i) => candidates[(offset + i) % candidates.length]);
      offset = candidates.length ? (offset + count) % candidates.length : 0;
      let index = 0;
      async function worker() {
        while (index < selected.length) {
          const row = selected[index++];
          let state;
          try { state = bridgeState(row, await read(row.webPort, '/api/status?light=1')); }
          catch { state = row.starting ? 'starting' : 'unknown'; }
          cache.set(key(row), { state, at: now() });
        }
      }
      await Promise.all(Array.from({length: Math.min(count, 3)}, worker));
      const states = rows.map(row => {
        if (!row || !portOK(row.webPort) || !portOK(row.cdpPort)) return 'unknown';
        if (!row.managed && !row.starting) return row.failed ? 'failed' : 'stopped';
        const value = cache.get(key(row));
        return value && now() - value.at < 30000 ? value.state : 'unknown';
      });
      const online = states.filter(state => state === 'online').length;
      if (online) return { ready: true, label: states.length === 1 ? '在线' : online + '/' + states.length + ' 在线' };
      if (states.every(state => state === states[0])) return { ready: false, label: labels[states[0]] };
      const issues = [...new Set(states.filter(state => state !== 'stopped'))];
      return { ready: false, label: issues.length === 1 ? labels[issues[0]] : '账号未就绪' };
    } finally { busy = false; }
  }
  return { poll };
}
module.exports = { createSignalMonitor };
