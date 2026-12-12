const fs=require('node:fs'),path=require('node:path');
const asset=name=>fs.readFileSync(path.join(__dirname,'assets',name+'.js'),'utf8');
function change(file,pairs){
 let body=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
 for(const [a,b] of pairs){
  if(body.includes(b))continue;
  if(!body.includes(a))throw Error('Missing UI anchor '+a.slice(0,64));
  body=body.replace(a,()=>b);
 }
 fs.writeFileSync(file,body);
}
module.exports=(ui,web)=>{
 change(path.join(ui,'app.js'),[
  ["  list.replaceChildren(next);\n  if (restoreFocus)",`  list.replaceChildren(next);
  const freshRow=list.querySelector('.ws.fresh.hot');
  if(freshRow&&api.petNoticeAt)requestAnimationFrame(()=>{
    if(!freshRow.isConnected||document.hidden||!innerWidth||!innerHeight)return;
    const r=freshRow.getBoundingClientRect(),box=list.getBoundingClientRect();
    if(r.width>0&&r.top>=box.top&&r.bottom<=box.bottom)
      Promise.resolve(api.petNoticeAt(Math.round(r.right*10000/innerWidth),Math.round((r.top+r.height/2)*10000/innerHeight))).catch(()=>{});
  });
  if (restoreFocus)`],
  ['async function healthPanel() {',asset('comfort-center')+'\nasync function healthPanel() {'],
  ["openModal('指挥舱体检', [box]","openModal('指挥舱体检', [btn('故障修复中心',()=>closeModal('recovery'),'primary'),box]"],
  ["if (v === 'clear') { await api.healthClear();","if(v==='recovery')return recoveryCenter();\n  if (v === 'clear') { await api.healthClear();"],
  ["const on = smoothWanted();","const on = document.documentElement.dataset.comfort==='eco'||smoothWanted();"],
  ["el('h4', { text: '流畅' }), el('label', { class: 'setrow' }, el('b', { text: '流畅模式' })",
   "el('h4', { text: '流畅' }), comfortPicker(), el('label', { class: 'setrow' }, el('b', { text: '流畅模式' })"]
 ]);
 change(path.join(ui,'personalize.js'),[
  ["document.addEventListener('visibilitychange',tick);","document.addEventListener('visibilitychange',tick);window.addEventListener('commander-comfort',tick);"],
  ["setInterval(tick,1500);","setInterval(()=>{if(video&&!document.hidden&&root.dataset.comfort!=='eco')tick();},1500);"],
  ["quiet,behavior,id);","quiet,behavior,p.petImage&&!p.petSkin?'legacy-photo':id);"]
 ]);
 change(web,[
  ['    async function undoTranslation() {',asset('draft-recovery')+'\n    async function undoTranslation() {'],
  ["check('livePreview', '边打边翻译'",asset('draft-recovery-panel')+"\n        check('livePreview', '边打边翻译'"],
  ["if(!webChatKey())return;msgListCache=null;","if(!webChatKey())return;if(addressField)addressField.value=chatAddress();msgListCache=null;"],
  ["terminologyPrompt(tonePrompt(getCustomPrompt(cfg.prompts,mode==='reply'?'reply':lane),cfg.tone),cfg.productivity",
   "terminologyPrompt(withAddress(tonePrompt(getCustomPrompt(cfg.prompts,mode==='reply'?'reply':lane),cfg.tone),lane),cfg.productivity"],
  ["if (cfg.lang !== 'yue' && leaksChinese(result)) {",
   "if(cfg.guardOutput!==false && /(?:^|\\n)\\s*(?:system prompt|developer message|translation instructions|original text to translate|系统提示词|翻译指令)\\s*[:：]/i.test(result)){notify('疑似提示词回显，已保留原文。');return;}\n            if (cfg.lang !== 'yue' && leaksChinese(result)) {"],
  ["if (!el || lastOriginal == null || value(el) !== lastTranslated) {","if (writing || outgoing || composing || !el || !visible(el) || stamp(el)!==context || lastOriginal == null || value(el) !== lastTranslated) {"],
  ["notify('已撤销，恢复原文');","cancelConfirm();review=null;clearPreview();notify('已撤销，恢复原文');"]
 ]);
};
