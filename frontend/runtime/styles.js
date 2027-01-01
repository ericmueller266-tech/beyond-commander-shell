// ---------- 补丁插入的 <style>：网站的内容安全策略（CSP）不允许内联样式时会被拦，还会把违规报告发给网站 ----------
// 扩展的隔离环境不受网页 CSP 管，注入的隔离环境受管。办法：补丁建的 <style> 改成浏览器不当样式处理的类型（不触发 CSP），
// 内容放进“可构造样式表”（document.adoptedStyleSheets，不受 CSP 管）；元素还在原处，补丁原来按 id 找它、改它的写法都照旧。
const bridged = new Set();
function rootFor(el) { const r = el.isConnected ? el.getRootNode() : null; return r && 'adoptedStyleSheets' in r ? r : null; }
// Keep real mount/unmount events synchronous even on hidden pages. Only the
// periodic sweep for collected nodes can wait for a visible tab.
function syncStyles() {
  if (!document.hidden) reconcileStyles();
}
function reconcileStyles() {
  for (const b of bridged) {
    const el = b.element.deref();
    const root = el ? rootFor(el) : null;
    if (!el) bridged.delete(b);
    if (root !== b.root) {
      if (b.root) try { b.root.adoptedStyleSheets = b.root.adoptedStyleSheets.filter(x => x !== b.sheet); } catch {}
      if (root) try { root.adoptedStyleSheets = [...root.adoptedStyleSheets, b.sheet]; } catch {}
      b.root = root;
    }
  }
}
function bridgeStyle(el) {
  if (el.ownerDocument !== document) return el;   // 别的文档（框架里）照旧
  try { el.type = 'text/bt-css'; } catch { return el; }
  // 弹窗关闭后允许回收临时样式。仍由组件持有的样式重新挂载时需要继续同步。
  const element = typeof WeakRef === 'function' ? new WeakRef(el) : { deref: () => el };
  const b = { element, sheet: new CSSStyleSheet(), root: null, text: null };
  const sync = () => { const t = el.textContent || ''; if (t !== b.text) { b.text = t; try { b.sheet.replaceSync(t); } catch {} } };
  sync();
  new MutationObserver(() => { sync(); reconcileStyles(); }).observe(el, { childList: true, characterData: true, subtree: true });
  bridged.add(b);
  return el;
}
{
  const create = Document.prototype.createElement;
  Document.prototype.createElement = function (tag, options) {
    const el = create.call(this, tag, options);
    return String(tag).toLowerCase() === 'style' ? bridgeStyle(el) : el;
  };
  // 插进 / 移出页面时跟着挂上 / 摘下样式表（插入时不触发元素自身的变化，这里定时对一下，元素很少）
  const watch = new MutationObserver(reconcileStyles);
  const start = () => { if (document.documentElement) watch.observe(document.documentElement, { childList: true, subtree: true }); };
  document.documentElement ? start() : document.addEventListener('readystatechange', start, { once: true });
  document.addEventListener('visibilitychange', syncStyles);
  setInterval(syncStyles, 1000);
}
