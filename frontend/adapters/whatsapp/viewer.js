  // The received-media viewer can share both Reply and reaction icons
  // with an ordinary action menu. Some versions mount it without a dialog role.
  const viewer='[data-testid="media-viewer"],[data-testid="media-viewer-modal"]';
  const zoom='[data-icon*="zoom-in"],[data-icon*="zoom-out"],[aria-label="Zoom in" i],[aria-label="Zoom out" i],[aria-label="放大"],[aria-label="缩小"]';
  const coverSelector=viewer+','+zoom+',[aria-label="Next" i],[aria-label="下一项"],[data-icon*="chevron-right"]';
  function coversComposer(n,input){
    // A decorative glyph is often aria-hidden even while its button is visible.
    const control=n.closest('button,[role=button]') || n;
    if(!input?.closest('#main footer') || control.closest('[hidden],[inert],[aria-hidden=true],[data-tr-owned],.message-in,.message-out,[data-message-id]') ||
        !control.getClientRects().length || getComputedStyle(control).visibility==='hidden')return false;
    if(n.matches(viewer))return !n.contains(input);
    for(let box=n.parentElement;box && !box.contains(input) && !box.matches('body,#app');box=box.parentElement){
      if(!box.querySelector('[data-icon*="download"],[aria-label="Download" i],[aria-label="下载"]') ||
          !box.querySelector('canvas,video,img:not([data-emoji])'))continue;
      const r=box.getBoundingClientRect(),field=input.getBoundingClientRect();
      if(r.height>=innerHeight/2 && r.bottom>field.top && r.top<field.bottom &&
         r.left<field.right && r.right>field.left)return true;
    }
    return false;
  }
