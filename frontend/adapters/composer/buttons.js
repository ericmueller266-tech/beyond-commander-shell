  function sendButton(target) {
    return active() ? resolveButton(target,specialButton(target)) : null;
  }
  function resolveButton(target,special) {
    if (special) return visible(special.button) ? special.button : null;
    const b = node(target)?.closest(buttonSelector) || btSite.captionControl?.(node(target));
    if (
      !b ||
      owned(b) ||
      nonChat(b) ||
      !visible(b) ||
      b.disabled ||
      b.getAttribute('aria-disabled') === 'true'
    )
      return null;
    if (btSite.isSend) return btSite.isSend(b) ? b : null;
    if (b.closest('.message-in,.message-out,[data-message-id]')) return null;
    if (btSite.isCaptionSend?.(b)) return b;
    // Only read rendered text if the button's own attributes don't identify it.
    const labels = [b.getAttribute('aria-label'),controlDescription(b),b.getAttribute('title')];
    if (labels.some(s=>sendLabel.test((s || '').trim())) ||
        sendIcon.test(b.getAttribute('data-icon') || '') ||
        sendIcon.test(b.getAttribute('data-testid') || '')) return b;
    // 按钮上显示的文字。不能用 text()：<button> 也有 value 属性（默认空字符串），text() 会读到空，
    // 认不出只写着“Send”、没有 aria-label 的发送按钮 —— 点它时中文保护就拦不住。
    const rendered = String(b.innerText || b.textContent || '').trim();
    if (sendLabel.test(rendered)) return b;
    labels.push(rendered);
    // IG commonly labels the nested SVG instead of its role=button parent.
    for (const child of b.querySelectorAll('svg[aria-label],svg title,[data-icon],[data-testid]')) {
      const label=child.getAttribute('aria-label'),title=child.tagName.toLowerCase()==='title' ? text(child) : '';
      labels.push(label,title);
      if (
        sendLabel.test((label || '').trim()) || sendLabel.test(title.trim()) ||
        sendIcon.test(child.getAttribute('data-icon') || '') ||
        sendIcon.test(child.getAttribute('data-testid') || '')
      )
        return b;
    }
    if (
      extraSite &&
      (/(?:^|[-_])send(?:[-_]|$)|^send/i.test(b.id || '') ||
        /(?:^|[-_ ])send(?:[-_ ]?(?:button|btn|message))?(?:$|[-_ ])/i.test(
          String(b.getAttribute('class') || ''),
        ))
    )
      return b;
    // Any integrated platform may label the send control "按 Enter 键发送" / "Press Enter to send"
    // (Messenger, and others after a redesign) instead of a bare "发送"; accept that phrasing everywhere.
    if (
      labels.some((s) =>
        /(?:press\s+)?enter(?:\s+key)?\s+to\s+send|按[\s\u00a0]*enter[\s\u00a0]*键?[\s\u00a0]*(?:发送|傳送)|回车发送|送信する?|傳送訊息/i.test(
          (s || '').trim(),
        ),
      )
    )
      return b;
    return null;
  }
  function voiceButton(b) {
    // Explicit voice-send controls never use the text-draft workflow.
    return (
      /^(?:send voice message|send audio|发送语音|发送语音消息|傳送語音)$/i.test(
        (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim(),
      ) ||
      b.matches('[data-testid="ptt-send"],[data-icon="ptt-send"]') ||
      !!b.querySelector('[data-testid="ptt-send"],[data-icon="ptt-send"]')
    );
  }
