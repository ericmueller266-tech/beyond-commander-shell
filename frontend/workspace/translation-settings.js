// BT_GLOBAL_TRANSLATION_V1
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
    ['lang', '对方语言', '已单独设置的会话保留原语言', [KEEP, ...[ ['en', '英语'], ['zh-CN', '中文（允许发送中文原文）'], ['yue', '粤语（香港）'], ['ja', '日语'], ['ko', '韩语'], ['es', '西班牙语'], ['fr', '法语'], ['de', '德语'], ['pt', '葡萄牙语'], ['ru', '俄语'], ['it', '意大利语'], ['nl', '荷兰语'], ['pl', '波兰语'], ['tr', '土耳其语'], ['ar', '阿拉伯语'], ['id', '印尼语'], ['vi', '越南语'], ['th', '泰语'], ['ms', '马来语'], ['hi', '印地语'], ['tl', '菲律宾语'] ,["da","丹麦语"],["sv","瑞典语"],["fi","芬兰语"],["el","希腊语"],["ga","爱尔兰语"],["cs","捷克语"],["sk","斯洛伐克语"],["hu","匈牙利语"],["ro","罗马尼亚语"],["bg","保加利亚语"],["hr","克罗地亚语"],["sl","斯洛文尼亚语"],["et","爱沙尼亚语"],["lv","拉脱维亚语"],["lt","立陶宛语"],["mt","马耳他语"],["uk","乌克兰语"],["be","白俄罗斯语"],["no","挪威语"],["se","萨米语（北萨米语）"],["is","冰岛语"],["sr","塞尔维亚语"],["bs","波斯尼亚语"],["cnr","黑山语"],["mk","马其顿语"],["sq","阿尔巴尼亚语"],["lb","卢森堡语"],["rm","罗曼什语"],["ca","加泰罗尼亚语"],["la","拉丁语"],["cy","威尔士语"],["eu","巴斯克语"],["gl","加利西亚语"],["gd","苏格兰盖尔语"],["fo","法罗语"],["hy","亚美尼亚语"],["ka","格鲁吉亚语"],["az","阿塞拜疆语"],["kk","哈萨克语"]]]],
    ['tone', '翻译语气', '', [KEEP, ...[['custom','跟随自定义提示词'],['natural','自然简短'],['formal','商务正式'],['faithful','忠实直译']]]],
    ['translationContext', '翻译参考上下文', '翻译时带上前面几条消息，帮助理解', [KEEP, ...range(0, 12, ' 条')]],
    ['context', '智能回复参考条数', '生成回复建议时看前面几条消息', [KEEP, ...range(0, 8, ' 条')]],
    ['sendMode', '发送翻译方式', '', [KEEP, ['shortcut', '快捷键翻译，回车发送'], ['quick', '回车翻译，再回车发送'], ['direct', '回车翻译并直接发送'], ['strict', '发送前再确认一次']]],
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
    hint.textContent=busy?'正在保存翻译设置…':armed!==null?'将更新默认设置，保留会话单独设置。':'翻译设置有 '+changed.length+' 项未应用';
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
      if(!exit)status('将更新默认设置，请再点一次确认。');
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
      status('已保存为默认设置。已更新 '+r.envs+' 个浏览器，保留 '+r.chats+' 个聊天的单独设置。');
    } catch (e) { status(String(e?.message || e), 'warn'); }
    finally {busy=false;for(const {pick} of rows)pick.disabled=false;refresh();}
  }
  return el('div', { class: 'set-sec' }, el('h4', { text: '翻译' }),
    el('p', { class: 'hint', text: '选好后，点底部「应用到全部并关闭」并确认。更新各窗口的默认值，保留会话单独设置。只想改一个人，请在对应聊天右侧点「翻译」。Signal 网页端同步支持的语言、语气、上下文、通道和快捷键或两次回车模式，密钥与统一库不一致时保留本页设置。' }),
    ...rows.map(r => r.row),
    el('div', { class: 'setrow' }, el('b', { text: '应用到全部浏览器的默认设置' }), apply),
    el('div', { class: 'setrow' }, el('b', { text: 'AI 密钥' }), btn('管理', () => closeModal('aiKeys')),
      el('small', { text: '想用 OpenAI、DeepSeek 等通道，先在这里填密钥，再回到上面选。' })));
}
