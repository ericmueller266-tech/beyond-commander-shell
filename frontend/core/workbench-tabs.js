const BT_WB_LANGUAGES = [
    ['en', '英语'], ['zh-CN', '中文（须翻译核对）'], ['ja', '日语'], ['ko', '韩语'], ['yue', '粤语（香港）'], ['es', '西班牙语'],
        ['fr', '法语'], ['de', '德语'], ['pt', '葡萄牙语'], ['ru', '俄语'],
        ['it', '意大利语'], ['nl', '荷兰语'], ['pl', '波兰语'], ['tr', '土耳其语'], ['ar', '阿拉伯语'], ['id', '印尼语'], ['vi', '越南语'], ['th', '泰语'], ['ms', '马来语'], ['hi', '印地语'], ['tl', '菲律宾语'],["da","丹麦语"],["sv","瑞典语"],["fi","芬兰语"],["el","希腊语"],["ga","爱尔兰语"],["cs","捷克语"],["sk","斯洛伐克语"],["hu","匈牙利语"],["ro","罗马尼亚语"],["bg","保加利亚语"],["hr","克罗地亚语"],["sl","斯洛文尼亚语"],["et","爱沙尼亚语"],["lv","拉脱维亚语"],["lt","立陶宛语"],["mt","马耳他语"],["uk","乌克兰语"],["be","白俄罗斯语"],["no","挪威语"],["se","萨米语（北萨米语）"],["is","冰岛语"],["sr","塞尔维亚语"],["bs","波斯尼亚语"],["cnr","黑山语"],["mk","马其顿语"],["sq","阿尔巴尼亚语"],["lb","卢森堡语"],["rm","罗曼什语"],["ca","加泰罗尼亚语"],["la","拉丁语"],["cy","威尔士语"],["eu","巴斯克语"],["gl","加利西亚语"],["gd","苏格兰盖尔语"],["fo","法罗语"],["hy","亚美尼亚语"],["ka","格鲁吉亚语"],["az","阿塞拜疆语"],["kk","哈萨克语"]
];
function createWorkbenchTabs(host){
 let pendingMemory=null;
 function select(make,label,parent,values,value){const l=make('label',label,parent),n=make('select',undefined,l);n.setAttribute('aria-label',label);for(const [id,name]of values)make('option',name,n).value=id;n.value=value;return n;}
 const chat={id:'chat',label:'当前聊天',render({body,make,button,field,message,refresh}){
  const prefs=normalizeChatPreferences(host.getState()),label=host.getLabel(),scope=host.getChatScope();
  make('p','语言、通道、语气和上下文跟着当前聊天保存；新聊天使用所在工作区的默认设置。',body).className='bp-small';
  if(!scope){make('p','账号或聊天尚未就绪，请先打开一个聊天。',body);return;}
// #target web desktop
  const grid=make('div',undefined,body);grid.className='bp-review-grid';const tint=select(make,'译文气泡颜色',grid,[['','恢复默认'],['sea','海蓝'],['mint','薄荷绿'],['amber','琥珀黄']],prefs.translationTint);const lang=select(make,'当前聊天发送语言',grid,BT_WB_LANGUAGES,prefs.lang),tone=select(make,'当前聊天语气',grid,BT_TONES,prefs.tone),context=select(make,'翻译上下文条数',grid,[[0,'关闭，不附带上下文'],[1,'最近 1 条'],[2,'最近 2 条'],[3,'最近 3 条'],[4,'最近 4 条'],[8,'最近 8 条'],[12,'最近 12 条']],String(prefs.translationContext));
// #endtarget
// #target compat
  const grid=make('div',undefined,body);grid.className='bp-review-grid';const lang=select(make,'当前聊天发送语言',grid,BT_WB_LANGUAGES,prefs.lang),tone=select(make,'当前聊天语气',grid,BT_TONES,prefs.tone),context=select(make,'翻译上下文条数',grid,[[0,'关闭，不附带上下文'],[1,'最近 1 条'],[2,'最近 2 条'],[3,'最近 3 条'],[4,'最近 4 条'],[8,'最近 8 条'],[12,'最近 12 条']],String(prefs.translationContext));
// #endtarget
  const fields={};for(const [lane,title]of [['draft','输入翻译通道'],['bubble','消息翻译通道'],['reverse','中文回翻通道']])fields[lane]=select(make,title,grid,host.providers(),prefs[lane]);
  make('p','消息上下文支持 AI 通道、本地腾讯混元和 DeepL（DeepL 只拿来理解，不翻译、不计费）。微软免费、谷歌免费只翻当前消息。智能回复的上下文条数单独设置。',body).className='bp-small';
  const preview=make('div',undefined,body);button('预览将附带的最近对话',body,()=>{preview.replaceChildren();const rows=host.contextPreview(Number(context.value));make('pre',rows.length?rows.join('\n'):'没有可附带的对话；检测通道不会携带聊天内容。',preview).className='bp-readonly';});
  const alias=field('工作区或账号标记',body,label.title,false,40),color=select(make,'标记颜色',body,BT_COLORS,label.color);const actions=make('div',undefined,body);actions.className='bp-row';
// #target web desktop
  async function save(asDefault=false){try{if(scope!==host.getChatScope())throw Error('聊天已切换，请重新打开设置');const next={...Object.fromEntries(Object.entries(fields).map(([k,n])=>[k,n.value])),lang:lang.value,tone:tone.value,translationTint:tint.value,translationContext:Number(context.value)};await host.saveSession(next,{asDefault,label:{title:alias.value,color:color.value}});message(asDefault?'已保存，后续新聊天将使用这些默认值':'当前聊天设置已保存');}catch(e){message(e.message,true);}}
// #endtarget
// #target compat
  async function save(asDefault=false){try{if(scope!==host.getChatScope())throw Error('聊天已切换，请重新打开设置');const next={...Object.fromEntries(Object.entries(fields).map(([k,n])=>[k,n.value])),lang:lang.value,tone:tone.value,translationContext:Number(context.value)};await host.saveSession(next,{asDefault,label:{title:alias.value,color:color.value}});message(asDefault?'已保存，后续新聊天将使用这些默认值':'当前聊天设置已保存');}catch(e){message(e.message,true);}}
// #endtarget
  button('保存当前聊天设置',actions,()=>save()).className='bp-primary';button('设为新聊天默认',actions,()=>save(true));button('恢复此聊天默认设置',actions,async()=>{try{if(scope!==host.getChatScope())throw Error('聊天已切换');await host.resetSession();refresh();message('已恢复默认值');}catch(e){message(e.message,true);}});
 }};
 const memory={id:'memory',label:'修订记忆',render({body,make,button,field,message,refresh}){
  const scope=host.getChatScope();make('p','只保存你明确修订的原文和译文。相同聊天、目标语言和翻译设置下优先复用；删除后恢复使用模型缓存。',body).className='bp-small';
  const candidate=pendingMemory||host.getReviewRecord();pendingMemory=null;
  if(candidate){const seed=structuredClone(candidate);make('h4','修订当前译文',body);make('pre',seed.source,body).className='bp-readonly';const text=field('人工修订译文',body,seed.text||'',true,20000);button('保存修订并应用',body,async()=>{try{if(scope!==host.getChatScope()||seed.scope!==scope)throw Error('聊天已切换，请重新打开修订');await host.saveCorrection(seed,text.value);refresh();message('修订已记住；这一步不会发送聊天消息');}catch(e){message(e.message,true);}}).className='bp-primary';
  }else make('p','先翻译一条消息，再点击“修正并记住”。',body);
  const rows=host.getState().workbench.memory.filter(r=>r.scope===scope).sort((a,b)=>b.updated-a.updated);make('h4','当前聊天已保存 '+rows.length+' 条',body);for(const row of rows){const card=make('article',undefined,body);card.className='bp-card';make('pre',row.source,card);make('pre',row.text,card);const actions=make('div',undefined,card);actions.className='bp-row';button('编辑这条修订',actions,()=>{pendingMemory={...row};refresh();});button('忘记这条修订',actions,async()=>{try{await host.forgetCorrection(row.id);refresh();message('修订已移除，下次按当前模型设置翻译');}catch(e){message(e.message,true);}});}
 }};
 return{tabs:[chat,memory],seedMemory:record=>{pendingMemory=structuredClone(record);}};
}
    /* end BT translation config */
