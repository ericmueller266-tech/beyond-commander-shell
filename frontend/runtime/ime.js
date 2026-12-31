  if(any && TOP && !globalThis.__btImeStateInstalled){
    globalThis.__btImeStateInstalled=true;
    // Only the IME busy flag crosses the bridge. Never send composition text.
    let imeBusy=false,imeLast=0;
    function imeState(active){
      const now=performance.now();
      if(active===imeBusy&&(!active||now-imeLast<1000))return;
      imeBusy=active;imeLast=now;
      post({id:0,op:'imeState',data:{active}});
    }
    for(const name of ['compositionstart','compositionupdate','compositionend']){
      document.addEventListener(name,e=>{
        // Chromium may mark the final compositionend untrusted after a trusted start.
        if(name==='compositionend'){if(imeBusy)imeState(false);}
        else if(e.isTrusted&&document.hasFocus())imeState(true);
      },true);
    }
    window.addEventListener('blur',()=>imeState(false));
    window.addEventListener('pagehide',()=>imeState(false));
  }
// #target web desktop
  registration = any ? { id: 0, op: 'hello', data: { url: location.origin } } : null;
  if (registration) post(registration);
// #endtarget
// #target compat
  if (any) post({ id: 0, op: 'hello', data: { url: location.origin } });
// #endtarget
}
