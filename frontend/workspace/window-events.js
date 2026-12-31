$('wMin').onclick = () => api.win('min');
$('wMax').onclick = () => api.win('max');
$('wClose').onclick = askQuit;
document.querySelector('.titlebar').addEventListener('dblclick', ev => { if (ev.target.closest('input, button, form, .winctl')) return; api.win('max'); });
api.on('state', s => render(s));
api.on('selection', delta => workspaceState.selection(delta, () => api.requestState(), render,
  shown => host.classList.toggle('shown', shown)));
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
  render(s);
  sendRect();
  window.chrome?.webview?.postMessage?.({c:'__uiReady'});
});
