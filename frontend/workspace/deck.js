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
