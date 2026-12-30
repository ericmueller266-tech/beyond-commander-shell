function textnow() {
  return {
    enterOnly: false,
    extra: true,
    secondary: chatDialogs('[class*=message-input i],[class*=chat-input i],main[data-conversation-id]',
      'textarea,[contenteditable=true][role=textbox]'),
    active: () => location.pathname.startsWith('/messaging'),
// #messages
    safeArea(el) {
      const footer=el.closest('footer,[class*=composer i],[class*=message-input i],[class*=chat-input i],[data-testid*=compose i]') || (el.matches('textarea[placeholder*=message i],[contenteditable=true][role=textbox]') &&
        el.parentElement);
      return footer && {footer};
    },
    messages() {
      const AD_KEY = 'bt:adblock:v1';
      const AD_CSS =
        '[id^="div-gpt-ad"],[id^="google_ads_iframe"],[id*="google_ads_frame"],ins.adsbygoogle,iframe[src*="doubleclick.net"],iframe[src*="googlesyndication"],iframe[src*="amazon-adsystem"],iframe[id^="google_ads"],[data-google-query-id],[class^="ad-"],[class*=" ad-"],[id^="ad-"],[id^="ad_"],[class*="AdSlot"],[class*="adSlot"],[class*="AdBanner"],[class*="AdContainer"],[aria-label="Advertisement" i],[data-ad-slot],[data-ad-unit]{display:none!important}';
      let adblockOn = true,
        paintAdChip = null;
      function applyAdblock() {
        if (btSignInPage()) return; // R48：登录页上不加样式
        let st = document.getElementById('bt-adblock-style');
        if (adblockOn && !st) {
          st = document.createElement('style');
          st.id = 'bt-adblock-style';
          st.setAttribute('data-tr-owned', '');
          st.textContent = AD_CSS + AD_FIT_CSS;
          (document.head || document.documentElement).append(st);
        }
        if (!adblockOn && st) st.remove();
        paintAdChip?.();
        fitTextNowChat();
      }
      // With the ads gone TextNow leaves an empty column on the right. Look at what sits to the right of the chat:
      // if it is empty (no text, inputs or visible media) hide it and stretch the chat into the space.
      // Anything with real content stops the process; switching ad blocking off undoes it.
      const AD_FIT_CSS =
        '[data-bt-adcol]{display:none!important}[data-bt-adfill]{flex:1 1 auto!important;max-width:none!important;width:auto!important;grid-column-end:-1!important;margin-right:0!important}[data-bt-adfillv]{height:var(--bt-fillh)!important;max-height:none!important}';
      let adFillH = 0,
        adFitSig = '';
      function adEmptyish(el) {
        if (el.closest('[data-tr-owned],#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]')) return false;
        if (
          el.querySelector(
            '[contenteditable]:not([contenteditable="false"]),textarea,input:not([type=hidden]),select',
          )
        )
          return false;
        const text = String(el.innerText || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (
          text &&
          (text.length > 60 ||
            !/\b(?:ad|ads|advert|advertisement|advertising|sponsored|remove ads|go ad[- ]free)\b|广告/i.test(
              text,
            ))
        )
          return false;
        for (const m of el.querySelectorAll('img,video,canvas,svg,picture,iframe,object,embed')) {
          const rr = m.getBoundingClientRect();
          if (
            rr.width * rr.height > 2500 &&
            !/doubleclick|googlesyndication|amazon-adsystem|adnxs|google_ads/i.test(
              (m.src || '') + ' ' + (m.id || ''),
            )
          )
            return false;
        }
        return true;
      }
      function fitTextNowChat() {
        if (!document.body) return;
        if (!adblockOn) {
          for (const n of document.querySelectorAll('[data-bt-adcol],[data-bt-adfill],[data-bt-adfillv]')) {
            n.removeAttribute('data-bt-adcol');
            n.removeAttribute('data-bt-adfill');
            clearFillV(n);
          }
          adFillH = 0;
          adFitSig = '';
          return;
        }
        // The site may reuse a hidden node for real content later: un-hide anything that is no longer empty.
        for (const n of document.querySelectorAll('[data-bt-adcol]'))
          if (!adEmptyish(n)) {
            n.removeAttribute('data-bt-adcol');
            adFitSig = '';
          }
        const ed = composerAdapter.editors()[0];
        if (!ed) return;
        const bodyR = document.body.getBoundingClientRect();
        let col = ed.parentElement;
        if (!col || col === document.body) return;
        for (let n = ed.parentElement; n && n !== document.body; n = n.parentElement) {
          if (n.getBoundingClientRect().width < bodyR.width * 0.9) col = n;
          else break;
        }
        // Runs every 2 s: skip the work entirely while the layout has not changed since the last pass.
        const cr = col.getBoundingClientRect(),
          sig = [
            innerWidth,
            innerHeight,
            location.pathname,
            Math.round(cr.right),
            Math.round(cr.bottom),
            Math.round(bodyR.width),
          ].join('|');
        if (sig === adFitSig) return;
        fitRight(col, bodyR);
        fitBottom(col);
        const cr2 = col.getBoundingClientRect();
        adFitSig = [
          innerWidth,
          innerHeight,
          location.pathname,
          Math.round(cr2.right),
          Math.round(cr2.bottom),
          Math.round(document.body.getBoundingClientRect().width),
        ].join('|');
      }
      function clearFillV(n) {
        n.removeAttribute('data-bt-adfillv');
        n.style.removeProperty('--bt-fillh');
      }
      // Is the probed spot empty? Hide empty branches (they hold the blocked ads); false = real content there.
      function clearSpot(x, y, col) {
        for (const h of document.elementsFromPoint(x, y)) {
          if (
            h === document.documentElement ||
            h === document.body ||
            h.contains(col) ||
            h.closest('[data-tr-owned]')
          )
            continue;
          let t = h;
          while (t.parentElement && t.parentElement !== document.body && !t.parentElement.contains(col))
            t = t.parentElement;
          if (!adEmptyish(t)) return false;
          t.setAttribute('data-bt-adcol', '');
          return 'hid';
        }
        return true;
      }
      function fitBottom(col) {
        if (adFillH && adFillH !== innerHeight) {
          for (const n of document.querySelectorAll('[data-bt-adfillv]')) clearFillV(n);
          adFillH = 0;
        }
        for (let pass = 0; pass < 4; pass++) {
          const gap = innerHeight - col.getBoundingClientRect().bottom;
          if (gap < 80) return;
          const y = innerHeight - Math.min(gap / 2, 120);
          let hid = false;
          for (const fx of [0.25, 0.5, 0.75]) {
            const res = clearSpot(document.body.getBoundingClientRect().width * fx, y, col);
            if (res === false) return;
            if (res === 'hid') hid = true;
          }
          if (!hid) break;
        }
        // Grow the page's bottom-aligned panels (outer first) so the app reaches the bottom of the window.
        const line = col.getBoundingClientRect().bottom;
        if (innerHeight - line < 80) return;
        let top = col;
        while (
          top.parentElement &&
          top.parentElement !== document.body &&
          top.parentElement.getBoundingClientRect().bottom <= line + 3
        )
          top = top.parentElement;
        const list = [top, ...top.querySelectorAll('*')]
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return (
              Math.abs(r.bottom - line) <= 3 &&
              r.height >= 200 &&
              r.width >= 40 &&
              !n.closest('[data-tr-owned]')
            );
          })
          .slice(0, 80);
        for (const n of list) {
          const r = n.getBoundingClientRect(),
            deficit = innerHeight - r.bottom;
          if (deficit < 40 || Math.abs(r.bottom - line) > 3) continue;
          n.style.setProperty('--bt-fillh', Math.round(r.height + deficit) + 'px');
          n.setAttribute('data-bt-adfillv', '');
        }
        adFillH = innerHeight;
      }
      function fitRight(col, bodyR) {
        for (let pass = 0; pass < 4; pass++) {
          const r = col.getBoundingClientRect(),
            gap = bodyR.right - r.right;
          if (gap < 120) return;
          const x = r.right + Math.min(gap / 2, 160);
          let hid = false;
          for (const fy of [0.3, 0.55, 0.8]) {
            const res = clearSpot(x, innerHeight * fy, col);
            if (res === false) return;
            if (res === 'hid') hid = true;
          }
          if (!hid) break;
        }
        for (let n = col; n && n !== document.body; n = n.parentElement) {
          const p = n.parentElement;
          if (!p) break;
          if (
            p.getBoundingClientRect().right - n.getBoundingClientRect().right > 120 &&
            !n.hasAttribute('data-bt-adfill')
          )
            n.setAttribute('data-bt-adfill', '');
        }
      }
      return {
        draftAddress() {
          const path=location.pathname;
          // 会话编号可能仅存在于查询参数或路径中。显示选项等参数不影响草稿归属。
          const threads=new URLSearchParams(location.search).getAll('conversationId');
          if (/^\/messaging(?:\/|$)/.test(path) && threads.length===1 && /^[a-zA-Z0-9_-]{1,128}$/.test(threads[0]))
            return JSON.stringify([path,'conversationId',threads[0]]);
          if (/^\/messaging\/(?:conversations?\/)?[^/]+\/?$/.test(path)) return path;
          const route=location.hash.slice(1);
          const id=/^\/?chat\/([^/?#]+)\/?(?:\?|$)/i.exec(route)?.[1];
          const ids=new URLSearchParams(route.slice(route.indexOf('?')+1)).getAll('chatId');
          const key=id || (ids.length===1 && ids[0]);
          return key ? JSON.stringify([path,key]) : null;
        },
        layout() {
          try {
            chrome.storage.local.get(AD_KEY, (r) => {
              adblockOn = (r && r[AD_KEY] && r[AD_KEY].textnow) !== false;
              applyAdblock();
            });
          } catch {}
          try {
            listenStorage(chrome.storage.onChanged, [AD_KEY], (c, area) => {
              if (area === 'local' && c[AD_KEY]) {
                adblockOn = (c[AD_KEY].newValue || {}).textnow !== false;
                applyAdblock();
              }
            });
          } catch {}
          applyAdblock();
        },
        mountRail(rail) {
          const ad = make('button', null, rail);
          ad.type = 'button';
          ad.className = 'bt-rail-btn bt-rail-state bt-ad-chip';
          ad.dataset.btAction = 'adblock';
          btIcon('noads', ad);
          const adName = make('span', '', ad);
          adName.className = 'bt-rail-label';
          paintAdChip = () => {
            ad.dataset.state = adblockOn ? 'on' : 'off';
            ad.setAttribute('aria-pressed', String(adblockOn));
            adName.textContent = adblockOn ? '去广告' : '有广告';
            ad.title = adblockOn
              ? '已拦截 TextNow 的广告。如果页面功能异常，点这里关闭拦截后刷新。'
              : '点击开启广告拦截（刷新页面后完全生效）';
          };
          ad.addEventListener('click', () => {
            const next = !adblockOn;
            try {
              chrome.storage.local.set({ [AD_KEY]: { textnow: next } });
            } catch {}
            adblockOn = next;
            applyAdblock();
            notify(next ? '已开启广告拦截，刷新页面后完全生效' : '已关闭广告拦截，刷新页面后广告会恢复显示');
          });
          paintAdChip();
        },
        refreshLayout: applyAdblock,
        fit: fitTextNowChat,
        outsideComposer: (el) =>
          el.closest('.outgoing,[data-direction="outgoing"]') &&
          el.closest('main,[role="main"]')?.querySelector('textarea,[contenteditable="true"]'),
      };
    },
// #endmessages
  };
}
