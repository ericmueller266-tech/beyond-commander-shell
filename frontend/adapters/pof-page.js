// 与翻译器共用单实例生命周期，避免另一个隔离环境的定时器看不到安全草稿。
function observePofPage() {
  const REFRESH_MS = 5 * 60 * 1000;
  // 角标：实测 POF 自己不会在标题里加数字（title 一直是 "POF - Conversations"），所以得我们主动写。
  // 只数“收件箱真正的未读会话”：每条未读会话行里有一个 .new-pill 标记（console 实测结构）。
  // 这样天然避开顶部铃铛(9+ 通知)和 Interested(55 点赞)那些非收件箱数字。
  const stripCount = s => String(s || '').replace(/^\((?:\d+|●)\)\s*/, '');
  let baseTitle = 'Plenty of Fish';
  function unreadCount() {
    try {
      let n = 0;
      for (const p of document.querySelectorAll('.new-pill')) {
        // 只算真正显示出来的（排除隐藏/未渲染的占位）
        if (p.isConnected && p.getClientRects().length) n++;
      }
      return n;
    } catch { return 0; }
  }
  function apply() {
    const cur = stripCount(document.title);
    if (cur) baseTitle = cur;                 // 记住 POF 当前的原始标题，便于前面挂 (N)
    const n = unreadCount();
    const want = n > 0 ? '(' + n + ') ' + baseTitle : baseTitle;
    if (document.title !== want) document.title = want;
  }
  let rt;
  // 闭合的安全输入区和其他会话的草稿都无法通过 DOM 查询。
  function hasDraft() {
    try {
      if (safeComposer?.hasUnsavedDraft()) return true;
      // File inputs can be cleared after a preview takes ownership. A preview
      // in message history, unlike one in the composer, is already persisted.
      if ([...document.querySelectorAll('input[type=file]')].some(n=>n.files?.length && !n.closest('[data-tr-owned]'))) return true;
      const staged='[data-testid*="attachment-preview" i],[data-testid*="media-preview" i],[data-attachment-id],[data-media-id]';
      if ([...document.querySelectorAll(staged)].some(n=>
          !n.closest('[data-tr-owned],#conversation-message-list,ul[title="message list"]') &&
          n.closest('footer,form,[data-testid*="compose" i],dialog,[role=dialog]'))) return true;
      // A native emoji may be a single image with no textContent. An empty
      // editable with only a caret BR still permits the ordinary refresh.
      return [...document.querySelectorAll('textarea,input[type="text"],input:not([type]),[contenteditable]:not([contenteditable="false"])')]
        .some(el => !el.closest('[data-tr-owned]') && (String('value' in el ? el.value : el.textContent || '').trim() ||
          el.querySelector('img,[data-emoji],video,audio,canvas')));
    } catch { return true; }
  }
  function scheduleRefresh() {
    clearTimeout(rt);
    if (document.visibilityState === 'hidden') rt = setTimeout(() => {
      if (document.visibilityState !== 'hidden') return;
      if (hasDraft()) { scheduleRefresh(); return; }
      location.reload();
    }, REFRESH_MS);
  }
  apply();
  let queued = 0;
  const later = () => { if (!queued) queued = setTimeout(() => { queued = 0; apply(); }, 500); };
  try { new MutationObserver(later).observe(document.body, { subtree: true, childList: true, characterData: true }); } catch {}
  setInterval(() => { if (!document.hidden) apply(); }, 15000);
  document.addEventListener('visibilitychange', scheduleRefresh);
  scheduleRefresh();
}
