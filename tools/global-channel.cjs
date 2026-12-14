const fs = require('node:fs');
const path = require('node:path');

// 设置里加「翻译设置」（用户要求）：输入翻译、消息翻译、中文回翻各选一个全局通道（首页 AI 密钥里填好的某把密钥，
// 或微软 / 谷歌 / 本机混元），点「应用到全部」一次性用到所有已接入网页的所有浏览器、所有聊天（包括以前单独给联系人
// 改过的），不用一个个联系人去改；以后新开的环境也默认用它。之后仍可在聊天里单独给某个联系人换通道。
// 「AI 密钥」那一行也挪到这一页。
const MARK = 'BT_GLOBAL_TRANSLATION_V1';
const FN = `
// ${MARK}
async function translationSection() {
  let keys = [], last = null;
  try { keys = (await api.aiKeys()) || []; } catch {}
  try { last = await api.aiGlobalChannel(); } catch {}
  const keyName = k => (k.provider === 'custom' ? '自定义' : ((AI_KEY_PROVIDERS.find(x => x[0] === k.provider) || [k.provider, k.provider])[1])) + (k.name && !(k.provider === 'deepl' && k.name === 'DeepL') ? ' · ' + k.name : '');
  const KEEP = ['', '不统一（保持各自的设置）'];
  const channels = [KEEP, ...keys.map(k => [k.id, keyName(k)]), ['edge', '微软翻译（免费）'], ['google', '谷歌翻译（免费）'], ['hymt', '本机混元（离线）']];
  const range = (a, b, unit) => Array.from({ length: b - a + 1 }, (_, i) => [String(a + i), (a + i) + unit]);
  const rows = [
    ['draft', '输入翻译通道', '我打的中文翻成外文', channels],
    ['bubble', '消息翻译通道', '对方发来的消息翻成中文', channels],
    ['reverse', '中文回翻通道', '把译文翻回中文，检查意思', channels],
    ['lang', '对方语言', '统一后每个联系人的对方语言都会变成这个，按联系人分别设的会被覆盖', [KEEP, ...__LANGS__]],
    ['tone', '翻译语气', '', [KEEP, ...__TONES__]],
    ['translationContext', '翻译参考上下文', '翻译时带上前面几条消息，帮助理解', [KEEP, ...range(0, 12, ' 条')]],
    ['context', '智能回复参考条数', '生成回复建议时看前面几条消息', [KEEP, ...range(0, 8, ' 条')]],
    ['sendMode', '发送翻译方式', '', [KEEP, ['shortcut', '快捷键翻译，点击发送'], ['quick', '回车翻译，再回车发送'], ['direct', '回车翻译并直接发送'], ['strict', '发送前再确认一次']]],
    ['groupTranslate', '群聊消息翻译', '关掉后 WhatsApp 群聊里的消息不自动翻译（私聊照常），省翻译额度', [KEEP, ['on', '打开'], ['off', '关闭']]],
    ['livePreview', '边打边翻译（免费通道）', '', [KEEP, ['on', '打开'], ['off', '关闭']]],
    ['previewPaid', '付费 AI 通道也边打边翻译', '会多花 AI 额度', [KEEP, ['on', '打开'], ['off', '关闭']]],
    ['fontSize', '译文字号', '', [KEEP, ...range(11, 20, ' 像素')]],
  ].map(([id, title, sub, options]) => {
    const pick = el('select', { 'aria-label': title }, ...options.map(([value, text]) => el('option', { value, text })));
    const saved = String(last?.[id] ?? '');
    pick.value = options.some(o => o[0] === saved) ? saved : '';
    return { id, pick, row: el('label', { class: 'setrow' }, el('b', { text: title }), pick, sub ? el('small', { text: sub }) : null) };
  });
  let armed = 0;
  const apply = btn('应用到全部', async () => {
    const choice = Object.fromEntries(rows.map(r => [r.id, r.pick.value]));
    if (!Object.values(choice).some(Boolean)) return status('请至少给一项选一个统一的设置。', 'warn');
    if (Date.now() - armed > 6000) { armed = Date.now(); apply.textContent = '确认应用？再点一次'; setTimeout(() => { if (Date.now() - armed >= 6000) apply.textContent = '应用到全部'; }, 6100); return; }
    armed = 0; apply.disabled = true; apply.textContent = '正在应用…';
    try {
      const r = await api.aiApplyChannel(choice);
      if (r) status('已应用：' + r.envs + ' 个浏览器、' + r.chats + ' 个聊天都改好了，打开着的网页马上生效。');
    } catch (e) { status(String(e?.message || e), 'warn'); }
    finally { apply.disabled = false; apply.textContent = '应用到全部'; }
  }, 'primary');
  return el('div', { class: 'set-sec' }, el('h4', { text: '翻译' }),
    el('p', { class: 'hint', text: '在这里选好要统一的项，点「应用到全部」：所有已接入网页（WhatsApp、Messenger、Instagram、Google Voice、TextNow 等）的所有浏览器和聊天一次改好，包括以前单独给联系人改过的；以后新开的浏览器也默认用它。选「不统一」的项不改。之后仍可以在聊天里单独给某个联系人改。Signal 网页端在它自己的翻译设置里选。' }),
    ...rows.map(r => r.row),
    el('div', { class: 'setrow' }, el('b', { text: '用到所有浏览器和聊天' }), apply),
    el('div', { class: 'setrow' }, el('b', { text: 'AI 密钥' }), btn('管理', () => closeModal('aiKeys')),
      el('small', { text: '想用 OpenAI、DeepSeek 等通道，先在这里填密钥，再回到上面选。' })));
}
`;
module.exports = function globalChannel(uiDir) {
  const file = path.join(uiDir, 'app.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  // 语言和语气的列表照聊天页翻译补丁里的（只维护一份）
  const wbx = fs.readFileSync(path.join(uiDir, '..', 'patch', 'contentscript', 'wbx-translate.js'), 'utf8');
  const list = name => { const m = wbx.match(new RegExp('const ' + name + '\\s*=\\s*(\\[[\\s\\S]*?\\]);')); if (!m) throw Error('global-channel: 翻译补丁里找不到 ' + name); return m[1].replace(/\s+/g, ' '); };
  if (s.includes(MARK)) return;
  const swap = (from, to, what) => {
    if (s.split(from).length !== 2) throw Error('global-channel: 找不到 ' + what);
    s = s.replace(from, () => to);
  };
  swap("['accounts', '浏览器与账号'],", "['translate', '翻译设置'], ['accounts', '浏览器与账号'],", '设置分组');
  swap('const SETTINGS_SECTION = { ', "const SETTINGS_SECTION = { '翻译': 'translate', ", '设置分区');
  swap("    smoothSection(),\n    aiKeysSection(),\n", "    smoothSection(),\n    await translationSection(),\n", '设置里的 AI 密钥');
  swap('async function settings() {', FN.trim().replace('__LANGS__', () => list('BT_WB_LANGUAGES')).replace('__TONES__', () => list('BT_TONES')) + '\nasync function settings() {', 'settings()');
  fs.writeFileSync(file, s);
};
