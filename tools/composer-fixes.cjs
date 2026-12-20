module.exports=function(source){
 function swap(from,to){
   if(source.split(from).length!==2)throw Error('Composer anchor changed: '+from.slice(0,50));
   source=source.replace(from,()=>to);
 }
 swap(String.raw`/[A-Za-z\u00c0-\u024f\u0370-\u052f\u3040-\u30ff\uac00-\ud7af]/.test(text) || yueDraftOk(text)`,
      String.raw`/(?!\p{Script=Han})\p{L}/u.test(text) || yueDraftOk(text)`);
 swap('|| yueDraftOk(text))) return;', '|| yueDraftOk(text))) {cancelReverse();anchorStrip();return;}');
 swap("b.addEventListener('click', fn);\n        railBtns[id] = b;",`
 b.addEventListener('click',e=>{
   if(!['more','replyClock'].includes(id)){
     if(id!=='settings'){settings?.remove();settings=null;}
     if(id!=='appearance'){appearance?.remove();appearance=null;}
     if(id!=='media')globalThis.closeBeyondMediaDraft?.();
     if(id!=='crm'&&crmOpen())crmCommand('close');
     if(!['translate','replies','listen'].includes(id))closeDock();
     if(id!=='tools'&&productivity?.isOpen())productivity.close(false);
   }
   fn.call(b,e);
 });
 railBtns[id] = b;`);
 swap('const show = !!el && !document.hidden && composerAdapter.active()',`const picking=WA && !!el && [ ...document.querySelectorAll('[data-testid="emoji-picker"],[data-testid="emoji-panel"],[data-testid="emoji-picker-panel"],[data-testid="expression-picker"],[data-testid="emoji-picker-container"],[role="dialog"] [data-emoji],footer [aria-expanded="true"],[data-emoji-index="0"],footer [data-icon="keyboard"]') ].some(n=>visible(n));
        const show = !picking && !!el && !document.hidden && composerAdapter.active()`);
 swap('const observer = new MutationObserver(mutations => {',`let pickerFrame;
        const observer = new MutationObserver(mutations => {
            if(WA && strip && (!previewLine?.hidden || !reverseBox?.hidden) && !pickerFrame && mutations.some(m=>!own(m.target)&&m.type==='childList')){
                pickerFrame=requestAnimationFrame(()=>{pickerFrame=0;anchorStrip();});
            }`);
 const start=source.indexOf('        const threadRoute='),end=source.indexOf('        const epochAtStart=',start);
 if(start<0||end<0)throw Error('Bubble archive key changed');
 swap(source.slice(start,end),`        const stableKey=scope?JSON.stringify(['message-v2',scope,mid||time,src,incoming,...(to==='zh-CN'?[]:[to])]):'';
        const archiveKey=stableKey||JSON.stringify([scope,getBubbleCacheKey(src,to,contextMessages)]);
        const persist=cfg.persistCache!==false&&!globalThis.__sdGate?.temporary(el);
`);
 swap('    function bubbleAnchor(el)', '    const historyCache=translationCache();\n    function bubbleAnchor(el)');
 swap('if(!force && cfg.persistCache!==false)', 'if(!force && persist)');
 swap('if(!activeJob.lostContext && cfg.persistCache!==false)', 'if(out && !cancelled && sig===configRev && epochAtStart===cacheEpoch && persist)');
 swap('const candidate = !force && getCachedBubble(src, to,contextMessages);',`const pinned=!force&&stableKey&&historyCache.get(JSON.stringify([cacheEpoch,stableKey]));
        const candidate = !force && (correctionFor(cfg.workbench,{scope,lane:'bubble',to,source:src,variant:memoryVariant})?.text||pinned||(persist&&getCachedBubble(src, to,contextMessages)));`);
 swap('if(manual||cfg.persistCache===false)', 'if(manual||pinned||!persist)');
 swap('if (!job.lostContext && sig === configRev && scope===webChatKey()', 'if (persist && !cancelled && !job.lostContext && sig === configRev && scope===webChatKey()');
 swap('const pk = JSON.stringify([sig, archiveKey, historyKey]);','const pk = JSON.stringify([sig,epochAtStart,archiveKey]);');
 swap('entry.promise = job.promise.then(out => {',`entry.promise = job.promise.then(out => {
                if(stableKey&&out&&!cancelled&&sig===configRev&&epochAtStart===cacheEpoch)historyCache.set(JSON.stringify([cacheEpoch,stableKey]),out);`);
 swap("...(usesContext(cfg.bubble) ? ['context-v2'] : [])","...(usesContext(cfg.bubble) ? ['context-v3',webChatKey()] : [])");
 return source;
};
