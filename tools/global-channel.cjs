const fs = require('node:fs');
const path = require('node:path');

// 设置里加「翻译设置」（用户要求）：输入翻译、消息翻译、中文回翻各选一个全局通道（首页 AI 密钥里填好的某把密钥，
// 或微软 / 谷歌 / 本机混元），点「应用到全部」一次性用到所有已接入网页的所有浏览器、所有聊天（包括以前单独给联系人
// 改过的），不用一个个联系人去改；以后新开的环境也默认用它。之后仍可在聊天里单独给某个联系人换通道。
// 「AI 密钥」那一行也挪到这一页。
const MARK = 'BT_GLOBAL_TRANSLATION_V1';
const FN = `
// ${MARK}
async function translationSection(footer) {
  let keys = [], last = null;
  try { keys = (await api.aiKeys()) || []; } catch {}
  try { last = await api.aiGlobalChannel(); } catch {}
  const keyName = k => (k.provider === 'custom' ? '自定义' : ((AI_KEY_PROVIDERS.find(x => x[0] === k.provider) || [k.provider, k.provider])[1])) + (k.name && !(k.provider === 'deepl' && k.name === 'DeepL') ? ' · ' + k.name : '');
  const KEEP = ['', '不修改此项（保留各自设置）'];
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
  const selection=()=>Object.fromEntries(rows.map(r=>[r.id,r.pick.value]));
  let saved=JSON.stringify(selection()),armed=null,busy=false;
  const dirty=()=>JSON.stringify(selection())!==saved;
  const apply=btn('应用到全部',()=>submit(false),'primary');
  const done=btn('完成',()=>dirty()?submit(true):closeModal(null),'primary');
  const discard=btn('放弃更改',()=>{saved=JSON.stringify(selection());if($('modalToast'))$('modalToast').hidden=true;closeModal(null);});
  const hint=el('span',{class:'translation-pending','aria-live':'polite'});
  footer.push(hint,discard,done);
  function refresh(){
    const before=JSON.parse(saved);
    const changed=rows.filter(r=>r.pick.value!==before[r.id]);
    for(const r of rows)r.row.classList.toggle('translation-edited',changed.includes(r));
    hint.hidden=!dirty();
    hint.textContent=busy?'正在保存翻译设置…':armed!==null?'会覆盖所选项目的联系人设置，请确认。':'翻译设置有 '+changed.length+' 项未应用';
    apply.disabled=done.disabled=discard.disabled=busy;
    discard.hidden=!dirty();discard.style.display=dirty()?'':'none';
    done.textContent=busy?'正在应用…':!dirty()?'完成':armed===true?'确认应用并关闭':'应用到全部并关闭';
    apply.textContent=busy?'正在应用…':armed===false?'确认应用？再点一次':'应用到全部';
  }
  done.guardTranslation=()=>{
    if(!busy&&!dirty())return false;
    status(busy?'正在应用翻译设置，请稍候。':'翻译设置还未应用，请选择「应用到全部并关闭」或「放弃更改」。','warn');
    return true;
  };
  for(const {pick} of rows)pick.addEventListener('change',()=>{armed=null;refresh();});
  refresh();
  async function submit(exit){
    if(busy)return;
    const choice=selection();
    if(!Object.values(choice).some(Boolean))return status('全部选了「不修改此项」，各聊天设置将保持不变。可点「放弃更改」退出。','warn');
    if(armed!==exit){
      armed=exit;refresh();
      if($('modalToast'))$('modalToast').hidden=true;
      if(!exit)status('将覆盖所选项目的联系人设置，请再点一次确认。');
      return;
    }
    armed=null;busy=true;refresh();
    for(const {pick} of rows)pick.disabled=true;
    try {
      const r = await api.aiApplyChannel(choice);
      if(!r||r.ok===false)throw Error(r?.error||'翻译设置未应用，请重试。');
      saved=JSON.stringify(choice);
      busy=false;
      if(exit&&done.isConnected){if($('modalToast'))$('modalToast').hidden=true;closeModal(null);}
      status('已保存为默认设置。已更新 '+r.envs+' 个浏览器、'+r.chats+' 个聊天。');
    } catch (e) { status(String(e?.message || e), 'warn'); }
    finally {busy=false;for(const {pick} of rows)pick.disabled=false;refresh();}
  }
  return el('div', { class: 'set-sec' }, el('h4', { text: '翻译' }),
    el('p', { class: 'hint', text: '选好后，点底部「应用到全部并关闭」并确认。所有选定项都会覆盖已接入网页里各联系人的设置，新窗口也会沿用。只想改一个人，请在对应聊天右侧点「翻译」。Signal 网页端会同步语言、语气、上下文和可用通道，密钥与统一库不一致时保留本页设置。' }),
    ...rows.map(r => r.row),
    el('div', { class: 'setrow' }, el('b', { text: '应用到全部浏览器和聊天' }), apply),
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
  swap("    smoothSection(),\n    aiKeysSection(),\n", "    smoothSection(),\n    await translationSection(translationFooter),\n", '设置里的 AI 密钥');
  swap("  ]), [btn('完成', () => closeModal(null), 'primary')], true);","  ]), translationFooter, true);",'翻译操作');
  swap("function closeModal(value) {","function closeModal(value) {\n  if(modalResolve&&$('modalActions').querySelector('button.primary')?.guardTranslation?.())return;",'翻译未应用提示');
  swap('  if (modalResolve) closeModal(null);','  if (modalResolve) { closeModal(null); if(modalResolve)return Promise.resolve(null); }','保留未应用的设置');
  swap('async function settings() {', FN.trim().replace('__LANGS__', () => list('BT_WB_LANGUAGES').replace(/\]$/,()=>','+JSON.stringify(require('./europe-languages.json').map(([id,name])=>[id,name])).slice(1))).replace('__TONES__', () => list('BT_TONES')) + '\nasync function settings() {', 'settings()');
  s=s.replace('async function settings() {','async function settings() {\n  const translationFooter=[];');
  fs.writeFileSync(file, s);
};
