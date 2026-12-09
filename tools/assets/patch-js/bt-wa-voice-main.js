// WhatsApp 语音转写取音频（网页环境，document_start）。
// 新版 WhatsApp 播放语音时不再把 <audio> 放进页面（导出的页面结构里「音频 0 个」），
// 转写原来是从页面里的 <audio> 读已解密的语音，所以一直提示「请先播放或下载这条语音」。
// 这里不碰 WhatsApp 的内部模块，只看浏览器自己的接口：
//   1. 网页把语音做成 blob 地址（URL.createObjectURL）时，记下音频 / 视频类型的 Blob；
//   2. 网页开始播放（HTMLMediaElement.play）或用 WebAudio 解码（decodeAudioData）时，
//      看此刻哪条消息的按钮变成了「暂停语音消息」，把这份音频记在那条消息名下。
// 转写时（bt-wa-audio.js 里的 readAudioInPage492）先查这里。只在内存里，最多记 60 条，不保存、不外传。
(() => {
  const w = window;
  if (w.location.hostname !== 'web.whatsapp.com' || w.__btWaVoice) return;
  const MAX = 25 * 1024 * 1024, MEDIA = /^(audio\/|video\/|application\/ogg)/i;
  const blobs = new Map();   // blob 地址 → Blob（最近 40 个音视频）
  const keep = new Map();    // 消息 data-id → Blob（最近 60 条）
  const PAUSE = 'button[aria-label*="暂停语音"],button[aria-label*="Pause voice"],button[aria-label*="Pausar mensaje de voz"],[data-icon="audio-pause"],[data-icon="ptt-pause"]';
  const playingId = () => {
    for (const b of w.document.querySelectorAll(PAUSE)) {
      const id = b.closest('[data-id]')?.getAttribute('data-id');
      if (id) return id;
    }
    return null;
  };
  const remember = blob => {
    if (!(blob instanceof w.Blob) || !blob.size || blob.size > MAX) return;
    let tries = 0;
    const tick = () => {
      const id = playingId();
      if (id) { keep.delete(id); keep.set(id, blob); if (keep.size > 60) keep.delete(keep.keys().next().value); return; }
      if (++tries < 25) w.setTimeout(tick, 120);   // 按钮在开始播放后才变成「暂停」
    };
    tick();
  };
  // 包一层，但 toString 仍显示原函数（不改变网页能看到的样子）
  const wrap = (owner, name, make) => {
    const original = owner && owner[name];
    if (typeof original !== 'function') return;
    const replacement = make(original);
    try { Object.defineProperty(replacement, 'toString', { value: () => Function.prototype.toString.call(original), configurable: true }); } catch {}
    try { Object.defineProperty(replacement, 'name', { value: original.name, configurable: true }); } catch {}
    try { Object.defineProperty(owner, name, { value: replacement, writable: true, configurable: true }); } catch {}
  };
  wrap(w.URL, 'createObjectURL', original => function (object) {
    const url = original.apply(this, arguments);
    try {
      if (object instanceof w.Blob && object.size && object.size <= MAX && MEDIA.test(object.type || '')) {
        blobs.set(url, object);
        if (blobs.size > 40) blobs.delete(blobs.keys().next().value);
      }
    } catch {}
    return url;
  });
  wrap(w.HTMLMediaElement && w.HTMLMediaElement.prototype, 'play', original => function () {
    try { const blob = blobs.get(this.currentSrc || this.src); if (blob && !(this instanceof w.HTMLVideoElement)) remember(blob); } catch {}
    return original.apply(this, arguments);
  });
  const Base = w.BaseAudioContext || w.AudioContext;
  wrap(Base && Base.prototype, 'decodeAudioData', original => function (data) {
    try { if (data instanceof w.ArrayBuffer && data.byteLength && data.byteLength <= MAX) remember(new w.Blob([data.slice(0)], { type: 'audio/ogg' })); } catch {}
    return original.apply(this, arguments);
  });
  const api = {
    // 按 data-id 取；转写传来的也可能是带前缀的完整编号（true_xxx@c.us_ID）
    get(messageId) {
      if (typeof messageId !== 'string') return null;
      if (keep.has(messageId)) return keep.get(messageId);
      for (const [id, blob] of keep) if (messageId.endsWith('_' + id)) return blob;
      return null;
    },
  };
  try { Object.defineProperty(w, '__btWaVoice', { value: Object.freeze(api) }); } catch {}
})();
