const fs = require('node:fs');
const path = require('node:path');

// WhatsApp 2026-12 改版：消息上的 data-id 只剩消息本身的编号（3EB0…），不再带 true_/false_ 和对方号码。
// 1. 语音/视频转写：接受新格式的编号；在页面里找语音数据时，WhatsApp 内部完整编号以 _<新编号> 结尾也算同一条。
// 2. 客户编号（客户跟进、发送保护按联系人记的设置）：消息里读不到号码了，改为
//    a) 页面世界里问 WhatsApp 自己当前打开的是哪个聊天（私密编号 @lid 时一并拿到手机号），通过同步的 DOM 事件交给隔离世界；
//    b) 问不到时，从聊天标题 / 输入框说明里的手机号读（未存名字的联系人显示的就是号码）。
//    得到的编号照旧当成“消息编号”交给原来的解析，手机号优先、私密编号记成别名，老资料（按手机号存的）都能对上。
const ID_OK = "/^(?:(?:true|false)_|[A-Za-z0-9]{8,200}$)/";
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (mark && s.includes(mark) && s.split(from).length !== 2)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/wa-bare-ids.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function waBareIds(patch) {
  const cs = path.join(patch, 'contentscript');
  // 新版消息结构：语音是 ptt_audio_body +「播放语音消息」按钮（没有以前的 ptt / audio 图标），视频是 video-content；
  // 带消息编号的是整行宽的外框，转写块要放进气泡里（以前放在外框里，跑到了聊天区左下角）
  const VOICE_MARK = 'audio,[data-icon^="ptt"],[data-icon^="audio"],[data-testid="ptt_audio_body"],button[aria-label*="播放语音"],button[aria-label*="Play voice"]';
  edit(path.join(cs, 'bt-wa-transcription.js'), [
    ["if(!id||!/^(true|false)_/.test(id)||icon.closest(quote)", "if(!id||!" + ID_OK + ".test(id)||icon.closest(quote)"],
    [`button[aria-label*="Play voice"],button[aria-label*="播放语音"]';`, `button[aria-label*="Play voice"],button[aria-label*="播放语音"],[data-testid="ptt_audio_body"]';`],
    [`const video='video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"]';`,
     `const video='video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"],[data-testid="video-content"]';`],
    [`const isVideo=!row.querySelector('audio,[data-icon^="ptt"],[data-icon^="audio"]');`, `const isVideo=!row.querySelector('` + VOICE_MARK + `');`],
    ["entries.set(messageId,item);row.append(root);",
     "entries.set(messageId,item);const box=row.querySelector('[data-testid=\"msg-container\"]'),bubble=box&&[...box.children].find(c=>c.tagName==='DIV'&&c.querySelector('audio,video,canvas,img,[role=\"slider\"],[data-testid=\"video-content\"],[data-testid=\"ptt_audio_body\"]'));(bubble||row).append(root);"],
  ]);
  edit(path.join(patch, 'background', 'bt-wa-audio.js'), [
    [`const isVideo=!row.querySelector('audio,[data-icon^="ptt"],[data-icon^="audio"]')&&!!row.querySelector('video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"]');`,
     `const isVideo=!row.querySelector('` + VOICE_MARK + `')&&!!row.querySelector('video,[data-icon="media-play"],[data-icon="msg-video"],[data-icon="video-download"],[data-testid="video-content"]');`],
    ["if(typeof owner==='string'&&/^(true|false)_/.test(owner)&&owner!==messageId)return;",
     "if(typeof owner==='string'&&/^(true|false)_/.test(owner)&&owner!==messageId&&!owner.endsWith('_'+messageId))return;"],
    ["||!/^(true|false)_/.test(message.messageId)||", "||!" + ID_OK + ".test(message.messageId)||"],
    // 「这条消息还有没有语音 / 视频」也要认新版结构：没认出来就会误报「原语音消息已删除或不可用，已隐藏转写结果」（视频消息全中）
    [`[data-icon="msg-video"],[data-icon="video-download"]';`,
     `[data-icon="msg-video"],[data-icon="video-download"],[data-testid="video-content"],[data-testid="ptt_audio_body"]';`],
    ["return hasVoice?{ok:true,messageId}:{ok:false,error:'原语音消息已删除或不可用，已隐藏转写结果'};",
     "return hasVoice?{ok:true,messageId}:{ok:false,error:isVideo?'原视频消息已删除或不可用，已隐藏转写结果':'原语音消息已删除或不可用，已隐藏转写结果'};"],
  ]);
  edit(path.join(cs, 'bt-contact-key.js'), [
    ["function fromEvidence(messageIds, headerLinks, aliases) {\n  const { cus, lid, grp } = parse(messageIds);",
     `// R-bare：新版 WhatsApp 消息编号里没有号码了。当前聊天的编号：页面世界问 WhatsApp，隔离世界通过同步事件问页面世界；都问不到就读标题里的手机号。
const ASK = 'bt-wa-active-chat-ask', ANSWER = 'bt-wa-active-chat';
// 打包后这里的 globalThis 是补丁自己的私有对象（不往网页里写东西），WhatsApp 的模块加载器要从 window 上拿
function waModule(name) { try { const r = (typeof window !== 'undefined' ? window : globalThis).require; return typeof r === 'function' ? r(name) : null; } catch { return null; } }
function activeFromPage() {
  try {
    const m = waModule('WAWebChatCollection'), coll = m?.ChatCollection || waModule('WAWebCollections')?.Chat;
    const chat = coll?.getActive?.() || null; if (!chat) return '';
    const id = chat.id?._serialized || '', phone = chat.contact?.phoneNumber?._serialized || chat.contact?.phoneNumber || '';
    return [id, typeof phone === 'string' ? phone : ''].filter(Boolean).join('|');
  } catch { return ''; }
}
// 哪份脚本能看到 WhatsApp 自己的模块（网页环境那份），哪份就回答；看不到的那份只问不答
if (location.hostname === 'web.whatsapp.com') {
  document.addEventListener(ASK, () => { const v = activeFromPage(); if (v) document.dispatchEvent(new CustomEvent(ANSWER, { detail: v })); });
}
function activeChat() {
  if (location.hostname !== 'web.whatsapp.com') return '';
  const own = activeFromPage(); if (own) return own;
  let got = '';
  const take = e => { if (!got && typeof e.detail === 'string' && e.detail) got = e.detail; };
  document.addEventListener(ANSWER, take);
  try { document.dispatchEvent(new Event(ASK)); } finally { document.removeEventListener(ANSWER, take); }
  return got;
}
function phoneFromHeader() {
  const main = document.querySelector('#main'); if (!main) return '';
  const texts = [];
  const title = main.querySelector('[data-testid="conversation-info-header-chat-title"]') || main.querySelector('header span[dir="auto"]');
  if (title) texts.push(title.textContent || '');
  const box = main.querySelector('footer [contenteditable="true"][aria-label]');
  const q = /[“"]([^”"]+)[”"]/.exec(box?.getAttribute('aria-label') || ''); if (q) texts.push(q[1]);
  for (const t of texts) {
    const s = t.trim();
    if (/^\\+?[0-9][0-9\\s().-]{5,24}$/.test(s)) { const d = s.replace(/\\D/g, ''); if (d.length >= 7 && d.length <= 15) return d + '@c.us'; }
  }
  return '';
}
// 给解析用的“编号”：把当前聊天编号做成旧格式，原来的规则（手机号优先、私密编号当别名）原样生效
function chatEvidence() {
  const out = [];
  for (const jid of activeChat().split('|')) if (/^[0-9][0-9-]{4,39}@(c\\.us|s\\.whatsapp\\.net|lid|g\\.us)$/.test(jid)) out.push('false_' + jid + '_bt');
  if (!out.length) { const p = phoneFromHeader(); if (p) out.push('false_' + p + '_bt'); }
  return out;
}
function withChat(messageIds) {
  const ids = Array.from(messageIds || []);
  return ids.some(x => ID.test(String(x))) ? ids : ids.concat(chatEvidence());
}
function fromEvidence(messageIds, headerLinks, aliases) {
  const { cus, lid, grp } = parse(withChat(messageIds));`, 'R-bare'],
    ["function aliasFrom(messageIds) {\n  const { cus, lid, grp } = parse(messageIds);",
     "function aliasFrom(messageIds) {\n  const { cus, lid, grp } = parse(withChat(messageIds));"],
  ]);
};
