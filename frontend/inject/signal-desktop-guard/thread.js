 // Virtual rows disappear on scroll. Bind a header fallback to its node and label, never the display name alone.
 let headerIds=new WeakMap(), threadRevision=0, lastThread='', lastRow, lastTitle, lastIdentity, lastHeaderIdentity='';
 function titleIdentity(node){
   if(!node)return '';
   // Images contribute no textContent. A reused title node may change only its accessible name.
   const labels=[node,...node.querySelectorAll('img,[aria-label],[title]')];
   return [node.textContent.trim(),...labels.map(n=>[n.getAttribute('aria-label'),n.getAttribute('title'),n.getAttribute('alt'),n.getAttribute('src')])];
 }
 function recordThread(key){
   if(key!==lastThread){threadRevision++;lastThread=key;}
   if(!key)headerIds=new WeakMap();
   return key;
 }
