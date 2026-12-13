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
  ["  S = s;","  S = s;\n  if(s?.lightStartup && document.documentElement.dataset.comfort!=='eco')comfort('eco',true);"],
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
        const route=()=>{
            const sms=location.pathname.split('/').includes('messages');
            if(document.documentElement.hasAttribute('data-bt-gv-messages')!==sms)document.documentElement.toggleAttribute('data-bt-gv-messages',sms);
        };
        route();
        window.addEventListener('popstate',route);
        window.addEventListener('pageshow',route);
        window.navigation?.addEventListener?.('currententrychange',route);
        document.addEventListener('visibilitychange',route);
        setInterval(()=>{if(!document.hidden)route();},900);
        style.textContent='html[data-bt-gv-messages] gv-call-sidebar:has(> .root:only-child > gv-in-call:only-child > gv-make-call-panel:only-child){display:none!important}';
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
  ["notify('已撤销，恢复原文');","cancelConfirm();review=null;clearPreview();notify('已撤销，恢复原文');"],
  ["const metrics = new Map();","const metrics = new Map(), recentChannelSamples=new Map();\n    function recordDelivery(task,error){\n        if(!task.started||error?.message==='已取消')return;\n        const k=task.which+':'+task.provider;\n        const a=recentChannelSamples.get(k)||[];\n        a.push({ok:!error&&!task.trail?.length,ms:Math.max(0,performance.now()-(task.t0||performance.now()))});\n        if(a.length>30)a.shift();\n        recentChannelSamples.set(k,a);\n        if(recentChannelSamples.size>100)recentChannelSamples.delete(recentChannelSamples.keys().next().value);\n    }"],
  ["node.title = (provider !== 'off' && m?.why) || '';","const samples=recentChannelSamples.get(lane+':'+provider)||[];\n            const summary=samples.length?'本页最近 '+samples.length+' 次 · 所选通道成功率 '+Math.round(100*samples.filter(x=>x.ok).length/samples.length)+'% · 平均 '+(samples.reduce((s,x)=>s+x.ms,0)/samples.length/1000).toFixed(2)+' 秒':'';\n            node.title=provider==='off'?'':[summary,m?.why].filter(Boolean).join('\\n');"],
  ["        task.done = true;\n        clearTimeout(task.timer);","        task.done = true;\n        recordDelivery(task,error);\n        clearTimeout(task.timer);"],
  ["const cacheKey = JSON.stringify([configRev, which, to, text, contextMessages,","const instruction=webInstruction(which,text,to,customPrompt==='reply'?'reply':'translate');\n        const cacheKey = JSON.stringify([configRev,provider,isAIProvider(provider)?[webChatKey(),instruction,opts.author||'']:null, which, to, text, contextMessages,"],
  ["instruction:webInstruction(which,text,to,customPrompt==='reply'?'reply':'translate'), strict:","instruction, strict:"],
  ["const taskKey = laneName + ':' + cacheKey;","const taskKey = (force?'refresh:':'normal:') + laneName + ':' + cacheKey;"],
  ["if (!task.lostContext) cache.set(task.cacheKey, out);","if (!task.lostContext&&!task.trail?.length&&typeof out==='string'&&out.trim()) cache.set(task.cacheKey, out);"],
  ["const hints=isAIProvider(cfg.bubble)?terminologyPrompt('',cfg.productivity,src,to):'';","const hints=isAIProvider(cfg.bubble)?webInstruction('bubble',src,to):'';"],
  ["const archiveKey=anchored?JSON.stringify([scope,mid||time,src,to,mid?'':incoming])","const archiveKey=anchored?JSON.stringify([scope,mid||time,src,to,incoming,memoryVariant])"],
  ["if(cancelled||sig!==configRev)throw Error('已取消');","if(cancelled||sig!==configRev||scope!==webChatKey())throw Error('已取消');"],
  ["if (!currentChat()) throw Error('会话已变化');","if (!currentChat() || composing || !valid(s) || typeof result!=='string' || !result.trim()) throw Error('会话或输入已变化');"],
  ["if (writeError && (writeError.contextChanged || !currentChat())) throw writeError;","if(!currentChat()||composing||writeError?.contextChanged){sendAfter=false;translated=null;lastOriginal=null;return;}"],
  ["else if (autoSend && !fallbackNote) sendAfter = true;","else if (autoSend && !fallbackNote && !job.lostContext && !job.usedFallback && !document.hidden) sendAfter = true;"],
  ["get lostContext() { return task.lostContext === true; },","get usedFallback(){return !!task.trail?.length;},\n            get lostContext() { return task.lostContext === true; },"],
  ["if (sendAfter) setTimeout(() => { if (editor === el && translated && valid(translated) && !leakBlocked(value(el))) act(el); }, 30);","if (sendAfter) {const approved=translated;setTimeout(() => { if (!document.hidden&&!composing&&!writing&&!outgoing&&editor === el && approved&&translated===approved&&valid(approved)&&!leakBlocked(value(el))) act(el); }, 30);}"],
  ["const txt = original(el);\n            if (!txt) return null;","const txt = original(el);\n            if (!txt||!el.isConnected||el.closest('[aria-hidden=\"true\"],[hidden]')) return null;"],
  ["function voiceBody(el){","const gvBubbleSelector='gv-message-list :is(gv-message-item,gv-text-message-item) .message-row :is(.subject-content-container.bubble,.bubble-container > .bubble)';\n    function gvRendered(el){\n        if(!el?.isConnected||el.closest('[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,gv-thread-list,[data-tr-owned]'))return false;\n        const rect=el.getBoundingClientRect();\n        return rect.width>2&&rect.height>2&&getComputedStyle(el).visibility==='visible'&&(!el.checkVisibility||el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));\n    }\n    function gvText(bubble){\n        if(!gvRendered(bubble))return '';\n        const skip='[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[data-tr-owned],.ct-row,button,textarea,input,time,svg,mat-icon,[class*=\"timestamp\" i],[class*=\"attachment\" i],video,audio,gv-avatar';\n        const body=bubble.querySelector('gv-annotation.content,gv-annotation.message-content,.message-text')||bubble;\n        if(body.closest(skip))return '';\n        const out=[];\n        function visit(node){\n            if(node.nodeType===3){out.push(node.nodeValue);return;}\n            if(node.nodeType!==1||node.matches(skip))return;\n            const css=getComputedStyle(node);\n            if(css.display==='none'||css.visibility!=='visible'||css.contentVisibility==='hidden'||css.opacity==='0')return;\n            if(node.localName==='br'){out.push('\\n');return;}\n            if(node.localName==='img'&&node.classList.contains('emoji'))out.push(node.alt||'');\n            for(const child of node.childNodes)visit(child);\n            if(node!==body&&css.display==='block')out.push('\\n');\n        }\n        for(let n=body;n&&n!==bubble;n=n.parentElement){\n            const css=getComputedStyle(n);\n            if(css.display==='none'||css.visibility!=='visible'||css.opacity==='0')return '';\n        }\n        visit(body);\n        return out.join('').trim();\n    }\n    function voiceBody(el){\n  if(el.matches(gvBubbleSelector))return gvText(el);"],
  ["        const pofButtonBubble = POF","        if(location.hostname==='voice.google.com'&&el.closest(gvBubbleSelector)){\n            if(!el.matches(gvBubbleSelector))return false;\n            const txt=gvText(el);\n            return !!txt&&/[\\p{L}\\p{N}]/u.test(txt)&&!/^\\d{1,2}:\\d{2}(?:\\s*[ap]m)?$/i.test(txt);\n        }\n        const pofButtonBubble = POF"],
  ["        if (!composerAdapter.active()) return result;","        if (!composerAdapter.active()) return result;\n        if(location.hostname==='voice.google.com'){\n            for(const bubble of document.querySelectorAll(gvBubbleSelector)){\n                const r=bubble.getBoundingClientRect();\n                if(r.bottom>=-200&&r.top<=innerHeight+200&&r.right>0&&r.left<innerWidth&&isMessageText(bubble))result.add(bubble);\n            }\n        }"],
  ["            if (io && ioTargets.has(el)","            if (location.hostname!=='voice.google.com' && io && ioTargets.has(el)"],
  ["        document.addEventListener('scroll', scheduleScan, { capture: true, passive: true });","        document.addEventListener('scroll', scheduleScan, { capture: true, passive: true });\n        if(location.hostname==='voice.google.com'){\n            const recheck=()=>{if(!document.hidden&&cfg.bubble!=='off'&&composerAdapter.active())scheduleScan();};\n            document.addEventListener('visibilitychange',recheck);\n            window.addEventListener('pageshow',recheck);\n            let lastRoute='';\n            setInterval(()=>{\n                if(document.hidden||cfg.bubble==='off'||!composerAdapter.active())return;\n                if(lastRoute!==location.href){lastRoute=location.href;recheck();return;}\n                const list=document.querySelector('gv-message-list');\n                if(!list)return;\n                for(const b of list.querySelectorAll('.subject-content-container.bubble')){\n                    if(records.get(b)?.row.isConnected)continue;\n                    const r=b.getBoundingClientRect();\n                    if(r.top<innerHeight&&r.bottom>0&&gvText(b)){recheck();break;}\n                }\n            },3000);\n        }"]
 ]);
};
