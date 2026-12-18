const comfortKey='commander:comfort:v1';
let requestedComfort='balanced',lagHits=0,lightUntil=0;
function comfort(mode,automatic=false){
  if(!automatic){
    requestedComfort=['eco','balanced','smooth','auto'].includes(mode)?mode:'balanced';
    lagHits=0;lightUntil=0;
  }
  if(typeof S!=='undefined'&&S?.lightStartup)mode='eco';
  if(mode==='auto')mode=lightUntil>Date.now()?'eco':'balanced';
  if(!['eco','balanced','smooth'].includes(mode))mode='balanced';
  document.documentElement.dataset.comfort=mode;
  try{localStorage.setItem(comfortKey,requestedComfort);}catch{}
  applySmooth();
  window.dispatchEvent(new Event('commander-comfort'));
  Promise.resolve(api?.healthFix?.(mode)).catch(()=>{});
}
document.addEventListener('DOMContentLoaded',()=>{try{comfort(localStorage.getItem(comfortKey));}catch{}},{once:true});
let lastBeat=performance.now();
setInterval(()=>{
  const now=performance.now(),delay=now-lastBeat-1500;lastBeat=now;
  if(requestedComfort!=='auto'||document.hidden||delay>6000){lagHits=0;return;}
  if(lightUntil){
    if(Date.now()>=lightUntil){lightUntil=0;comfort('auto',true);}
    return;
  }
  lagHits=delay>220?lagHits+1:Math.max(0,lagHits-1);
  if(lagHits>=3){lagHits=0;lightUntil=Date.now()+120000;comfort('auto',true);}
},1500);
document.addEventListener('DOMContentLoaded',()=>{
  const rules=document.createElement('style');
  rules.textContent='@media(max-height:650px),(max-width:780px){#modalRoot .modal{max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);min-width:0}#modalBody{min-height:0;overflow:auto;overflow-wrap:anywhere}#modalActions{flex-wrap:wrap;gap:6px}#modalBody :is(input,select,textarea){min-width:0;max-width:100%;box-sizing:border-box}#modalBody .setrow{flex-wrap:wrap}} html[data-comfort="eco"] #modalRoot .modal{backdrop-filter:none;box-shadow:0 3px 12px #15274921}';
  document.head.appendChild(rules);
},{once:true});
async function recoveryCenter(){
  let h;try{h=await api.healthSnapshot();}catch{}
  if(!h?.checks)return status('体检数据暂时不可用。');
  const mode=el('select',{'aria-label':'性能模式'},...['节能','均衡','动画优先','自动（推荐）'].map((text,i)=>el('option',{text,value:['eco','balanced','smooth','auto'][i]})));
  mode.value=requestedComfort;
  const hint=el('p',{class:'hint'});
  const explain=()=>hint.textContent=({auto:'连续卡顿时临时使用节能档，两分钟后恢复均衡。',eco:'暂停动态壁纸，简化玻璃效果，降低桌宠和后台巡检频率。',balanced:'按窗口状态调整壁纸播放和桌宠帧率。',smooth:'提高桌宠待机帧率，保留当前外观。'})[mode.value]+' 不会自动切换会话或替你发送消息。';
  explain();mode.onchange=()=>{comfort(mode.value);explain();};
  const active=S?.activeId,target=navState?.active;
  const report=el('p',{class:'hint',role:'status',text:'已接入 '+(h.embedded||0)+' 个浏览器窗口，连接异常 '+(h.disconnected||0)+' 个。'});
  const tools=el('div',{class:'appearance-actions',style:'display:flex;flex-wrap:wrap;gap:8px'},
    btn('修复布局并复检',()=>closeModal('local'),'primary'),
    btn('重新载入当前补丁',()=>closeModal('patch')),
    btn('导出脱敏摘要',()=>{
      const summary={created:new Date().toISOString(),mode:mode.value,connected:h.embedded,disconnected:h.disconnected,
        checks:h.checks.map(({id,level})=>({id,level}))};
      const a=document.createElement('a');a.download='指挥舱体检摘要.json';
      a.href=URL.createObjectURL(new Blob([JSON.stringify(summary,null,2)],{type:'application/json'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      report.textContent='摘要仅包含检查项状态、窗口数量、性能模式和生成时间。';
    }));
  let keys=[];try{keys=await api.aiKeys()||[];}catch{}
  const rows=keys.map(k=>{
    const result=el('span',{class:'h-text',text:k.proxyHost?'使用 SOCKS5':'直接连接'});
    const probe=btn('检测连接',async()=>{
      probe.disabled=true;const start=performance.now();result.textContent='正在检测…';
      try{
        const r=await api.aiModels({id:k.id,provider:k.provider,checkSaved:true});
        result.textContent=(r?.message||r?.error||'未取得模型列表')+' · '+Math.round(performance.now()-start)+' ms'+(k.proxyHost?' · SOCKS5':'');
      }catch{result.textContent='连接失败，请检查网络和密钥';}
      finally{probe.disabled=false;}
    });
    return el('div',{class:'h-row',style:'display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;height:auto;overflow-wrap:anywhere'},el('b',{text:k.name||k.provider}),probe,Object.assign(result,{style:'grid-column:1/-1;white-space:normal'}));
  });
  const action=await openModal('故障修复中心',[el('div',{class:'health'},
    el('label',{class:'setrow'},el('b',{text:'性能模式'}),mode),hint,report,
    el('div',{class:'h-rows'},...h.checks.filter(x=>['win','patch','gpu','translate','stall'].includes(x.id)).map(c=>el('div',{class:'h-row','data-level':c.level},el('b',{text:c.name}),el('span',{class:'h-text',text:c.text})))),
    tools,el('h5',{text:'API 与代理'}),el('p',{class:'hint',text:rows.length?'点击检测才会通过该密钥的连接配置请求模型列表，不发送聊天内容。部分服务不支持此项。':'暂无可检测的密钥。'}),...rows)],
    [btn('返回体检',()=>closeModal('back')),btn('关闭',()=>closeModal(null))],true);
  if(action==='back')return healthPanel();
  if(action==='local'){
    if(active!==S?.activeId)return status('窗口已切换，请重新打开体检。');
    return status(await api.healthFix('repairLocal')?'已安排布局修复和补丁复检，未刷新网页。':'当前窗口忙，请稍后重试。');
  }
  if(action==='patch'){
    if(!target||active!==S?.activeId||navState?.tabId!==active||target!==navState.active)return status('请先打开要修复的网页。');
    if(!await confirmBox('重新载入当前补丁？',[el('p',{text:'当前标签页将刷新，未发送的草稿可能丢失。请先保存输入内容。'})],'重新载入'))return;
    if(active!==S?.activeId||navState?.active!==target||navState?.tabId!==active)return status('页面已切换，未刷新。');
    try{status(await api.nav('reloadPatch',{tabId:active,target})?'已请求重新载入当前标签页。':'未刷新，请检查补丁模式。');}catch{status('当前网页无法重新载入。');}
  }
}

function comfortPicker(){
  const picker=el('select',{'aria-label':'性能模式'},...['自动（推荐）','均衡','节能','动画优先'].map((text,i)=>el('option',{text,value:['auto','balanced','eco','smooth'][i]})));
  picker.value=requestedComfort;
  const note=el('small',{'aria-live':'polite'});
  function describe(){
    note.textContent=({auto:'连续卡顿时自动省电，两分钟后恢复。',balanced:'适合日常聊天和办公。',eco:'电脑卡顿或想省电时选这个。暂停动态壁纸、背景动画和玻璃效果。',smooth:'提高桌宠动画帧率，可能增加耗电。'})[picker.value];
    if(picker.value!=='eco'&&store.get('cmd:smooth','auto')==='on')note.textContent+=' 已在高级设置中关闭特效。';
  }
  picker.onchange=()=>{comfort(picker.value);describe();};
  describe();
  const row=el('label',{class:'setrow'},el('b',{text:'性能模式'}),picker,note);
  row.refreshHint=describe;
  return row;
}

function groupDisplayOptions(rows){
  const main=rows.find(r=>r.refreshHint);
  if(!main)return;
  const details=el('details',{},el('summary',{text:'高级设置 · 闪屏修复、后台省电与特效',style:'cursor:pointer;padding:14px 0'}));
  for(const r of rows){
    if(r===main)continue;
    const label=r.querySelector('b'), tip=r.querySelector('small');
    if(label?.textContent==='流畅模式'){
      label.textContent='精简特效（原流畅模式）';
      const p=r.querySelector('select');
      const hint=()=>{
        tip.textContent=requestedComfort==='eco'?'节能期间强制精简，退出节能后恢复你的选择。':'打开可关闭毛玻璃、动画和动态壁纸。自动按电脑配置决定，关闭时用电池也可播放壁纸。';
        main.refreshHint();
      };
      main.querySelector('select').addEventListener('change',hint);
      p.addEventListener('change',hint);hint();
    }
    if(label?.textContent==='后台窗口省电')tip.textContent='切走 15 秒后降低占用，仍可收消息。右键窗口选择深度静默会暂停收消息。';
    details.append(r);
  }
  rows.splice(0,rows.length,main,details);
}
