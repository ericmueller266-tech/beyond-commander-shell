$('btnAdsUi').onclick = () => {
  // 用 ADS 的打开 AdsPower；只用比特的打开比特浏览器（只用谷歌的看不到这个按钮）
  if (!relevance(currentWorkspace()).ads && relevance(currentWorkspace()).bit) { status('正在打开比特浏览器…'); return api.bitEditor(); }
  status(currentWorkspace()?.external.some(x => x.type === 'adsui' && x.id === currentWorkspace().activeId) ? '正在重新收进 AdsPower 窗口…' : '正在找 AdsPower 客户端窗口…'); api.adsEditor();
};
// 左下角按钮跟着用户群体变：ADS 设置 / 比特设置 / 不显示
function paintClientButton(s) {
  const b = $('btnAdsUi'), rel = relevance(s), label = rel.ads ? 'ADS 设置' : rel.bit ? '比特设置' : '';
  b.hidden = true;   // R51：按你的要求去掉侧栏左下角这个按钮（AdsPower / 比特浏览器直接在它们自己的程序里打开）
  if (!label || b.dataset.label === label) return;
  b.dataset.label = label;
  const text = [...b.childNodes].reverse().find(n => n.nodeType === 3 && n.textContent.trim());
  if (text) text.textContent = label;
  b.title = rel.ads ? '打开 AdsPower 客户端，在里面改代理和指纹' : '打开比特浏览器，在里面改代理和指纹';
}
$('btnCapture').onclick = capture;
$('signalRow').onclick = signalSettings;
$('btnSettings').onclick = settings;
$('btnTheme').onclick = () => requestTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
