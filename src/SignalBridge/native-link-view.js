function nativeLinkView(action = null) {
  const visible = e => !!e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const root = [...document.querySelectorAll('[class*="InstallScreen"], [class*="install-screen"]')].find(visible);
  if (!root) {
    const s = window.reduxStore?.getState?.();
    const me = Object.values(s?.conversations?.conversationLookup || {}).some(c => c.isMe);
    return { stage: me ? 'ready' : 'waiting' };
  }
  // Use the outermost installer so name/confirmation controls are included.
  let scope = root;
  while (scope.parentElement?.closest('[class*="InstallScreen"], [class*="install-screen"]')) scope = scope.parentElement.closest('[class*="InstallScreen"], [class*="install-screen"]');
  const buttons = [...scope.querySelectorAll('button')].filter(visible);
  const inputs = [...scope.querySelectorAll('input')].filter(e => visible(e) && ['text', ''].includes(e.type));
  if (action) {
    const button = buttons[action.index];
    if (!button || button.disabled || button.textContent.trim() !== action.label) throw Error('登录页面已变化，请重新选择');
    if (action.values.length !== inputs.length) throw Error('登录表单已变化，请重试');
    inputs.forEach((input, i) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, action.values[i]);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    button.click();
    return { stage: 'waiting' };
  }
  let image = null;
  const qr = [...scope.querySelectorAll('svg[class*="qr-code__code"], [class*="qr-code--loaded"] svg, [class*="qr-code"] canvas, [class*="qr-code"] img, canvas[class*="qr" i], img[class*="qr" i]')].find(visible);
  if (qr?.tagName.toLowerCase() === 'svg') image = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(qr));
  if (qr?.tagName.toLowerCase() === 'canvas') image = qr.toDataURL('image/png');
  if (qr?.tagName.toLowerCase() === 'img' && /^data:image\/(png|svg\+xml)[;,]/.test(qr.src)) image = qr.src;
  return {
    stage: image ? 'qr' : 'linking', image,
    text: (scope.innerText || '').slice(0, 2500),
    inputs: inputs.slice(0, 4).map(e => ({ value: e.value.slice(0, 128), label: e.getAttribute('aria-label') || e.placeholder || '设备名称' })),
    buttons: buttons.slice(0, 12).map((e, index) => ({ index, label: e.textContent.trim().slice(0, 160), disabled: e.disabled })),
  };
}
