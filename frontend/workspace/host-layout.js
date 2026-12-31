// A change of page ownership needs an immediate rectangle. Repeated
// measurements of the same page can share a frame.
function bindHostLayout(host, api, state) {
  let rectTimer = 0;
  let reportedEpoch, reportedActive;
  function reportHostRect() {
    rectTimer = 0;
    const S = state();
    reportedEpoch = S?.layoutEpoch; reportedActive = S?.activeId ?? null;
    const r = host.getBoundingClientRect();
    api.hostRect({ x:r.left, y:r.top, w:r.width, h:r.height, radius:parseFloat(getComputedStyle(host).borderTopLeftRadius)||0, epoch:S?.layoutEpoch, activeId:S?.activeId ?? null });
  }
  function sendRect() {
    if(!rectTimer)rectTimer = requestAnimationFrame(reportHostRect);
  }
  new ResizeObserver(sendRect).observe(host);
  window.addEventListener('resize', sendRect);
  function update(s) {
    if (s.layoutEpoch !== reportedEpoch || (s.activeId ?? null) !== reportedActive) {
      // An immediate owner handoff supersedes the previous frame's request.
      if(rectTimer)cancelAnimationFrame(rectTimer);
      reportHostRect();
    } else sendRect();
  }
  return { update, sendRect };
}
