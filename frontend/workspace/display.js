let msgTimer = 0;
function status(text, kind = 'info') {
  // BT_MODAL_TOAST_V1：弹窗开着时提示浮在弹窗上面
  const mr = document.getElementById('modalRoot');
  if (mr && mr.hidden === false && text) {
    let f = document.getElementById('modalToast');
    if (!f) { f = document.createElement('div'); f.id = 'modalToast'; f.setAttribute('role', 'status'); document.body.append(f); }
    f.textContent = text; f.className = 'modal-toast ' + kind; f.hidden = false;
    clearTimeout(f._t); f._t = setTimeout(() => { f.hidden = true; }, 8000);
  }
  const m = $('msg'); m.textContent = text; m.className = 'msg ' + kind;
  const sm = $('sideMsg'); if (sm) { sm.textContent = text; sm.className = 'side-msg ' + kind; }
  clearTimeout(msgTimer); msgTimer = setTimeout(() => { m.textContent = ''; m.className = 'msg';  const sm2 = $('sideMsg'); if (sm2) sm2.textContent = ''; }, 8000);
}

// Keep the new-tab button reachable. Measure without arrows to avoid resize hysteresis.
(() => {
  const box = document.getElementById('navTabs');
  if (!box || document.getElementById('navNextPage')) return;
  function arrow(dir, id, title) {
    const b = el('button', { id, type:'button', class:'nav-btn', title, 'aria-label':title,
      'aria-controls':'navTabs', text:dir < 0 ? '‹' : '›' });
    b.style.cssText='display:none;font-size:24px;cursor:pointer';
    b.onclick = () => box.scrollBy({left:dir*Math.max(48,box.clientWidth-64)});
    return b;
  }
  const prev=arrow(-1,'navPrevPage','查看左侧标签页'), next=arrow(1,'navNextPage','查看右侧标签页');
  box.before(prev); box.after(next);
  function state(){
    prev.disabled=box.scrollLeft<=0.5;
    next.disabled=box.scrollLeft+box.clientWidth>=box.scrollWidth-1;
  }
  let frame, resize=false, measure=false, lastSelection;
  function update(reveal,structure=true){
    resize ||= reveal;
    measure ||= structure;
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      // The paging arrows take space. Reveal the last selected tab only
      // after measuring the final strip, outside the host-rectangle report.
      const selected=box.dataset.selected;
      // Changing only the selected tab does not alter tab widths.
      if(measure){
        measure=false;
        const left=box.scrollLeft;
        prev.style.display=next.style.display='none';
        if(box.clientWidth && box.scrollWidth>box.clientWidth){
          prev.style.display=next.style.display='grid';
          box.scrollLeft=left;
        }
      }
      if(prev.style.display==='grid' && (resize || selected!==lastSelection))
        box.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
      lastSelection=selected;
      resize=false;
      state();
    });
  }
  box.addEventListener('scroll',state,{passive:true});
  new ResizeObserver(()=>update(true)).observe(box.parentElement);
  new MutationObserver(records=>update(false,records.some(r=>r.type==='childList')))
    .observe(box,{childList:true,attributes:true,attributeFilter:['data-selected']});
})();

const comfortKey='commander:comfort:v1';
let requestedComfort='balanced',lagHits=0,lightUntil=0;
function comfort(mode,automatic=false){
  if(!automatic){
    requestedComfort=['eco','balanced','auto'].includes(mode)?mode:'balanced';
    lagHits=0;lightUntil=0;
  }
  if(typeof S!=='undefined'&&S?.lightStartup)mode='eco';
  if(mode==='auto')mode=lightUntil>Date.now()?'eco':'balanced';
  if(!['eco','balanced'].includes(mode))mode='balanced';
  document.documentElement.dataset.comfort=mode;
  try{localStorage.setItem(comfortKey,requestedComfort);}catch{}
  applySmooth();
  window.dispatchEvent(new Event('commander-comfort'));
  Promise.resolve(api?.setComfort?.(mode)).catch(()=>{});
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
function comfortPicker(){
  const picker=el('select',{'aria-label':'性能模式'},...['自动（推荐）','均衡','节能'].map((text,i)=>el('option',{text,value:['auto','balanced','eco'][i]})));
  picker.value=requestedComfort;
  const note=el('small',{'aria-live':'polite'});
  function describe(){
    note.textContent=({auto:'连续卡顿时自动省电，两分钟后恢复。',balanced:'适合日常聊天和办公。',eco:'电脑卡顿或想省电时选这个。暂停动态壁纸、背景动画和玻璃效果。'})[picker.value];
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
