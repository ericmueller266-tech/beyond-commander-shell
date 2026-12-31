// R59b：浏览器换成独立窗口 / 拖动、缩放指挥舱的那一下，显示区盖上加载动画；画出来以后告诉主进程可以换了
api.on('imeCover', c => {
  const n = $('imeCover');
  if (!c) { n.hidden = true; return; }
  if (!n.firstChild) n.append(el('div', { class: 'g-load', 'aria-hidden': 'true' },
    el('div', { class: 'g-bar' }, el('i'), el('i'), el('i'), el('b')),
    el('div', { class: 'g-lines' }, el('span'), el('span'), el('span'), el('span'), el('span'))));
  n.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => api.coverShown(c.id)));
});
api.on('themeCommit', payload => {
  if(!payload||!Number.isSafeInteger(payload.token))return;
  if(payload.state)render(payload.state);else applyTheme(payload.theme);
  requestAnimationFrame(()=>{
    // Finish only CSS transitions under the loading page, so the sidebar and
    // shared caption do not keep fading independently after it is removed.
    if(typeof CSSTransition==='function')for(const animation of document.getAnimations?.()||[]){
      if(animation instanceof CSSTransition)try{animation.finish();}catch{}
    }
    requestAnimationFrame(()=>api.themePainted(payload.token));
  });
});
$('btnRail2').onclick = () => $('btnRail').click();
api.on('unreadTotal', n => { api.setBadge(drawBadge(n), n); });
