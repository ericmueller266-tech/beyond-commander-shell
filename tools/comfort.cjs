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
  ["const EXTRA_TEXT = 'gv-text-message-item .text,",`if(location.hostname==='voice.google.com'&&!document.getElementById('bt-gv-room')){
        const style=document.createElement('style');style.id='bt-gv-room';
        style.textContent='.content-container:has(> gv-threads-view gv-message-entry) > gv-call-sidebar:has(> .root:only-child > gv-in-call:only-child > gv-make-call-panel:only-child):not(:focus-within){display:none!important}';
        (document.head||document.documentElement).appendChild(style);
    }
    const EXTRA_TEXT = 'gv-message-list gv-message-item .message-row .subject-content-container.bubble,gv-text-message-item .text,`],
  ["const row=el.closest('gv-text-message-item,gv-message-item');",`const row=el.closest('gv-text-message-item,gv-message-item');
                const bubble=el.closest('gv-message-list gv-message-item .message-row .subject-content-container.bubble');
                if(bubble && bubble.querySelector('gv-annotation.content') && bubble!==el)return false;
                if(bubble===el && !bubble.querySelector('gv-annotation.content'))return false;`],
  ["if (!keep && !(POF && el.closest(POF_LIST))) {","if (!keep && !(POF && el.closest(POF_LIST)) && !(location.hostname==='voice.google.com' && el.closest('gv-message-list gv-message-item .message-row'))) {"],
  ["if (bubbleItself(el)) { row.classList.add","if ((location.hostname==='voice.google.com' && el.matches('gv-message-list gv-message-item .subject-content-container.bubble')) || bubbleItself(el)) { row.classList.add"],
  ["const igList = IG ? document.querySelector(IG_LIST) : null;","if(location.hostname==='voice.google.com')for(const list of document.querySelectorAll('gv-message-list'))roots.push(list);\n        const igList = IG ? document.querySelector(IG_LIST) : null;"],
  ["function getSenderLabel(el) {\n        return senderBySite(el)", "function getSenderLabel(el) {\n        if(location.hostname==='voice.google.com'&&el.closest('gv-message-item .message-row.outgoing'))return '我';\n        if(location.hostname==='voice.google.com'&&el.closest('gv-message-item .message-row.incoming'))return '对方';\n        return senderBySite(el)"],
  ["text = make('span', '', row);\n            if ((location.hostname==='voice.google.com'",`text = make('span', '', row);
            if(location.hostname==='voice.google.com'){
                row.translate=false;
                row.style.minWidth='0';
                row.style.maxWidth='100%';
                row.style.boxSizing='border-box';
                text.style.whiteSpace='pre-wrap';
                text.style.overflowWrap='anywhere';
                text.dir='auto';
            }
            if ((location.hostname==='voice.google.com'`],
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
