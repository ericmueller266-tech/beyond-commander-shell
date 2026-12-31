 // Attribute only complete messages, including when selecting across bubbles.
 window.addEventListener('copy',e=>{
   if(!e.isTrusted||!e.clipboardData||e.defaultPrevented||closed||!gate.thread())return;
   const sel=getSelection();
   if(!sel||sel.isCollapsed||sel.rangeCount!==1)return;
   const range=sel.getRangeAt(0),lines=[];
   const common=range.commonAncestorContainer;
   const root=common.nodeType===1?common:common.parentElement;
   if(!root||root.closest('[contenteditable=true],input,textarea'))return;
   const single=root.closest('.module-message__text');
   for(const body of single?[single]:root.querySelectorAll('.module-message__text')){
     if(!range.intersectsNode(body)||!body.getClientRects().length||
        body.matches('.module-message__text--error,.module-message__text--delete-for-everyone')||
        body.closest('[aria-hidden=true],[data-tr-owned],.module-quote'))continue;
     const whole=['',''],selected=['',''];
     // A recycled message may temporarily have two translation rows.
     const activeText=[...body.querySelectorAll('.ct-row > span')].find(span=>
       span.getClientRects().length && !span.closest('[hidden],[aria-hidden=true]') &&
       !/^(?:翻译中…|翻译失败：|消息过长，请分段翻译|（译文与原文相同）|$)/.test(span.textContent.trim()));
     const walker=document.createTreeWalker(body,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
     for(let n=walker.nextNode();n;n=walker.nextNode()){
       const el=n.nodeType===3?n.parentElement:n;
       if(n.nodeType!==3&&!el.matches('br,img[alt]'))continue;
       const tr=el.closest('.ct-row > span');
       if(tr&&(tr!==activeText||el.closest('small')))continue;
       if(el.closest('.ct-actions,button,time,[aria-hidden=true],[class*="metadata"],[class*="timestamp"]')||
          (!tr&&el.closest('[data-tr-owned],.ct-row')))continue;
       const i=tr?1:0;
       const value=n.nodeType===3?n.data:el.tagName==='BR'?'\n':el.alt;
       whole[i]+=value;
       if(range.intersectsNode(n))selected[i]+=value.slice(n.nodeType===3&&n===range.startContainer?range.startOffset:0,n.nodeType===3&&n===range.endContainer?range.endOffset:undefined);
     }
     // Compare before trimming. Even a single omitted space makes this a partial selection.
     const complete=selected.every((v,i)=>!v||v===whole[i]);
     const [original,translated]=complete?selected.map(v=>v.trim()):selected;
     if(!original&&!translated)continue;
     const outgoing=body.closest('.module-message__text--outgoing,.module-message--outgoing');
     const sender=body.closest('.module-message')?.querySelector('.module-message__author,.module-message__author-name')?.textContent.trim();
     const who=outgoing?'我':sender||gate.label()||'对方';
     const bubble=body.closest('.module-message')||body;
     const time=[...bubble.querySelectorAll('time,[class*="timestamp" i]')].find(n=>!n.closest('.module-quote,[data-tr-owned]'));
     const stamp=complete&&time?(globalThis.__btCustomerStamp?.(time)||time.textContent.trim()):'';
     lines.push((complete?who+(stamp?' · '+stamp:'')+'：':'')+(original||translated)+(original&&translated?'\n译文：'+translated:''));
   }
   if(!lines.length)return;
   e.clipboardData.setData('text/plain',lines.join('\n\n'));
   e.preventDefault();e.stopImmediatePropagation();
 },true);
