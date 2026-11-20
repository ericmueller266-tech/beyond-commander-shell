/* Beyond Translator · voice transcription for Messenger / Instagram / TextNow / Google Voice / Snapchat.
   Mirrors bt-wa-audio.js: the content script asks, this worker reads the audio from that tab's page
   (MAIN world) and forwards it to the local transcription service through the panel (127.0.0.1:7790).
   Results are scoped to (browser profile, workspace partition, site), so spaces never see each other's. */
(function (root) {
 'use strict';
 const ORIGINS = new Set(['https://www.messenger.com', 'https://www.facebook.com', 'https://www.instagram.com', 'https://instagram.com', 'https://voice.google.com', 'https://www.textnow.com', 'https://web.snapchat.com', 'https://www.snapchat.com']);
 const MAX = 25 * 1024 * 1024;
 const ID = /^bt:[A-Za-z0-9]{8,80}$/;

 // Serialized into the page. Keep every helper local to this function.
 async function readVoiceInPage(voiceId, metadataOnly) {
  const MAX = 25 * 1024 * 1024;
  const row = [...document.querySelectorAll('[data-bt-voice-id]')].find(n => n.getAttribute('data-bt-voice-id') === voiceId);
  if (!row) return { ok: false, error: '原语音消息已离开页面，请回到该消息后重试' };
  if (metadataOnly) return { ok: true, voiceId };
  // R52: a voice message's <audio>, or a video message's <video> (own messages too)
  const audio = row.matches('audio,video') ? row : (row.querySelector('audio') || row.querySelector('video'));
  const isVideo = !!audio && audio.tagName === 'VIDEO';
  const src = audio ? (audio.currentSrc || audio.src || (audio.querySelector('source') || {}).src || '') : '';
  if (!src) return { ok: false, error: isVideo ? '请先点一下播放这段视频（加载出来即可，可以马上暂停），再点“转写视频”。' : '请先点一下播放这条语音（加载出来即可，可以马上暂停），再点“转写英文”。' };
  try {
   const response = await fetch(src, { credentials: 'include', signal: AbortSignal.timeout(15000) });
   if (!response.ok) throw Error('http');
   const blob = await response.blob();
   if (!blob.size || blob.size > MAX) return { ok: false, error: isVideo ? '仅支持 25 MB 以内的视频' : '仅支持 25 MB 以内的语音消息' };
   const bytes = new Uint8Array(await blob.arrayBuffer());
   if (!row.isConnected || row.getAttribute('data-bt-voice-id') !== voiceId) return { ok: false, error: '原语音消息已变化，请回到该消息后重试' };
   let binary = ''; for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
   return { ok: true, audio: btoa(binary), contentType: blob.type || '', voiceId };
  } catch {
   // Cross-site media servers usually refuse page fetches (CORS); their links are signed, so the extension can fetch them.
   if (/^https:\/\//.test(src)) return { ok: false, fetchUrl: src, voiceId };
   // A blob: made from a stream (MediaSource) can't be read back; nothing to download either.
   return { ok: false, error: isVideo ? '这段视频是边下边播的，网页里读不出完整文件。请在手机上转写，或下载后再试' : '语音读取失败，请先确认这条语音可以正常播放' };
  }
 }
 function privateHost(h) { return /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$)|\.local$/i.test(h); }
 async function fetchInWorker(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || privateHost(u.hostname)) throw Error('语音地址无效');
  const response = await fetch(u.href, { credentials: 'omit', redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('语音下载失败（' + response.status + '），请先播放一下再试');
  if (Number(response.headers.get('content-length')) > MAX) throw Error('仅支持 25 MB 以内的语音消息');
  const buf = new Uint8Array(await response.arrayBuffer());
  if (!buf.length || buf.length > MAX) throw Error('仅支持 25 MB 以内的语音消息');
  let binary = ''; for (let i = 0; i < buf.length; i += 32768) binary += String.fromCharCode(...buf.subarray(i, i + 32768));
  return { audio: btoa(binary), contentType: (response.headers.get('content-type') || '').split(';')[0] };
 }
 // The local service accepts audio/* only; ffmpeg sniffs the real container, so map video/mp4 etc. to an audio label.
 function audioType(t) {
  t = String(t || '').toLowerCase();
  if (/^audio\/[a-z0-9.+-]+$/.test(t) || t === 'application/ogg') return t;
  if (/mp4|m4a|quicktime|mpeg4|aac/.test(t)) return 'audio/mp4';
  if (/webm/.test(t)) return 'audio/webm';
  if (/mpeg|mp3/.test(t)) return 'audio/mpeg';
  if (/wav/.test(t)) return 'audio/wav';
  return 'audio/ogg';
 }
 const originOf = url => { try { return new URL(url).origin; } catch { return ''; } };
 const validSender = (sender, id) => sender.id === id && sender.frameId === 0 && Number.isInteger(sender.tab?.id) && ORIGINS.has(originOf(sender.url));
 async function scopeFor(chrome, sender) {
  const tab = await chrome.tabs.get(sender.tab.id), profile = await chrome.waveboxProfilesPrivate.getCurrentProfile();
  const origin = originOf(tab.url);
  if (!ORIGINS.has(origin) || origin !== originOf(sender.url)) throw Error('网页已切换，请回到聊天页面后重试');
  if (typeof profile?.id !== 'string' || !profile.id || profile.id.length > 256) throw Error('无法确认浏览器身份，未读取其他工作区的转写结果');
  const partition = typeof tab.partitionId === 'string' ? ['partition', tab.partitionId] : typeof sender.documentId === 'string' && sender.documentId ? ['document', sender.documentId] : null;
  if (!partition) throw Error('无法确认实际工作区，请刷新页面后重试');
  const bytes = new TextEncoder().encode(JSON.stringify([profile.id, partition, origin]));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
 }
 function install(chrome, localRequest) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
   if (message?.channel !== '__bt_web_audio_v1') return;
   if (!validSender(sender, chrome.runtime.id)) { respond({ ok: false, error: '此入口仅供翻译器内的聊天网站使用' }); return; }
   Promise.resolve().then(async () => {
    const op = message.op;
    if (!['status', 'install', 'cancel-install', 'start', 'read', 'cancel'].includes(op)) throw Error('语音操作无效');
    if (['status', 'install', 'cancel-install'].includes(op)) return { ok: true, value: await localRequest({ op, scope: await scopeFor(chrome, sender) }, chrome) };
    if (typeof message.voiceId !== 'string' || !ID.test(message.voiceId)) throw Error('语音消息标识无效');
    const scope = await scopeFor(chrome, sender), body = { op, scope, messageId: message.voiceId };
    if (op === 'start' || op === 'read') {
     const target = sender.documentId ? { tabId: sender.tab.id, documentIds: [sender.documentId] } : { tabId: sender.tab.id, frameIds: [0] };
     const rows = await chrome.scripting.executeScript({ target, world: 'MAIN', func: readVoiceInPage, args: [message.voiceId, op === 'read'] });
     let audio = rows?.[0]?.result;
     if (op === 'start' && audio && !audio.ok && audio.fetchUrl && audio.voiceId === message.voiceId) audio = { ok: true, voiceId: message.voiceId, ...(await fetchInWorker(audio.fetchUrl)) };
     if (!audio?.ok || audio.voiceId !== message.voiceId) { await localRequest({ op: 'cancel', scope, messageId: message.voiceId }, chrome).catch(() => {}); throw Error(audio?.error || '原语音消息已变化，未显示转写结果'); }
     if (await scopeFor(chrome, sender) !== scope) throw Error('工作区已变化，未保存转写结果');
     if (op === 'start') { body.audio = audio.audio; body.contentType = audioType(audio.contentType); }
    }
    return { ok: true, value: await localRequest(body, chrome) };
   }).then(respond, error => respond({ ok: false, error: error?.message || '转写失败，请重试' }));
   return true;
  });
 }
 const api = { readVoiceInPage, validSender, scopeFor, audioType, fetchInWorker, install, ORIGINS };
 if (typeof module === 'object' && module.exports) module.exports = api;
 else { root.BTWebAudioAll = api; if (root.BTWebAudio492?.localRequest) install(root.chrome, root.BTWebAudio492.localRequest); }
})(globalThis);
