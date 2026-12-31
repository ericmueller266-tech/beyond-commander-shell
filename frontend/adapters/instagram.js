function instagram() {
  return {
    enterOnly: false,
    trustedWrite: true,
    popup: true,
    secondary: chatDialogs('[data-pagelet*=IGD],main[data-conversation-id],[role=main] [role=textbox]',
      '[data-slate-editor=true],.ProseMirror,[contenteditable=true][role=textbox],textarea'),
    active: () => location.pathname.startsWith('/direct/'),
// #messages
    safeArea(el) {
      const footer=location.pathname.startsWith('/direct/') &&
        el.matches('[contenteditable=true],textarea') &&
        (el.closest('footer,main,[role=main],[data-pagelet*=IGD]') || el.matches('[aria-label*=message i],[aria-label*=消息]')) &&
        (el.closest('footer,form,[data-testid*=compose i]') || el.parentElement);
      return footer && {footer};
    },
    messages() {
      // Instagram（2026）：去掉了 role="grid" / role="row"；消息列表在 [data-pagelet="IGDMessagesList"] 里，
      // 每条消息是列表里的普通 div，内容在 role="none" / role="presentation" 里（参考仍在维护的 instagram-dm-unsender，2026-05）。
      const IG_LIST = '[data-pagelet="IGDMessagesList"]';
      // R31：Instagram 的气泡。认得出气泡的页面，只翻气泡里的字：顶部的头像卡片（名字、“用户名 · Instagram”、查看主页）、
      // “You're now friends. Say hi!”这类提示、群聊里消息上方的名字都不在气泡里。一个气泡都认不出时（改版了）退回原来的认法。
      let igBubbleSeen = false;
      function igBubble(el) {
        const list = el.closest(IG_LIST) || document.body;
        for (let n = el, depth = 0; n && n !== list && depth < 6; n = n.parentElement, depth++)
          if (paintedBubble(n)) return n;
        return null;
      }
      // 认不出气泡时的退路：消息列表正中间、不在气泡里的字（头像卡片、系统提示）不翻 —— 消息都是靠左或靠右的
      function igCenteredNote(el) {
        const list = el.closest(IG_LIST);
        if (!list) return false;
        const r = el.getBoundingClientRect(),
          l = list.getBoundingClientRect();
        if (!r.width || !l.width || r.width > l.width * 0.8) return false;
        return Math.abs((r.left + r.right) / 2 - (l.left + l.right) / 2) < Math.max(24, l.width * 0.04);
      }
      // 自己发的气泡是彩色（蓝 / 紫）或渐变，对方的是灰色
      function igSide(el) {
        const b = igBubble(el);
        if (!b) return '';
        const cs = getComputedStyle(b);
        if (/gradient/.test(cs.backgroundImage || '')) return '我';
        const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(cs.backgroundColor || '');
        if (!m) return '';
        const [r, g, bl] = m.slice(1, 4).map(Number),
          max = Math.max(r, g, bl),
          min = Math.min(r, g, bl),
          sat = max ? (max - min) / max : 0;
        return sat > 0.35 ? '我' : sat < 0.12 ? '对方' : '';
      }
      return {
        draftRoute: /^\/direct\/t\/[^/]+\/?$/,
        pane: () => document.querySelector(IG_LIST),
        list: IG_LIST,
        fallback: true,
        selectorAttributes: ['data-message-id','data-pagelet'],
        extraSelector:
          ',[role="row"] span[dir="auto"],[data-message-id] span[dir="auto"],' +
          IG_LIST +
          ' span[dir="auto"],' +
          IG_LIST +
          ' [role="presentation"] span,' +
          IG_LIST +
          ' [role="none"] span',
        sender: igSide,
        senderHint: true,
        allowBlocker: (node) => node.matches('[role="button"]:not([aria-haspopup])') && node.closest(IG_LIST),
        accepts(el, keep, inGeneric) {
          if (!el.closest('[role="row"], [data-message-id], ' + IG_LIST) && !inGeneric) return false;
          return igBubbleSeen ? !!igBubble(el) : keep || !igCenteredNote(el);
        },
        finish(result) {
          if (!igBubbleSeen && [...result].some((el) => igBubble(el))) {
            igBubbleSeen = true;
            for (const el of [...result]) if (!igBubble(el)) result.delete(el);
          }
        },
      };
    },
// #endmessages
  };
}
