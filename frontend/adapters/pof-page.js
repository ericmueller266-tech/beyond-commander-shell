/* BT_POF_MODULE (UI 5.13): Plenty of Fish — background auto-refresh + unread->title badge for Wavebox.
   POF has no CRM here, only translation (above) plus these two conveniences. */
(() => {
  'use strict';
  if (location.protocol !== 'https:' || !/^(?:www\.)?pof\.com$/.test(location.hostname)) return;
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
    if (document.title !== want) document.title = want;   // Wavebox 读到 "(N)" 就显示角标
  }
  let rt;
  // 回复框里有还没发出去的字：先不刷新（刷新会把它清掉），过 5 分钟再看。翻译补丁自己的设置框不算。
  function hasDraft() {
    try {
      return [...document.querySelectorAll('textarea,input[type="text"],input:not([type]),[contenteditable]:not([contenteditable="false"])')]
        .some(el => !el.closest('[data-tr-owned]') && String('value' in el ? el.value : el.textContent || '').trim());
    } catch { return false; }
  }
  function scheduleRefresh() {
    clearTimeout(rt);
    if (document.visibilityState === 'hidden') rt = setTimeout(() => {
      if (document.visibilityState !== 'hidden') return;
      if (hasDraft()) { scheduleRefresh(); return; }
      location.reload();
    }, REFRESH_MS);
  }
  function boot() {
    baseTitle = stripCount(document.title) || 'Plenty of Fish';
    apply();
    let queued = 0;
    const later = () => { if (!queued) queued = setTimeout(() => { queued = 0; apply(); }, 500); };
    try { new MutationObserver(later).observe(document.body, { subtree: true, childList: true, characterData: true }); } catch {}
    setInterval(() => { if (!document.hidden) apply(); }, 15000);
    document.addEventListener('visibilitychange', scheduleRefresh);
    scheduleRefresh();
  }
// R48：登录 / 注册页上什么都不装（不加按钮、样式、面板），登录进去以后再装。网站在登录页看不到任何翻译插件的痕迹
  function btSignInPage() { return document.readyState === 'loading' || /^\/(?:accounts\/(?:login|emailsignup|signup|password)|login|signup|register|checkpoint|recover|reg\/)/i.test(location.pathname) ||
      !!document.querySelector('input[type="password"]'); }
  function btWhenSignedIn(fn) { const go = () => (!document.body || btSignInPage()) ? setTimeout(go, 1500) : fn(); go(); }
  btWhenSignedIn(boot);
})();
