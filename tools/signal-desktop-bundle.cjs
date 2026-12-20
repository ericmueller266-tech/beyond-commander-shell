const fs=require('node:fs'),path=require('node:path');
module.exports=(dir,bundle)=>{
 function swap(a,b){
   if(!bundle.includes(a))throw Error('Signal desktop adapter missing '+a.slice(0,75));
   bundle=bundle.replace(a,()=>b);
 }
 swap('if (!matches(g.matches, href)) continue;',`if(!g.files.some(f=>/\\/(wbx-crm|wbx-translate)\\.js$/.test(f[0])))continue;`);
 swap('if (location.protocol === "https:" && (','if (globalThis.__sdGate || (');
 swap('const h = location.hostname;', "const h = location.hostname; if(globalThis.__sdGate)return 'signalDesktop';");
 swap('function crmThreadKey() {',"function crmThreadKey() { if(globalThis.__sdGate)return globalThis.__sdGate.thread();");
 swap('function crmGuessLabel() {',"function crmGuessLabel() { if(globalThis.__sdGate)return globalThis.__sdGate.label();");
 // Only this isolated desktop bundle runs on the host-verified Signal renderer.
 swap("function isBeyondCaller(sender) {",`function isBeyondCaller(sender) {
   if(globalThis.__sdGate && sender?.id===chrome.runtime.id && sender.frameId===0 && sender.tab &&
      sender.url===location.href && window===top && location.protocol==='file:' && location.pathname.endsWith('/background.html'))return true;`);
 // Only the desktop-only bundle, verified top frame and same document can call the media service.
 swap("if(url.protocol!=='https:'||!drawerSites.has(url.hostname))return;",
      "if(!globalThis.__sdGate||window!==top||location.protocol!=='file:'||sender.url!==location.href||!url.pathname.endsWith('/background.html'))return;");
 swap("const sources=Object.fromEntries(Array.from(rail.querySelectorAll('[data-bt-action]')",`const historyButton=railButton('history','记录','history',openHistory,'聊天记录');
    delete railBtns.history;
    function openHistory(exportOp='',thread=''){
    if(typeof exportOp!=='string')exportOp='';
    menu(exportOp?'导出方式':'聊天记录',historyButton);
    const modes=[['','不分卷（TXT）'],['day','按天分卷'],['week','按周分卷'],['month','按月分卷'],['chars:50000','每卷约 5 万字'],['chars:100000','每卷约 10 万字'],['chars:200000','每卷约 20 万字']];
    const choices=exportOp?modes.map(([mode,label])=>[exportOp,label,mode]):[['sdCopy','复制已加载对话（含发言人）'],['sdExport','导出已加载聊天记录…'],['sdAll','导出全部可读取记录…']];
    for(const [op,label,split] of choices){
      const item=button(label,flyout,async event=>{
        if(!event.isTrusted||item.disabled)return;
        const id=globalThis.__sdGate.thread().slice(7);
        if(!id||(thread&&thread!==id)){closeMenu();return;}
        if(op!=='sdCopy'&&!exportOp){openHistory(op,id);return;}
        item.disabled=true;closeMenu();
        try{const note=await globalThis.__btRuntime.host(op,{id,split},900000);if(note)notify(note);}
        catch{notify('暂时无法读取当前会话');}finally{item.disabled=false;}
      });
      item.style.cssText='width:100%;text-align:left;padding-inline:10px;min-height:32px;margin:3px 0';
    }
    if(exportOp){
      flyout.style.maxHeight='calc(100vh - 16px)';
      flyout.style.overflowY='auto';
      flyout.style.top=Math.max(8,Math.min(innerHeight-flyout.offsetHeight-8,historyButton.getBoundingClientRect().top||86))+'px';
    }}
    const sources=Object.fromEntries(Array.from(rail.querySelectorAll('[data-bt-action]')`);
 swap("book: ['M4 19.5", "history:['M3 12a9 9 0 1 0 2.6-6.4L3 8','M3 3v5h5','M12 7v5l3 2'],book: ['M4 19.5");
 const where=bundle.indexOf('"contentscript/wbx-translate.js", function');
 if(where<0)throw Error('missing web translator');
 const head=bundle.slice(0,where);bundle=bundle.slice(where);
 swap('if (location.protocol === "https:" && (','if (globalThis.__sdGate || (');
 swap("const active = () => location.protocol === 'https:' && (","const active = () => !!globalThis.__sdGate || (");
 swap("const EXTRA = /","const EXTRA = true || /");
 swap('if (strictGuardReady() || !composerAdapter.active()) return;', `if (globalThis.__sdGate.approved(e) || strictGuardReady() || !composerAdapter.active()) return;
        if(e.isTrusted&&e.target.closest?.(globalThis.__sdGate.field)&&
           ((e.type==='beforeinput'&&/^(insertText|insertCompositionText|insertFromPaste|delete)/.test(e.inputType))||e.type==='paste'))return;`);
 swap('function editors() {','function editors() { return [...document.querySelectorAll(globalThis.__sdGate.field)].filter(visible);');
 swap('function stamp(el) {',`function stamp(el) {
   if(el)return JSON.stringify(['signalDesktop',globalThis.__sdGate.thread()]);`);
 swap("const webChatKey=()=>editor?", "const webChatKey=()=>editor&&globalThis.__sdGate.thread()?");
 swap('function getSenderLabel(el) {',`function getSenderLabel(el) {if(el.closest('.module-message__text--outgoing,.module-message--outgoing'))return '我';if(el.closest('.module-message__text--incoming,.module-message--incoming'))return '对方';`);
 swap('function isMessageText(el, keep = false) {',`function isMessageText(el, keep = false) {
   return el.matches('.module-message__text:not(.module-message__text--error):not(.module-message__text--delete-for-everyone)')&&!el.closest('.module-message__alt-accessibility-tree')&&!!original(el)&&!!el.getClientRects().length;`);
 swap('const original = el => {',`const original = el => {
   if(el.matches('.module-message__text')){
     if(el.closest('.module-message__alt-accessibility-tree'))return '';
     const clone=el.cloneNode(true);clone.querySelectorAll('[data-tr-owned],button,time,[class*="metadata"],[class*="timestamp"]').forEach(n=>n.remove());
     return clean(clone.textContent);
   }`);
 swap('function candidates() {',`function candidates() {
   pruneIo();
   return new Set([...document.querySelectorAll('.module-message__text')].filter(n=>nearScreen(n)&&isMessageText(n)));`);
 swap('if ((location.hostname===\'voice.google.com\' && el.matches(', 'if (el.matches(".module-message__text") || (location.hostname===\'voice.google.com\' && el.matches(');
 // Keep the send guard and translator alive on the pairing screen, but reserve space only in a chat.
 swap('function applyBar() {',`function signalConversationVisible(){
   const visibleNode=n=>!!n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&!n.closest('[aria-hidden="true"],[hidden]');
   if([...document.querySelectorAll(globalThis.__sdGate.field+',.module-ConversationHeader__header__info__title')].some(visibleNode))return true;
   return !!globalThis.__sdGate.thread()&&[...document.querySelectorAll('.module-message__text')].some(visibleNode);
 }
 function applyBar() {`);
 swap('const active = composerAdapter.active();','const active = composerAdapter.active() && signalConversationVisible();');
 swap('const on = !!cfg.dockOpen && !cfg.barCollapsed && composerAdapter.active();','const on = !!cfg.dockOpen && !cfg.barCollapsed && composerAdapter.active() && signalConversationVisible();');
 swap('if (!cfg.barCollapsed && composerAdapter.active() && !document.documentElement.classList.contains(\'bt-railed\'))', 'if (!cfg.barCollapsed && signalConversationVisible() && composerAdapter.active() && !document.documentElement.classList.contains(\'bt-railed\'))');
 swap("if (e.key !== 'Enter' || own(e.target) || waContactControl(e.target)) return;", "if(globalThis.__sdGate.approved(e))return; if (e.key !== 'Enter' || own(e.target) || waContactControl(e.target)) return;");
 swap("const route = composerAdapter.route(node);", "if(globalThis.__sdGate.approved(e))return; const route = composerAdapter.route(node);");
 swap('function boot() {',`function boot() {
   const sends=new WeakMap();
   setInterval(()=>{
     if(document.hidden)return;
     const thread=globalThis.__sdGate.thread();
     if(!thread)return;
     for(const node of document.querySelectorAll('.module-message--outgoing .module-message__metadata__status-icon--sending')){
       const state=sends.get(node),now=Date.now();
       if(!state||state.thread!==thread||now-state.last>15000){sends.set(node,{thread,start:now,last:now});continue;}
       state.last=now;
       if(!state.warned&&now-state.start>=45000){
         state.warned=true;
         notify(navigator.onLine?'Signal 仍在发送。请检查网络、手机端消息和已关联设备，避免重复发送。':'网络已断开，请恢复连接后核对发送状态，避免重复发送。');
       }
     }
   },5000);
   let wasChat,queued=false;
   const checkChat=()=>{
     queued=false;
     const isChat=signalConversationVisible();
     if(isChat===wasChat)return;
     wasChat=isChat;
     if(!isChat){
       if(crmOpen())crmCommand('close');
       globalThis.closeBeyondMediaDraft?.();
       for(const id of ['bt-more-tools','bt-rail-menu']){
         const el=document.getElementById(id);if(el){el.hidden=true;el.style.setProperty('display','none','important');}
       }
     }
     applyBar();
   };
   const queueChat=changes=>{
     if(queued||document.hidden)return;
     if(Array.isArray(changes)&&changes.every(m=>m.target.closest?.('#ct-ui,[data-tr-owned],.ql-editor,.module-message__text')))return;
     queued=true;setTimeout(checkChat,80);
   };
   document.addEventListener('visibilitychange',queueChat);
   new MutationObserver(queueChat).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','aria-hidden','class']});
   window.addEventListener('resize',queueChat);
   queueChat();
 `);
 swap('function boot() {',`function boot() {
   globalThis.__sdManual=()=>cfg.lang!=='zh-CN'&&hanConfirm&&cfg.sendMode!=='shortcut'&&!composing&&!outgoing&&!writing&&!needsReview();
   globalThis.__sdSending=()=>!!outgoing;
   globalThis.__sdPending=()=>!!(outgoing||writing||composing);
   globalThis.__sdDraft=el=>{if(cfg.draft!=='off'&&cfg.sendMode!=='shortcut'&&sync(el)===el)void translateDraft(el,false);};`);
 swap("document.addEventListener('bt-strict-translator-ready', e => e.preventDefault(), true);","document.addEventListener('bt-strict-translator-ready', e => e.preventDefault(), true);globalThis.__sdBoot=true;");
 swap('function waContactControl(target) {', 'function waContactControl(target) { if(globalThis.__sdGate.approved({target}))return true;');
 const guard=fs.readFileSync(path.join(__dirname,'assets/signal-desktop-guard.js'),'utf8');
 const source="(()=>{if(window!==top||location.protocol!=='file:'||!location.pathname.endsWith('/background.html'))return;\n"+guard+"\nif(globalThis.__btRuntime)return;\n"+head+bundle+"\n})();";
 new Function(source);
 fs.writeFileSync(path.join(dir,'inject/signal-desktop.js'),source);
 // 绿色模式（BT_SD_GREEN_V1）：只保留嵌入要用的最少东西——向指挥舱报到、心跳、当前会话 id。
 // 没有翻译、发送前检查、客户跟进、转写、悬停预览、复制署名；不拦任何按键，不往页面里加任何东西。
 const green="(()=>{if(window!==top||location.protocol!=='file:'||!location.pathname.endsWith('/background.html'))return;\n"+
  "if(globalThis.__sdGate)return;\n"+
  "let closed=false,wake=null;const queue=[{op:'hello',data:{url:location.href,green:true}}];\n"+
  "globalThis.__sdGate={green:true,field:"+JSON.stringify(':is(.CompositionArea,[data-testid=\"CompositionInput\"]) .ql-editor')+",\n"+
  " ready:()=>!closed,approved:()=>false,\n"+
  " thread(){const a=document.querySelectorAll('.module-conversation-list__item--contact-or-conversation--is-selected[data-id]');const id=a.length===1&&a[0].dataset.id;return id?'signal:'+id:'';},\n"+
  " label(){return document.querySelector('.module-ConversationHeader__header__info__title')?.textContent?.trim()||'';},\n"+
  " beat(){return !closed;},\n"+
  " stop(){closed=true;wake?.();}};\n"+
  "globalThis.__btPump=()=>closed?Promise.resolve([]):queue.length?Promise.resolve(queue.splice(0)):new Promise(ok=>{const t=setTimeout(()=>{wake=null;ok([]);},25000);wake=()=>{clearTimeout(t);wake=null;ok(queue.splice(0));};});\n"+
  "globalThis.__btReply=()=>{};globalThis.__btEvent=()=>{};\n"+
  "})();";
 new Function(green);
 fs.writeFileSync(path.join(dir,'inject/signal-desktop-green.js'),green);
};
