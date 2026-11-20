/* Beyond Translator · voice-message transcription for every chat site other than WhatsApp
   (Messenger, Instagram, TextNow, Google Voice, Snapchat). R52: also video messages, and your own sent
   voice / video messages (the button sits under every voice or video in the chat, whoever sent it). Same local whisper service and the same
   buttons as the WhatsApp version; the audio is read only when you press “转写英文”, in this page,
   and sent only to the local service on 127.0.0.1. */
(() => {
 'use strict';
 const HOSTS = /^(?:www\.messenger\.com|www\.facebook\.com|www\.instagram\.com|instagram\.com|voice\.google\.com|www\.textnow\.com|web\.snapchat\.com|www\.snapchat\.com)$/;
 if (location.protocol !== 'https:' || !HOSTS.test(location.hostname) || window.top !== window) return;
 const ROW = 'gv-message-item,gv-voicemail-item,gv-call-item,[role="row"],[role="listitem"],[role="gridcell"],li,[class*="message" i],[class*="bubble" i]';
 const PLAY = 'button,[role="button"]';
 const PLAY_LABEL = /play|播放|voice|audio|语音|voicemail|语音信箱|listen/i;
 const DURATION = /(?:^|\s)\d{1,2}:\d{2}(?:\s|$)/;
 const entries = new Map(); let scanning = false, suspended = false, scanTimer = null;
 const request = async (op, voiceId) => { const r = await chrome.runtime.sendMessage({ channel: '__bt_web_audio_v1', op, voiceId }); if (!r?.ok) throw Error(r?.error || '本地语音服务未连接，请确认总启动器已打开'); return r.value; };
 const node = (tag, text, parent) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; parent?.append(e); return e; };
 const own = el => !!el?.closest?.('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay],.bt-web-transcription');
 const newId = () => 'bt:' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36));
 async function stableId(audio) {
  const src = audio && (audio.currentSrc || audio.src || audio.querySelector?.('source')?.src || '');
  if (!/^https:/.test(src)) return newId();
  try { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(location.host + '|' + src.split('?')[0])); return 'bt:' + [...new Uint8Array(d)].slice(0, 20).map(n => n.toString(16).padStart(2, '0')).join(''); } catch { return newId(); }
 }
 function rowOf(el) {
  const r = el.closest(ROW);
  if (r && r !== document.body && r.getBoundingClientRect().height < innerHeight * 0.8) return r;
  let n = el; for (let i = 0; i < 4 && n.parentElement && n.parentElement !== document.body; i++) n = n.parentElement;
  return n;
 }
 // R52：只在聊天页面里找（Instagram / Facebook 首页、快拍、Reels 上的视频不加按钮）
 function chatPage() {
  const h = location.hostname, p = location.pathname;
  if (/instagram\.com$/.test(h)) return /^\/direct\//.test(p);
  if (h === 'www.facebook.com') return /^\/messages\//.test(p);
  if (h === 'www.messenger.com') return !/^\/(?:videos|stories|reel)/.test(p);
  return true;
 }
 // R52：视频消息。去掉动图 / 表情（自动循环播放、静音的那种）、太小的（头像、贴纸）、全屏看图看视频的大窗口、视频通话
 function videoMessage(v) {
  if (own(v) || v.closest('[role="dialog"][aria-modal="true"]')) return false;
  if (v.loop && (v.muted || v.autoplay)) return false;
  const r = v.getBoundingClientRect(); if (r.width && r.height && (r.width < 90 || r.height < 60)) return false;
  if (r.height > innerHeight * 0.8) return false;
  const lab = [v.getAttribute('aria-label'), v.closest('[aria-label]')?.getAttribute('aria-label')].join(' ');
  if (/gif|sticker|贴纸|动图|call|通话/i.test(lab)) return false;
  return true;
 }
 // A voice message = an <audio> element in a message, or a play button next to a duration like 0:12 (players that only create <audio> on play).
 // R52: a video message = a <video> in a message (incoming or your own).
 function candidates() {
  const rows = new Map();
  if (!chatPage()) return rows;
  for (const a of document.querySelectorAll('audio')) { if (own(a)) continue; const row = rowOf(a); if (row && !own(row)) rows.set(row, { audio: a, trigger: a }); }
  for (const v of document.querySelectorAll('video')) { if (!videoMessage(v)) continue; const row = rowOf(v); if (row && !own(row) && !rows.has(row)) rows.set(row, { audio: v, trigger: v, video: true }); }
  for (const b of document.querySelectorAll(PLAY)) {
   if (own(b)) continue;
   const label = [b.getAttribute('aria-label'), b.getAttribute('title'), b.getAttribute('data-testid')].join(' ');
   if (!PLAY_LABEL.test(label) || /video|视频|call|通话|record|录制/i.test(label)) continue;
   const row = rowOf(b);
   if (!row || own(row) || rows.has(row) || row.querySelector('video,[contenteditable]:not([contenteditable="false"]),textarea')) continue;
   if (!DURATION.test(' ' + (row.innerText || '').replace(/\s+/g, ' ') + ' ')) continue;
   rows.set(row, { audio: null, trigger: b });
  }
  return rows;
 }
 function settings() {
  if (document.getElementById('bt-web-transcription-settings')) return;
  const overlay = node('div'), panel = node('section', undefined, overlay); overlay.id = 'bt-web-transcription-settings'; overlay.dataset.trOwned = '1'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '本地语音转写设置');
  node('strong', '本地语音转写 · 英文', panel); node('p', '自动识别语音语言并转为英文。识别在本机完成，不发送聊天消息。你发的、对方发的语音和视频都可以转。支持 25 MB、10 分钟以内的语音和视频。', panel);
  const status = node('p', '正在检查组件…', panel), actions = node('div', undefined, panel), install = node('button', '下载并启用本地组件', actions), cancel = node('button', '取消下载', actions), close = node('button', '关闭', actions); let timer, closed = false, busy = false;
  for (const b of [install, cancel, close]) b.type = 'button';
  function finish() { closed = true; clearTimeout(timer); overlay.remove(); document.removeEventListener('keydown', key, true); }
  function key(e) { if (e.key === 'Escape') { e.stopImmediatePropagation(); finish(); } }
  close.onclick = finish; overlay.onclick = e => { if (e.target === overlay) finish(); }; document.addEventListener('keydown', key, true); document.documentElement.append(overlay);
  async function refresh() { if (closed) return; try { const s = await request('status'); if (closed) return; status.textContent = s.ready ? '组件已就绪，关闭后点语音或视频下方的“转写”。' : s.state === 'installing' ? (s.stage || '下载中') + ' ' + (s.percent || 0) + '%' : s.error || '首次启用需下载本地组件（约 260 MB）。'; install.hidden = s.ready || s.state === 'installing'; cancel.hidden = s.state !== 'installing'; if (s.state === 'installing') timer = setTimeout(refresh, 2000); } catch (e) { status.textContent = e.message; } }
  install.onclick = async () => { if (busy) return; busy = true; install.disabled = true; try { await request('install'); await refresh(); } catch (e) { status.textContent = e.message; } finally { busy = false; install.disabled = false; } };
  cancel.onclick = async () => { try { await request('cancel-install'); await refresh(); } catch (e) { status.textContent = e.message; } }; refresh();
 }
 // The widget goes inside the message bubble (the row's child that holds the player), below the player.
 function hostFor(row, trigger) {
  let n = trigger && row.contains(trigger) ? trigger : null;
  while (n && n.parentElement && n.parentElement !== row) n = n.parentElement;
  return n && n !== trigger && n.nodeType === 1 && !/^(AUDIO|BUTTON|SPAN)$/.test(n.tagName) ? n : row;
 }
 function attach(row, voiceId, trigger, video = false) {
  row.setAttribute('data-bt-voice-id', voiceId);
  const root = node('section'); root.className = 'bt-web-transcription'; root.dataset.trOwned = '1'; root.setAttribute('aria-label', '语音转写英文');
  const controls = node('div', undefined, root), start = node('button', '转写英文', controls), cancel = node('button', '取消', controls), copy = node('button', '复制英文', controls), setup = node('button', '转写设置', controls), status = node('small', '', root), result = node('p', '', root);
  for (const b of [start, cancel, copy, setup]) b.type = 'button'; cancel.hidden = copy.hidden = result.hidden = setup.hidden = true; status.setAttribute('aria-live', 'polite');
  if (video) { start.textContent = '转写视频'; root.setAttribute('aria-label', '视频转写英文'); }
  for (const ev of ['click', 'mousedown', 'pointerdown', 'keydown']) root.addEventListener(ev, e => e.stopPropagation());
  const item = { root, row, voiceId, timer: null, generation: 0, readGeneration: 0, preparing: false, busy: false, state: 'idle' }; entries.set(voiceId, item); hostFor(row, trigger).append(root);
  const valid = visit => root.isConnected && row.getAttribute('data-bt-voice-id') === voiceId && item.generation === visit;
  function show(value) {
   if (value.messageId && value.messageId !== voiceId) throw Error('转写消息已变化，未显示其他消息的结果');
   item.state = value.state; item.busy = value.state === 'working'; start.textContent = value.state === 'done' ? '重新转写' : video ? '转写视频' : '转写英文'; setup.hidden = value.state !== 'error'; start.disabled = item.busy; cancel.hidden = !item.busy;
   status.textContent = item.busy ? '本机识别中，可继续聊天…' : value.state === 'error' ? (value.error || '识别失败，可重试') : value.state === 'done' ? '英文自动转写 · 请核对原音频' : '';
   if (value.state === 'done') { result.textContent = value.text || ''; result.hidden = copy.hidden = !value.text; }
   if (item.busy && !suspended) item.timer = setTimeout(poll, 1800);
  }
  item.resume = () => { clearTimeout(item.timer); if (item.busy && !item.preparing) poll(); };
  async function poll() { if (suspended) return; const visit = item.generation, check = ++item.readGeneration; if (!valid(visit)) return; try { const v = await request('read', voiceId); if (valid(visit) && check === item.readGeneration) show(v); } catch (e) { if (valid(visit) && check === item.readGeneration) { status.textContent = e.message; start.disabled = false; item.busy = false; cancel.hidden = true; } } }
  start.onclick = async e => {
   e.preventDefault(); if (item.busy) return; clearTimeout(item.timer); const visit = ++item.generation; item.preparing = true; item.busy = true; start.disabled = true; status.textContent = '准备语音…';
   try {
    if (item.state === 'done') { await request('cancel', voiceId); result.hidden = copy.hidden = true; result.textContent = ''; }
    else { const saved = await request('read', voiceId); if (!valid(visit)) return; if (['working', 'done'].includes(saved.state)) { show(saved); return; } }
    const runtime = await request('status'); if (!valid(visit)) return; if (!runtime.ready) { settings(); setup.hidden = false; throw Error('启用本地组件后，再点一次“' + (video ? '转写视频' : '转写英文') + '”。'); }
    const value = await request('start', voiceId); if (valid(visit)) show(value);
   } catch (error) { if (valid(visit)) { status.textContent = error.message; item.busy = false; start.disabled = false; cancel.hidden = true; setup.hidden = false; } } finally { item.preparing = false; }
  };
  cancel.onclick = async () => { clearTimeout(item.timer); const visit = ++item.generation; try { await request('cancel', voiceId); if (valid(visit)) { item.state = 'idle'; item.busy = false; start.disabled = false; cancel.hidden = true; status.textContent = '已取消'; } } catch (error) { if (valid(visit)) { status.textContent = '取消尚未确认，继续检测：' + error.message; item.timer = setTimeout(poll, 1800); } } };
  copy.onclick = async () => { try { await navigator.clipboard.writeText(result.textContent); status.textContent = '英文已复制，不会自动发送'; } catch { status.textContent = '复制失败，请手动选择文字复制'; } };
  setup.onclick = () => settings();
 }
 async function scan() {
  scanTimer = null; if (suspended) { scanning = false; return; }
  const rows = candidates(), live = new Set();
  for (const [row, found] of rows) {
   let id = row.getAttribute('data-bt-voice-id');
   if (!id) id = await stableId(found.audio);
   live.add(id);
   const have = entries.get(id);
   if (have && have.row === row && have.root.isConnected) continue;
   if (have) { clearTimeout(have.timer); have.generation++; have.root.remove(); entries.delete(id); }
   if (!row.querySelector('.bt-web-transcription')) attach(row, id, found.trigger, !!found.video);
  }
  for (const [id, item] of entries) if (!live.has(id) || !item.root.isConnected || !item.row.isConnected) { clearTimeout(item.timer); item.generation++; item.root.remove(); entries.delete(id); }
  scanning = false;
 }
 const quiet = r => { const el = r.target?.nodeType === 1 ? r.target : r.target?.parentElement; return !!el?.closest?.('[contenteditable]:not([contenteditable="false"]),textarea,input,.bt-web-transcription,[data-tr-owned]'); };
 const kick = () => { if (!suspended && !scanning && !document.hidden) { scanning = true; scanTimer = setTimeout(scan, 400); } };
 const observer = new MutationObserver(records => { if (!records.every(quiet)) kick(); });
 document.addEventListener('visibilitychange', kick);
 document.addEventListener('play', e => { if (e.target?.tagName === 'AUDIO' || e.target?.tagName === 'VIDEO') kick(); }, true);
 addEventListener('popstate', kick); setInterval(() => { if (location.href !== kick.href) { kick.href = location.href; kick(); } }, 1500);   // R52：单页网站换页（进出私信）
 function init() {
  const style = node('style'); style.dataset.trOwned = '1';
  style.textContent = '.bt-web-transcription{min-width:230px;box-sizing:border-box;margin-top:8px;padding:8px 1px 1px;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent);font:12px/1.7 "Segoe UI","Microsoft YaHei UI",sans-serif;max-width:440px;color:inherit;text-align:left;white-space:normal}.bt-web-transcription>div{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.bt-web-transcription button{font:11px/1.6 "Segoe UI","Microsoft YaHei UI",sans-serif;border:1px solid currentColor;border-radius:6px;padding:2px 7px;background:transparent;color:inherit;opacity:.85;cursor:pointer}.bt-web-transcription button:not(:disabled):hover{opacity:1;background:#8eafd51a}.bt-web-transcription small{display:block;font-size:10px;line-height:1.7;opacity:.85;overflow-wrap:anywhere}.bt-web-transcription p{white-space:pre-wrap;user-select:text;overflow-wrap:anywhere;margin:7px 0 0;font-size:12px;line-height:1.75}.bt-web-transcription [hidden]{display:none!important}#bt-web-transcription-settings{position:fixed;inset:0;z-index:2147483500;background:#10213d80;display:grid;place-items:center}#bt-web-transcription-settings section{background:#fff;color:#172940;border:1px solid #dfe6f0;border-top:3px solid #6a9ce8;border-radius:16px;padding:24px;max-width:500px;width:85vw;font:13px/1.8 "Segoe UI","Microsoft YaHei UI",sans-serif;box-shadow:0 22px 70px #102c4833}#bt-web-transcription-settings button{background:#edf3fd;color:#2865d8;border:1px solid #dce6f5;border-radius:8px;font-size:12px;min-height:34px;padding:6px 10px;margin:4px;cursor:pointer}@media(prefers-color-scheme:dark){#bt-web-transcription-settings section{background:#162439;color:#edf3fd;border-color:#2b3d57}#bt-web-transcription-settings button{background:#233a5b;color:#b5d0f5;border-color:#355073}}';
  (document.head || document.documentElement).append(style);
  observer.observe(document.body, { childList: true, subtree: true });
  kick();
 }
 // R48：登录 / 注册页上什么都不装（不加按钮、样式、面板），登录进去以后再装。网站在登录页看不到任何翻译插件的痕迹
 function btSignInPage() { return document.readyState === 'loading' || /^\/(?:accounts\/(?:login|emailsignup|signup|password)|login|signup|register|checkpoint|recover|reg\/)/i.test(location.pathname) ||
     !!document.querySelector('input[type="password"]') || (location.hostname === 'web.whatsapp.com' && !document.querySelector('#side,#pane-side')); }
 function btWhenSignedIn(fn) { const go = () => (!document.body || btSignInPage()) ? setTimeout(go, 1500) : fn(); go(); }
 btWhenSignedIn(init);
 window.addEventListener('pagehide', () => { suspended = true; observer.disconnect(); clearTimeout(scanTimer); scanTimer = null; scanning = false; for (const item of entries.values()) { item.readGeneration++; clearTimeout(item.timer); } });
 window.addEventListener('pageshow', () => { if (!suspended) return; suspended = false; observer.observe(document.body, { childList: true, subtree: true }); kick(); for (const item of entries.values()) item.resume(); });
})();
