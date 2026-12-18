const fs = require('node:fs');
const path = require('node:path');

// 首页右上角「AI 密钥」：和「电脑排查」并排。在这里填一次，所有分身的网页翻译和电脑排查都能用。
// 密钥只在指挥舱进程里（加密保存）；界面只拿到打码后的列表，编辑时不回显密钥。
const AI_KEY_PROVIDERS = [
  ['openai', 'OpenAI', 'gpt-4.1-mini'], ['anthropic', 'Claude (Anthropic)', 'claude-sonnet-4-5'], ['gemini', 'Gemini', 'gemini-2.5-flash'],
  ['deepseek', 'DeepSeek', 'deepseek-flash'], ['openrouter', 'OpenRouter', 'openai/gpt-4.1-mini'], ['groq', 'Groq', 'openai/gpt-oss-20b'],
  ['together', 'Together AI', 'openai/gpt-oss-120b'], ['fireworks', 'Fireworks AI', ''], ['mistral', 'Mistral', 'mistral-small-2603'],
  ['venice', 'Venice AI（威尼斯）', ''], ['deepl', 'DeepL（仅翻译）', ''],
  ['custom', '自定义接口（OpenAI / Claude / Gemini 兼容）', ''],
];
let aiKeyCount = null;
function aiKeysChip() {
  const chip = el('button', { type: 'button', class: 'engine engine-btn ai-keys-chip' + (aiKeyCount ? ' ok' : ''), title: 'AI 密钥：填一次，所有分身的网页翻译和电脑排查都能用', onclick: () => aiKeysPanel() },
    el('i'), el('b', { text: 'AI 密钥' }), aiKeyCount === 0 ? el('span', { text: '未填写' }) : null);
  if(!aiKeysChip.bound){
    aiKeysChip.bound=true;
    window.addEventListener('focus',()=>{if(document.querySelector('.ai-keys-chip')?.getClientRects().length)aiKeysChip.refresh();});
  }
  aiKeysChip.refresh=()=>{
  if (!aiKeysChip.loading) {
    aiKeysChip.loading=true;
    const stamp=aiKeysChip.version||0;
    api.aiKeys().then(list=>{
      if (stamp!==(aiKeysChip.version||0))return;
      aiKeysChip.update(Array.isArray(list)?list.length:null);
    }).catch(()=>{if(stamp===(aiKeysChip.version||0))aiKeysChip.update(null);})
      .finally(()=>{aiKeysChip.loading=false;});
  }
  };
  aiKeysChip.update=count=>{
    aiKeyCount=count;
    for (const button of document.querySelectorAll('.ai-keys-chip')){
      button.classList.toggle('ok',!!count);
      button.querySelector('span')?.remove();
      if(!count)button.append(el('span',{text:count===0?'未填写':'读取失败'}));
    }
  };
  aiKeysChip.refresh();
  return chip;
}
function aiQuotaRow(k){
  const row=el('div',{class:'ai-quota'});
  const supported=['deepseek','openrouter','venice'].includes(k.provider)||(k.provider==='custom'&&k.quotaPath);
  if(!supported){
    row.classList.add('muted');
    row.textContent=k.provider==='custom'?'额度未配置 · 修改中可设置查询接口':'暂无余额查询 · 请到服务商后台查看';
    return row;
  }
  const info=el('div',{'aria-live':'polite'}),value=el('strong'),time=el('span');
  info.append(value,time);
  const paint=error=>{
    const last=aiQuotas.get(k.id);
    value.textContent=error||last?.text||'尚未查询额度';
    time.textContent=last?(error?'上次成功 · '+last.text+' · ':'更新于 ')+last.at:'';
  };
  const refresh=btn('刷新额度',async()=>{
    if(refresh.disabled)return;
    refresh.disabled=true;refresh.textContent='查询中…';
    try{
      const result=await api.aiBalance(k.id);
      if(!row.isConnected)return;
      if(result?.text)aiQuotas.set(k.id,{text:result.text,at:new Date().toLocaleString('zh-CN',{hour12:false})});
      paint(result?.text?'':result?.error||'查询失败，请稍后重试');
    }catch{paint('查询失败，请稍后重试');}
    finally{refresh.disabled=false;refresh.textContent='刷新额度';}
  });
  paint();row.append(info,refresh);return row;
}
function checkSavedKey(k){
  const test=btn('检测密钥',async()=>{
    if(test.disabled)return;
    const status=test.closest('.ai-key-row').querySelector('.ai-check');
    test.disabled=true;status.hidden=false;status.textContent='正在检测…';
    try{
      const r=await api.aiModels({id:k.id,provider:k.provider,checkSaved:true});
      status.textContent=r?.error||r?.message||(r?.models?.length?'已连接，模型列表可用。':'服务未确认密钥，请检查接口。');
    }catch{status.textContent='检测失败，请检查网络和代理。';}
    finally{test.disabled=false;}
  });
  test.title='按当前密钥的连接设置检测，不发送聊天内容';
  return test;
}
async function aiKeysPanel(note) {
  let list = [];
  try {
    list = await api.aiKeys();
    if (!Array.isArray(list)) throw new Error();
  } catch {
    return openModal('无法读取 AI 密钥', [el('p', { text: '已暂停写入和导入。请检查原 Windows 账号及 ai-keys.json 文件，保留原件和备份。' })],
      [btn('关闭', () => closeModal(null))]);
  }
  if (!list.length && !note) {
    try { const r = await api.aiKeysImport(); if (r?.added) { list = (await api.aiKeys()) || []; note = '已把各分身翻译设置里填过的 ' + r.added + ' 个密钥收集到这里。'; } } catch {}
  }
  aiKeysChip.version=(aiKeysChip.version||0)+1; aiKeyCount=list.length; aiKeysChip.update?.(aiKeyCount);
  const label = p => (AI_KEY_PROVIDERS.find(x => x[0] === p) || [p, p])[1];
  const rows = list.length ? list.map(k => el('div', { class: 'setrow ai-key-row' },
      el('b', { text: (k.provider === 'custom' ? '自定义' : label(k.provider)) + (k.provider==='deepl'&&k.name==='DeepL'?'':' · '+k.name) }),
      el('div', { class: 'btn-row' }, checkSavedKey(k), btn('修改', () => closeModal({ edit: k })), btn('删除', () => closeModal({ remove: k }))),
      el('small', { text: k.mask + (k.model ? ' · 模型 ' + k.model : '') + (k.baseUrl ? ' · ' + k.baseUrl : '') }),el('small',{class:'ai-check','aria-live':'polite',hidden:true}),aiQuotaRow(k)))
    : [el('p', { class: 'hint', text: '还没有填写 AI 密钥。' })];
  const v = await openModal('AI 密钥', [
    note && note.trim() ? el('p', { class: 'ai-key-note', text: note }) : null,
    el('p', { text: '网页和 Signal 共用这里的翻译密钥，已有单独配置的通道优先。配置了专用代理的密钥不自动同步到 Signal 网页端。DeepL 仅用于翻译，不用于智能回复和电脑排查。' }),
    ...rows,
    el('p', { class: 'hint', text: '密钥用 Windows 加密保存在这台电脑上，换电脑要重新填。不要把密钥发到聊天里。' })],
    [btn('关闭', () => closeModal(null)), btn('添加密钥', () => closeModal({ add: true }), 'primary')], true);
  if (!v) return;
  if (v.remove) {
    if (await confirmBox('删除这个密钥？', [el('p', { text: label(v.remove.provider) + ' · ' + v.remove.name + '（' + v.remove.mask + '）。用它翻译的分身会改用自己设置里的密钥；都没有的话翻译会提示填写密钥。' })], '删除', true)) {
      await api.aiKeyRemove(v.remove.id); aiQuotas.delete(v.remove.id); return aiKeysPanel('已删除。');
    }
    return aiKeysPanel(' ');
  }
  const saved = await aiKeyEditor(v.edit || null);
  return aiKeysPanel(saved ? '已保存，所有分身马上就能用。' : ' ');
}
async function aiKeyEditor(existing) {
  const provider = el('select', { class: 'ai-scan-select', 'aria-label': 'AI 服务' }, ...AI_KEY_PROVIDERS.map(([v, t]) => el('option', { value: v, text: t })));
  provider.value = existing?.provider || 'deepseek';
  if (existing) provider.disabled = true;
  const name = field('名称（自己认得就行）', existing?.name || '', '比如：公司 DeepSeek');
  const key = el('input', { type: 'password', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'API Key', placeholder: existing ? '已填写；不改就留空' : '粘贴 API Key' });
  const model = field('模型（可留空，用默认）', existing?.model || '', '');
  const format = el('select', { class: 'ai-scan-select', 'aria-label': '接口协议' },
    ...[['chat', 'OpenAI 兼容 · Chat Completions'], ['anthropic', 'Claude 兼容 · Messages'], ['gemini', 'Gemini · GenerateContent']].map(([v, t]) => el('option', { value: v, text: t })));
  format.value = existing?.apiFormat || 'chat';
  const base = field('接口地址（HTTPS）', existing?.baseUrl || '', 'https://api.example.com/v1');
  const host = field('SOCKS5 主机（留空关闭）',existing?.proxyHost||'','127.0.0.1');
  const port = field('端口',existing?.proxyPort||'','1080');
  const user = field('代理账号',existing?.proxyUser||'','可选');
  const password = field('代理密码','',existing?.hasProxyPassword?'地址和账号不变时留空沿用':'可选');
  password.input.type='password'; password.input.autocomplete='new-password';
  port.input.inputMode='numeric';
  const proxy = el('details',{class:'ai-key-proxy'},el('summary',{text:'SOCKS5 代理'}),
    el('div',{class:'ai-key-custom'},host.node,port.node,user.node,password.node),
    el('p',{class:'muted',text:'仅用于此密钥的指挥舱请求。账号和密码可同时留空。'}));
  proxy.open=!!existing?.proxyHost;
  const quotaPath=field('查询路径',existing?.quotaPath||'','例如 /user/balance');
  const quotaField=field('剩余额度字段',existing?.quotaField||'','例如 data.remaining');
  const quotaUnit=field('额度单位',existing?.quotaUnit||'','例如 USD、次、Token');
  const quota=el('details',{class:'ai-key-proxy'},el('summary',{text:'额度查询（可选）'}),
    el('p',{class:'hint',text:'使用本通道密钥向同一站点发送 GET 请求。按服务商文档填写，不要粘贴密钥。三个字段全部留空可关闭。'}),
    quotaPath.node,el('div',{class:'ai-key-custom'},quotaField.node,quotaUnit.node));
  quota.open=!!existing?.quotaPath;
  const customBox = el('div', { class: 'ai-key-custom' }, el('label', { class: 'field' }, el('span', { text: '接口协议' }), format), base.node,quota);
  const error = el('p', { class: 'ai-scan-error', role: 'alert' });
  let version=0,previousProvider='',live=null;
  const choices=el('select',{class:'ai-scan-select','aria-label':'模型'});
  const note=el('small',{class:'hint','aria-live':'polite'});
  const refresh=btn('刷新模型',async()=>{
    const ticket=++version;
    refresh.disabled=true;note.textContent='正在查询服务商…';
    try{
      const result=await api.aiModels({id:existing?.id||'',provider:provider.value,key:key.value.trim(),
        proxyHost:host.input.value,proxyPort:port.input.value,proxyUser:user.input.value,proxyPassword:password.input.value});
      if(ticket!==version||!choices.isConnected)return;
      if(!result?.models?.length){note.textContent=result?.error||'没有获取到模型，可手动填写';return;}
      live=result.models;renderModels(choices.value==='@manual');
    }catch{if(ticket===version)note.textContent='查询失败，可手动填写';}
    finally{if(ticket===version)refresh.disabled=false;}
  });
  const picker=el('div',{class:'ai-model-picker'},el('span',{text:'模型'}),el('div',{},choices,refresh),note);
  function renderModels(manual=false){
    const current=model.input.value.trim(),list=live||aiModelPresets[provider.value]||[];
    const items=[...new Set([...list,current].filter(Boolean))];
    choices.replaceChildren(el('option',{value:'',text:'使用默认模型'}),
      ...items.map(id=>el('option',{value:id,text:id+(!list.includes(id)?'（已填写）':'')})),
      el('option',{value:'@manual',text:'手动输入模型 ID…'}));
    choices.value=manual?'@manual':current;
    choices.title=choices.selectedOptions[0]?.text||'';
    picker.hidden=provider.value==='custom'||provider.value==='deepl';
    model.node.hidden=provider.value==='deepl'||(!picker.hidden&&!manual);
    note.textContent=live?'服务商返回 '+live.length+' 个候选模型，实际权限以调用结果为准。':existing?'预设列表 · 可用已保存的密钥刷新。':'预设列表 · 填写密钥后可刷新服务商模型。';
  }
  choices.onchange=()=>{
    const manual=choices.value==='@manual';
    if(!manual)model.input.value=choices.value;
    choices.title=choices.selectedOptions[0].text;
    model.node.hidden=!manual;
    if(manual)model.input.focus();
  };
  for(const input of [key,host.input,port.input,user.input,password.input])input.addEventListener('input',()=>{
    version++;refresh.disabled=false;
    if(live||note.textContent){live=null;renderModels(choices.value==='@manual');}
  });
  const paint = () => {
    if(previousProvider&&previousProvider!==provider.value){key.value='';model.input.value='';}
    previousProvider=provider.value;version++;live=null;refresh.disabled=false;renderModels();
    const p = AI_KEY_PROVIDERS.find(x => x[0] === provider.value);
    model.input.placeholder = p?.[2] ? '默认 ' + p[2] : '填写模型 ID';
    customBox.hidden = provider.value !== 'custom';
    name.node.querySelector('span').textContent = customBox.hidden ? '名称（自己认得就行）' : '全局通道名称';
    const modelLabel=customBox.hidden?'手动输入模型 ID':'模型 ID（必填）';
    model.node.querySelector('span').textContent=modelLabel;
    model.input.setAttribute('aria-label',modelLabel);
    name.input.setAttribute('aria-label',name.node.querySelector('span').textContent); name.input.maxLength=60;
    name.input.placeholder=provider.value==='deepl'?'DeepL':customBox.hidden?'比如：公司 DeepSeek':'显示在 Signal 和网页翻译的通道列表中';
  };
  provider.addEventListener('change', paint); paint();
  let result = false;
  const save = async () => {
    error.textContent = '';
    const record = { quotaPath:quotaPath.input.value,quotaUnit:quotaUnit.input.value,quotaField:quotaField.input.value,proxyHost:host.input.value, proxyPort:port.input.value, proxyUser:user.input.value, proxyPassword:password.input.value, id: existing?.id || '', provider: provider.value, name: name.input.value.trim(), key: key.value.trim(), model: model.input.value.trim(), apiFormat: format.value, baseUrl: base.input.value.trim() };
    if(record.provider==='deepl'){record.model='';record.name=record.name||'DeepL';record.baseUrl='';}
    if(record.provider==='custom'&&!record.name){error.textContent='请填写全局通道名称'; name.input.focus();return;}
    if (!existing && !record.key) { error.textContent = '请粘贴 API Key'; return; }
    let r = null; try { r = await api.aiKeySave(record); } catch {}
    if (r?.ok) { aiQuotas.delete(existing?.id||r.id); result = true; closeModal(true); } else error.textContent = r?.error || '没保存上，请重试';
  };
  await openModal(existing ? '修改 AI 密钥' : '添加 AI 密钥', [
    el('label', { class: 'field' }, el('span', { text: 'AI 服务' }), provider), name.node,
    el('label', { class: 'field' }, el('span', { text: 'API Key' }), key), picker, model.node, customBox, proxy, error],
    [btn('取消', () => closeModal(null)), btn('保存', () => save(), 'primary')]);
  return result;
}

const CSS = `
/* AI 密钥 */
#engines.engines{align-items:center;max-width:100%;min-width:0;gap:5px}
#engines>.engine{background:transparent;box-shadow:none;border-color:transparent;padding-inline:6px;backdrop-filter:none;-webkit-backdrop-filter:none}
#engines>.engine-attention span{color:var(--danger);opacity:1}
#engines>.engine-btn:hover{background:var(--brass-soft)}
@media(min-width:1080px){#engines.engines{flex-wrap:nowrap;overflow-x:auto;justify-content:safe flex-end;scrollbar-width:thin}#engines.engines>.engine{flex:none}}
.ai-model-picker {min-width:0;display:grid;gap:6px}
.ai-model-picker[hidden],.ai-model-picker + .field[hidden] {display:none!important}
.ai-model-picker > span {color:var(--g-ink-2,var(--ink-2));font-size:13px;font-weight:600}
.ai-model-picker > div {display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto;gap:8px}
.ai-model-picker select {width:100%;min-width:0;text-overflow:ellipsis}
.ai-model-picker .hint {margin:0;font-size:12px;line-height:1.45}
.ai-key-row small { word-break: break-all; grid-column:1/-1; }
.ai-key-row > b {overflow-wrap:anywhere}
.ai-key-row .ai-quota {grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 12px;background:var(--brass-soft);padding:9px 12px;border-radius:12px;margin-top:7px;font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.ai-key-row .ai-quota.muted {padding:0;background:none;font-size:12px;color:var(--g-ink-2,var(--ink-2))}
.ai-quota strong,.ai-quota span {display:block}
.ai-quota span {font-size:12px;color:var(--g-ink-2,var(--ink-2))}
.ai-quota button.btn {font-size:12px;min-height:30px;padding:5px 10px}
.ai-key-custom details[open] > .field {display:block;margin-top:10px}
.ai-key-note { margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--brass-soft); color: var(--ink); }
.ai-key-note:empty, .ai-key-note:is([data-blank]) { display: none; }
.ai-key-custom { display: grid; gap: 12px; }
.ai-key-custom[hidden] { display: none; }
.ai-key-proxy { min-width:0; border-top:1px solid var(--g-edge-2,var(--line)); padding-top:10px }
.ai-key-proxy .ai-key-custom { grid-template-columns:minmax(0,1fr) minmax(0,1fr); margin:10px 0 8px }
.ai-key-proxy :is(.field,input) { min-width:0; width:100% }
.ai-key-proxy .muted { font-size:12px; color:var(--ink-3) }
@media(max-width:440px){.ai-key-proxy .ai-key-custom {grid-template-columns:minmax(0,1fr)}}
`;

module.exports = function prepareAiKeys(ui) {
  const app = path.join(ui, 'app.js'), css = path.join(ui, 'app.css');
  let source = fs.readFileSync(app, 'utf8').replace(/\r\n/g, '\n');
  if (source.includes('function aiKeysChip()')) return;
  const chipCall = '    scanChip());', fnAnchor = 'function scanChip() {';
  const noKey = "el('p', { class: 'hint', text: '还没找到可用的 AI 密钥。请先在任意聊天窗口的翻译设置里添加 OpenAI、Claude、Gemini 或 DeepSeek 等密钥，再回来点「电脑排查」。' })],\n      [btn('知道了', () => closeModal(null), 'primary')]);";
  for (const a of [chipCall, fnAnchor, noKey]) if (source.split(a).length !== 2) throw Error('AI scan UI changed shape; update tools/prepare-ai-keys.cjs: ' + a.slice(0, 40));
  const translate=fs.readFileSync(path.join(ui,'../patch/contentscript/wbx-translate.js'),'utf8');
  const lists=translate.match(/const MODEL_LISTS = \{([^}]+)\}/)?.[1];
  if(!lists)throw Error('Translation model presets missing');
  const presets=Object.fromEntries([...lists.matchAll(/(\w+):\s*\[([^\]]*)\]/g)].map(m=>[m[1],[...m[2].matchAll(/'([^']+)'/g)].map(t=>t[1])]));
  if(!presets.deepseek?.length)throw Error('Missing DeepSeek presets');
  source = source.replace(chipCall, '    aiKeysChip(), scanChip());')
    .replace(fnAnchor, 'const AI_KEY_PROVIDERS = ' + JSON.stringify(AI_KEY_PROVIDERS) + ';\nlet aiKeyCount = null;\n' +
      'const aiQuotas=new Map(),aiModelPresets='+JSON.stringify(presets)+';\n'+[aiKeysChip, aiQuotaRow, checkSavedKey, aiKeysPanel, aiKeyEditor].map(f => f.toString()).join('\n') + '\n' + fnAnchor)
    .replace(noKey, "el('p', { class: 'hint', text: '还没找到可用的 AI 密钥。点首页右上角的「AI 密钥」添加一个（OpenAI、Claude、Gemini、DeepSeek 等），所有分身的网页翻译也能一起用。' })],\n      [btn('关闭', () => closeModal(null)), btn('去添加', () => closeModal('keys'), 'primary')]).then(v => { if (v === 'keys') aiKeysPanel(); });");
  fs.writeFileSync(app, source);
  fs.appendFileSync(css, CSS);
};
