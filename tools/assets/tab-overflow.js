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
  let frame, resize=false;
  function update(reveal){
    resize ||= reveal;
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      const left=box.scrollLeft;
      prev.style.display=next.style.display='none';
      if(box.clientWidth && box.scrollWidth>box.clientWidth){
        prev.style.display=next.style.display='grid';
        box.scrollLeft=left;
        if(resize)box.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
      }
      resize=false;
      state();
    });
  }
  box.addEventListener('scroll',state,{passive:true});
  new ResizeObserver(()=>update(true)).observe(box.parentElement);
  new MutationObserver(()=>update(false)).observe(box,{childList:true});
})();
