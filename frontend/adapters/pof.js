function pof() {
  const pofReplyBox = (el) => {
    const list = document.querySelector('#conversation-message-list, ul[title="message list"]');
    if (!list || !(list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    const a = list.getBoundingClientRect(),
      b = el.getBoundingClientRect();
    return b.right > a.left && b.left < a.right;
  };
  return {
    enterOnly: false,
    extra: true,
    secondary: chatDialogs('#conversation-message-list,ul[title="message list"]','textarea,input[type=text]'),
    acceptsComposer: pofReplyBox,
    chatPage: () =>
      /message|inbox|conversation/i.test(location.pathname) ||
      !!document.querySelector('#conversation-message-list,ul[title="message list"]'),
    ignoreField() {
      return !this.chatPage();
    },
// #messages
    safeArea(el) {
      const footer=pofReplyBox(el) &&
        (el.closest('form,footer,[data-testid*=compose i]') || el.parentElement);
      return footer && {footer};
    },
    messages() {
      // POF（2026-11 用户导出的真实页面结构）：整页滚动；消息列表 ul#conversation-message-list（title="message list"），
      // 每条 li[data-testid="conversation-message-list-item"]：头像链接、带图标的“first contact”提示（#sent-a-first-contact）、
      // 正文（只有随机类名的 div）、时间。正文没有任何可认的类名 / 属性，只能在条目里按“带文字的元素”取，并排除提示和时间。
      const POF_LIST = '#conversation-message-list, ul[title="message list"]';
      // R29：POF 的气泡（发出的粉色底、收到的白底描边，带圆角）就是一条消息。
      // 气泡里分了几段（<p>）、夹着表情 / 链接时，以前每段各算一条、一个气泡出两三份译文；现在整个气泡算一条。
      const pofWhole = new WeakSet();
      function pofBubble(el, li) {
        for (let n = el, depth = 0; n && n !== li && depth < 5; n = n.parentElement, depth++) {
          if (!paintedBubble(n)) continue;
          // 气泡里不会有头像那样的大图：带着大图的是整行，不是气泡
          if ([...n.querySelectorAll('img')].some((i) => i.getBoundingClientRect().width >= 32)) return null;
          return n;
        }
        return null;
      }
      // 只看屏幕上（上下各多看 200 像素）的条目：POF 整页滚动，长对话的几百条消息都在页面里，每次全扫太浪费。
      // The live HTMLCollection crosses the DOM boundary for every item on
      // every scan. Cache membership only, never visibility, style or text.
      const listsByElement = new WeakMap();
      function childrenOf(list) {
        if (typeof MutationObserver !== 'function') return list.children;
        const previous = listsByElement.get(list);
        if (previous) {
          if (!previous.observer.takeRecords().length) return previous.rows;
          previous.observer.disconnect();
        }
        const rows = Array.from(list.children);
        const observer = new MutationObserver(() => {
          observer.disconnect();
          listsByElement.delete(list);
        });
        observer.observe(list, {childList:true});
        listsByElement.set(list, {rows,observer});
        return rows;
      }
      function pofTexts(list) {
        const out = new Set();
        const large = list.childElementCount >= 100;
        for (const li of large ? childrenOf(list) : list.children) {
          // The shared observer schedules another scan when a row comes into view.
          if (large && !nearScreen(li)) continue;
          const r = li.getBoundingClientRect();
          if (!r.height || r.bottom < -200 || r.top > innerHeight + 200) continue;
          // 有的账号把自己发的整条消息包在一个按钮里（MUI Button，点开有菜单）：按钮里的文字只认气泡，别的（按钮上的字）不翻
          for (let el of genericTexts(li, true)) {
            const b = pofBubble(el, li);
            if (b) {
              pofWhole.add(b);
              el = b;
            } else if (el.closest('button,[role="button"]')) continue;
            out.add(el);
          }
        }
        return outermostMessages(out);
      }
      // 整条气泡的原文：分段（<p>、<br>、换行）留成换行，跳过放进气泡里的译文。
      // 不能用 innerText：译文放进气泡以后会把译文也算进去；克隆出来再取又丢了分段（“vulnerableHave you…”连在一起），
      // 前后两次取到的原文不一样，每条都要白白再翻一遍。
      function pofText(el) {
        let s = '';
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 3) {
              s += c.nodeValue;
              continue;
            }
            if (
              c.nodeType !== 1 ||
              c.hasAttribute('data-tr-owned') ||
              /^(?:script|style|svg)$/i.test(c.tagName)
            )
              continue;
            if (c.tagName === 'BR') {
              s += '\n';
              continue;
            }
            if (c.tagName === 'IMG') {
              s += c.getAttribute('alt') || '';
              continue;
            } // 图片表情
            const block = !getComputedStyle(c).display.startsWith('inline');
            if (block) s += '\n';
            walk(c);
            if (block) s += '\n';
          }
        };
        walk(el);
        return clean(
          s
            .replace(/[ \t\f\r ]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{3,}/g, '\n\n'),
        );
      }
      // 谁发的：POF 没有标记。看同一条里头像在气泡哪一边（对方的在左，自己的在右）；没有头像时看这一行是不是靠右排。
      // 以前按气泡离两边的距离猜，长消息两边都贴边，猜不出来就当成对方的 —— 自己发的长消息下面多出“智能回复”。
      function pofSide(el) {
        const li = el.closest('li');
        if (!li) return '';
        const b = el.getBoundingClientRect();
        if (!b.width) return '';
        const mid = (b.left + b.right) / 2;
        for (const n of li.querySelectorAll('img, a[href]')) {
          if (el.contains(n) || n.contains(el) || own(n) || clean(n.textContent)) continue;
          const a = n.getBoundingClientRect();
          if (a.width < 24 || a.height < 24) continue;
          const c = (a.left + a.right) / 2;
          if (Math.abs(c - mid) > 12) return c > mid ? '我' : '对方';
        }
        for (let n = el.parentElement; n && n !== li.parentElement; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (!/flex/.test(cs.display)) continue;
          const row = !/column/.test(cs.flexDirection),
            align = row ? cs.justifyContent : cs.alignItems;
          if ((row && /reverse/.test(cs.flexDirection)) || align === 'flex-end' || align === 'end')
            return '我';
        }
        return '';
      }
      return {
        observe: () => observePofPage(),
        draftRoute: /^\/(?:inbox|messages)\/\d+\/?$/i,
        pane: () => document.querySelector(POF_LIST),
        rows: '[data-testid="conversation-message-list-item"]',
        sender: pofSide,
        readText: (el) => (pofWhole.has(el) ? pofText(el) : undefined),
        whole: (el) => pofWhole.has(el),
        skipBounds: (el) => el.closest(POF_LIST),
        allowButton: (el) => pofWhole.has(el) && !!el.closest(POF_LIST),
        accepts: (el) => !el.closest('[id*="first-contact" i]'),
        collect(result) {
          const lists = $$(POF_LIST);
          // 有消息列表时只认列表里的（不再靠位置挡掉左边的会话列表）
          if (lists.length)
            for (const el of [...result]) if (!lists.some((l) => l.contains(el))) result.delete(el);
          for (const list of lists)
            for (const el of pofTexts(list)) if (nearScreen(el) && isMessageText(el)) result.add(el);
        },
      };
    },
// #endmessages
  };
}
