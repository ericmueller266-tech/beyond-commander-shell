function createPinnedGestures({state, api, $, redraw}) {
  let pinDrag = null;
  function movePinned(tabId, pinId, anchor, after) {
    if (state()?.activeId === tabId && anchor && anchor !== pinId)
      return api.nav('movePin', {tabId, pinId, anchor, after});
  }
  function endPinDrag(commit) {
    const d = pinDrag;
    if (!d) return;
    pinDrag = null;
    d.button.classList.remove('pin-moving');
    d.marker?.classList.remove('pin-before','pin-after');
    if (d.button.hasPointerCapture(d.pointer)) d.button.releasePointerCapture(d.pointer);
    if (commit && d.moved && d.marker) movePinned(d.owner,d.id,d.marker.dataset.pin,d.after);
    redraw();
  }
  function bindPinnedButton(button, owner, id) {
    button.dataset.pin = id;
    let blockClick = false;
    button.addEventListener('dragstart', e => e.preventDefault());
    button.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || pinDrag) return;
      blockClick = false;
      pinDrag = {button, owner, id, pointer:e.pointerId, start:e.clientX, startY:e.clientY};
      button.setPointerCapture(e.pointerId);
    });
    const track = e => {
      const d = pinDrag;
      if (!d || d.button !== button || e.pointerId !== d.pointer) return;
      if (!d.moved && Math.max(Math.abs(e.clientX-d.start),Math.abs(e.clientY-d.startY)) < 5) return;
      d.moved = blockClick = true;
      button.classList.add('pin-moving');
      const strip = $('navTabs'), bounds = strip.getBoundingClientRect();
      if (e.clientY >= bounds.top && e.clientY <= bounds.bottom) {
        if (e.clientX < bounds.left+14) strip.scrollLeft -= 18;
        else if (e.clientX > bounds.right-14) strip.scrollLeft += 18;
      }
      const hit = document.elementFromPoint(e.clientX,e.clientY)?.closest('.nav-tab.pinned');
      const anchor = hit && hit !== button && strip.contains(hit) ? hit : null;
      const r = anchor?.getBoundingClientRect();
      const after = !!r && e.clientX >= r.left + r.width/2;
      d.marker?.classList.remove('pin-before','pin-after');
      d.marker = anchor; d.after = after;
      if (anchor) anchor.classList.add(after ? 'pin-after' : 'pin-before');
    };
    button.addEventListener('pointermove', track);
    button.addEventListener('pointerup', e => {
      if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) { track(e); endPinDrag(true); }
    });
    for (const name of ['lostpointercapture','pointercancel']) button.addEventListener(name, e => {
      if (pinDrag?.button === button && pinDrag.pointer === e.pointerId) endPinDrag(false);
    });
    button.addEventListener('click', e => {
      if (blockClick && e.detail !== 0) { blockClick = false; return; }
      if (state()?.activeId === owner) api.nav('openPin',{tabId:owner,pinId:id});
    });
  }
  return {bindPinnedButton, movePinned, cancel: () => endPinDrag(false), dragging: () => !!pinDrag};
}
