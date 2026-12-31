  // The host acknowledges placement separately. With the same account,
  // geometry and navbar, only the loading indicator can have changed.
  if (id != null && id === S.activeId && delta.layoutEpoch === S.layoutEpoch && delta.navMode === S.navMode) {
    S = { ...S, shownId: delta.shownId };
    host.classList.toggle('shown', delta.shownId === id);
    return;
  }
  render({ ...S, activeId: id, navMode: delta.navMode, layoutEpoch: delta.layoutEpoch, shownId: delta.shownId }, true);
});
api.on('toast', t => status(t.text, t.kind));
api.on('maximized', m => {
  document.body.classList.toggle('win-max', !!m);   // R51：最大化时不画外圈玻璃边、四角也是直的
  $('wMax').innerHTML = m ? '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y="2.5" width="7" height="7"/><path d="M2.5 2.5V.5h7v7h-2"/></svg>' : '<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9"/></svg>';
  $('wMax').title = m ? '还原指挥舱' : '最大化指挥舱';
  $('wMax').setAttribute('aria-label', $('wMax').title);
});
api.on('askQuit', askQuit);
api.state().then(s => {
  if (!s) return;
  document.body.classList.toggle('no-round', s.roundWindow === false);
  document.body.classList.toggle('g-compat', s.compatDisplayOn === true);
  render(s);
  sendRect();
  window.chrome?.webview?.postMessage?.({c:'__uiReady'});
});
