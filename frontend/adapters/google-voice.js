function googleVoice() {
  // The MMS button and thumbnail strip are siblings of the input row.
  // Exclude the gallery launcher, avatars and images from the message list.
  function entry(n) {
    if (!n || n.closest('dialog,[role=dialog],gv-message-list')) return null;
    return n.closest('.message-entry-container,gv-message-compose') || n.closest('gv-message-entry');
  }
  const preview='gv-attachment-preview,gv-message-attachment,[class*=attachment-preview i],[class*=media-preview i],[class*=thumbnail i]';
  function thumbnails(area) {
    if (!area) return [];
    const tiles=new Set();
    const images=[...area.querySelectorAll('img,'+preview+',[style*="background-image"]')].filter(n=>{
      if(n.closest('gv-message-list,gv-avatar,gv-message-actions,[data-tr-owned],[data-emoji],.emoji,[hidden]'))return false;
      const wrapped=n.closest(preview);
      if(!wrapped && n.closest('button,[role=button]'))return false;
      if(!n.getClientRects().length || getComputedStyle(n).visibility!=='visible')return false;
      if(n.matches('img'))return !!(wrapped || n.currentSrc || n.getAttribute('src'));
      if(n.matches('gv-attachment-preview,gv-message-attachment'))tiles.add(n);
      return !!wrapped && getComputedStyle(n).backgroundImage.startsWith('url(');
    });
    // Only a visible preview accounts for a tile. A hidden img behind a spinner
    // must not make a new upload disappear from the approved attachment list.
    for(const tile of tiles)if(images.some(image=>tile.contains(image)))tiles.delete(tile);
    return tiles.size ? images.concat([...tiles]) : images;
  }
  const loaded=n=>n.matches('img') ? n.complete && n.naturalWidth>0 :
    getComputedStyle(n).backgroundImage.startsWith('url(');
  function mediaArea(n) {
    const area=entry(n);
    return thumbnails(area).length ? area : null;
  }
  return {
    enterOnly: false,
    emojiPicker: 'gv-emoji-picker',
    extra: true,
    secondary: chatDialogs('gv-message-entry,gv-message-compose,gv-message-list,main[data-conversation-id]',
      'textarea,gv-message-entry [contenteditable=true]'),
    active: () => location.pathname.includes('/messages'),
    mediaArea,
    isCaptionSend: b => /^(?:send\s*)?(?:MMS|彩信)$/i.test((b.innerText || '').trim()) && !!mediaArea(b),
// #messages
    stagedImages(el) {
      const images=thumbnails(entry(el));
      return images.length && images.every(loaded) ? images : null;
    },
    stagedReady: el=>thumbnails(entry(el)).every(loaded),
    watchStaged(el) {
      // The strip is outside the text row. Its absence is also part of the
      // approved draft, including a plain send waiting for the host.
      const area=entry(el);
      if (!area) return null;
      const key=n=>JSON.stringify([n.closest('[data-attachment-id]')?.dataset.attachmentId,
        n.matches('img') ? [n.src,n.srcset,n.currentSrc] : getComputedStyle(n).backgroundImage]);
      const url=location.href,images=thumbnails(area),sources=images.map(key);
      return ()=>{
        const now=thumbnails(area);
        return url===location.href && entry(el)===area && now.length===images.length &&
          now.every((n,i)=>n===images[i] && loaded(n) && key(n)===sources[i]);
      };
    },
    safeArea(el) {
      const staged=mediaArea(el);
      if (staged) return {footer:staged,staged:true};
      const footer=el.closest('gv-message-entry,gv-message-compose,footer,[data-testid*=compose i]') || (el.matches('textarea[placeholder*=message i]') &&
        el.parentElement);
      return footer && {footer};
    },
    messages() {
      const gvBubbleSelector =
        'gv-message-list :is(gv-message-item,gv-text-message-item) .message-row :is(.subject-content-container.bubble,.bubble-container > .bubble)';
      function gvRendered(el) {
        if (
          !el?.isConnected ||
          el.closest('[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,gv-thread-list,[data-tr-owned]')
        )
          return false;
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 2 &&
          rect.height > 2 &&
          getComputedStyle(el).visibility === 'visible' &&
          (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        );
      }
      function gvText(bubble) {
        if (!gvRendered(bubble)) return '';
        const skip =
          '[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[data-tr-owned],.ct-row,button,textarea,input,time,svg,mat-icon,[class*="timestamp" i],[class*="attachment" i],video,audio,gv-avatar';
        const body =
          bubble.querySelector('gv-annotation.content,gv-annotation.message-content,.message-text') || bubble;
        if (body.closest(skip)) return '';
        const out = [];
        function visit(node) {
          if (node.nodeType === 3) {
            out.push(node.nodeValue);
            return;
          }
          if (node.nodeType !== 1 || node.matches(skip)) return;
          const css = getComputedStyle(node);
          if (
            css.display === 'none' ||
            css.visibility !== 'visible' ||
            css.contentVisibility === 'hidden' ||
            css.opacity === '0'
          )
            return;
          if (node.localName === 'br') {
            out.push('\n');
            return;
          }
          if (node.localName === 'img' && node.classList.contains('emoji')) out.push(node.alt || '');
          for (const child of node.childNodes) visit(child);
          if (node !== body && css.display === 'block') out.push('\n');
        }
        for (let n = body; n && n !== bubble; n = n.parentElement) {
          const css = getComputedStyle(n);
          if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0') return '';
        }
        visit(body);
        return out.join('').trim();
      }
      function voiceBody(el) {
        if (el.matches(gvBubbleSelector)) return gvText(el);
        const skip =
          'img,video,audio,time,button,[role="button"],[hidden],[aria-hidden="true"],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i],[data-tr-owned]';
        const attachment = '[class*="attachment" i]';
        const caption = '[class*="caption" i],figcaption';
        const lines = [];
        let current = '';
        function flush(force = false) {
          if (force || current.trim()) lines.push(current.trim());
          current = '';
        }
        function walk(node, inAttachment) {
          if (node.nodeType === 3) {
            if (!inAttachment) current += node.nodeValue;
            return;
          }
          if (node.nodeType !== 1 || node.matches(skip)) return;
          const css = getComputedStyle(node);
          if (
            css.display === 'none' ||
            css.visibility === 'hidden' ||
            css.visibility === 'collapse' ||
            css.contentVisibility === 'hidden'
          )
            return;
          const isCaption = node.matches(caption);
          const suppress = !isCaption && (inAttachment || node.matches(attachment));
          if (node.localName === 'br') {
            if (!suppress) flush(true);
            return;
          }
          const block =
            isCaption ||
            ['block', 'flex', 'grid', 'list-item', 'table-row', 'flow-root'].includes(css.display);
          if (block) flush();
          for (const child of node.childNodes) walk(child, suppress);
          if (block) flush();
        }
        if (el.closest(skip)) return '';
        walk(el, false);
        flush();
        return lines.join(String.fromCharCode(10)).trim();
      }
      return {
        draftAddress(hasThread) {
          const path=location.pathname;
          if (hasThread) return [path,new URLSearchParams(location.search).getAll('itemId')];
          if (/^\/(?:u\/\d+\/)?messages\/t\/[^/]+\/?$/.test(path)) return path;
          const ids=new URLSearchParams(location.search).getAll('itemId');
          // Include the active Google account, even for an identical phone number.
          return /^\/(?:u\/\d+\/)?messages\/?$/.test(path) && ids.length===1 && ids[0] ?
            JSON.stringify([path,ids[0]]) : null;
        },
        voiceBody,
        primaryComposer: (el) => el.closest('gv-message-entry'),
        layout() {
          if (!document.getElementById('bt-gv-room')) {
            const style = document.createElement('style');
            style.id = 'bt-gv-room';
            style.textContent =
              '.content-container:has(> gv-threads-view gv-message-entry) > gv-call-sidebar:has(> .root:only-child > gv-in-call:only-child > gv-make-call-panel:only-child):not(:focus-within){display:none!important}';
            (document.head || document.documentElement).appendChild(style);
            // Only change the local layout of the two visible SMS panes.
            (() => {
              const key = 'beyond:gv:threads-width:v1';
              const sheet = document.createElement('style');
              sheet.textContent = `
 [data-bt-gv-view] > [data-bt-gv-left]{position:relative!important;box-sizing:border-box}
 [data-bt-gv-view][data-bt-sized] > [data-bt-gv-left]{flex:0 0 var(--bt-left)!important;width:var(--bt-left)!important;min-width:0!important;max-width:none!important}
 [data-bt-gv-view][data-bt-sized] > [data-bt-gv-right]{flex:1 1 0%!important;width:auto!important;min-width:0!important}
 [data-bt-gv-right] gv-message-list :is(.messages-container,ul.list,ul.list>li,gv-message-item,gv-text-message-item,.full-container,.full-container>.container,.message-row),
 [data-bt-gv-right] gv-message-list,[data-bt-gv-right] gv-message-list>section{
   box-sizing:border-box!important;width:100%!important;max-width:none!important;max-inline-size:none!important;min-width:0!important;margin-inline:0!important
 }
 [data-bt-gv-right] gv-message-list ul.list{padding-inline:clamp(10px,1.2vw,24px)!important}
 [data-bt-gv-right] gv-message-list .message-row .bubble-container{max-width:65%!important;min-width:0!important;box-sizing:border-box}
 [data-bt-gv-right] gv-message-list .bubble-container>.bubble{max-width:100%!important;box-sizing:border-box;overflow-wrap:anywhere}
 [data-bt-gv-right] gv-message-list .bubble-container :is(img:not(.emoji),video){max-width:100%!important}
 [data-bt-gv-grip]{position:absolute;inset:0 0 0 auto;width:7px;z-index:5;cursor:col-resize;touch-action:none;user-select:none}
 [data-bt-gv-grip]:is(:hover,:active,:focus-visible){background:linear-gradient(90deg,transparent 3px,#4285f6 3px 5px,transparent 5px)}
 `;
              (document.head || document.documentElement).append(sheet);
              let current = null,
                preferred = null;
              try {
                const n = Number(localStorage.getItem(key));
                if (n >= 224 && n <= 640) preferred = n;
              } catch {}
              function sync() {
                if (document.hidden) return;
                const list =
                  location.pathname.split('/').includes('messages') &&
                  document.querySelector('gv-thread-list');
                const view = list && list.closest('.messaging-view,gv-threads-view');
                const left =
                  view &&
                  view.querySelector(':scope > :is(.threads,gv-thread-list),:scope > :has(gv-thread-list)');
                const right =
                  view &&
                  view.querySelector(
                    ':scope > .thread-detail-container,:scope > gv-thread-details,:scope > :has(gv-thread-details)',
                  );
                if (left && left === right) {
                  current?.dispose();
                  current = null;
                  return;
                }
                if (
                  current &&
                  current.view === view &&
                  current.left === left &&
                  current.right === right &&
                  current.grip.isConnected
                )
                  return;
                current?.dispose();
                current = null;
                if (!left || !right) return;
                const grip = document.createElement('div');
                grip.dataset.btGvGrip = '';
                grip.dataset.trOwned = '1';
                grip.tabIndex = 0;
                grip.setAttribute('role', 'separator');
                grip.setAttribute('aria-orientation', 'vertical');
                grip.setAttribute('aria-label', '联系人列表宽度');
                grip.title = '拖动调整宽度，双击恢复默认';
                const measure = () => left.offsetWidth;
                let drag = null,
                  frame = 0;
                function reset() {
                  delete view.dataset.btGvView;
                  delete view.dataset.btSized;
                  delete left.dataset.btGvLeft;
                  delete right.dataset.btGvRight;
                  view.style.removeProperty('--bt-left');
                  grip.hidden = true;
                  drag = null;
                }
                function resize() {
                  const l = left.getBoundingClientRect(),
                    r = right.getBoundingClientRect();
                  const max = Math.min(640, left.offsetWidth + right.offsetWidth - 380);
                  if (
                    max < 224 ||
                    !l.width ||
                    !r.width ||
                    l.right > r.left + 2 ||
                    !getComputedStyle(view).display.includes('flex')
                  ) {
                    reset();
                    return;
                  }
                  if (!view.hasAttribute('data-bt-gv-view')) {
                    view.dataset.btGvView = '';
                    left.dataset.btGvLeft = '';
                    right.dataset.btGvRight = '';
                    grip.hidden = false;
                  }
                  const value = drag?.value ?? preferred;
                  const width = Math.round(Math.min(max, Math.max(224, value ?? measure())));
                  if (value == null) {
                    delete view.dataset.btSized;
                    view.style.removeProperty('--bt-left');
                  } else if (view.style.getPropertyValue('--bt-left') !== width + 'px') {
                    view.style.setProperty('--bt-left', width + 'px');
                    view.dataset.btSized = '';
                  }
                  grip.setAttribute('aria-valuemin', '224');
                  grip.setAttribute('aria-valuemax', String(max));
                  grip.setAttribute('aria-valuenow', String(width));
                }
                function save(n) {
                  preferred = n;
                  resize();
                  try {
                    if (n == null) localStorage.removeItem(key);
                    else localStorage.setItem(key, String(n));
                  } catch {}
                }
                function schedule() {
                  if (!frame)
                    frame = requestAnimationFrame(() => {
                      frame = 0;
                      resize();
                    });
                }
                grip.onpointerdown = (e) => {
                  if (e.button !== 0 || drag) return;
                  e.stopPropagation();
                  grip.setPointerCapture(e.pointerId);
                  drag = { id: e.pointerId, x: e.clientX, start: measure() };
                };
                grip.onpointermove = (e) => {
                  if (e.pointerId !== drag?.id) return;
                  drag.value =
                    drag.start +
                    ((e.clientX - drag.x) * measure()) / Math.max(1, left.getBoundingClientRect().width);
                  schedule();
                };
                grip.onpointerup = (e) => {
                  if (e.pointerId !== drag?.id) return;
                  resize();
                  const changed = drag?.value != null;
                  drag = null;
                  if (changed) save(Number(grip.getAttribute('aria-valuenow')));
                };
                grip.onlostpointercapture = () => {
                  drag = null;
                  resize();
                };
                grip.onclick = (e) => e.stopPropagation();
                grip.ondblclick = (e) => {
                  e.stopPropagation();
                  save(null);
                };
                grip.onkeydown = (e) => {
                  if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  save(
                    e.key === 'Home'
                      ? null
                      : Math.round(
                          Math.max(
                            224,
                            Math.min(
                              Number(grip.getAttribute('aria-valuemax')),
                              measure() + (e.key === 'ArrowRight' ? 16 : -16),
                            ),
                          ),
                        ),
                  );
                };
                left.append(grip);
                const ro = new ResizeObserver(schedule);
                ro.observe(view);
                ro.observe(left);
                ro.observe(right);
                current = {
                  view,
                  left,
                  right,
                  grip,
                  resize,
                  dispose() {
                    ro.disconnect();
                    cancelAnimationFrame(frame);
                    reset();
                    grip.remove();
                  },
                };
                resize();
              }
              // Only a physical unmodified Escape in the open SMS conversation may leave it.
              const visible = (n) =>
                !!n.getClientRects().length && getComputedStyle(n).visibility === 'visible';
              const overlay =
                'dialog[open],[role="dialog"],[role="menu"],[role="listbox"],.cdk-overlay-pane,.cdk-overlay-backdrop,[data-crm-overlay],.ct-panel:not([hidden]),#bt-dock:not([hidden]),gv-active-call,gv-ongoing-call,gv-emoji-picker,gv-attachment-preview';
              const blocked = () =>
                document.fullscreenElement ||
                document.hidden ||
                Array.from(document.querySelectorAll(overlay)).some(visible);
              let consumeUp = false;
              window.addEventListener(
                'keyup',
                (e) => {
                  if (e.key === 'Escape' && consumeUp && e.isTrusted) {
                    consumeUp = false;
                    e.preventDefault();
                    e.stopImmediatePropagation();
                  }
                },
                true,
              );
              window.addEventListener('blur', () => {
                consumeUp = false;
              });
              window.addEventListener(
                'keydown',
                (e) => {
                  if (e.key !== 'Escape' || !e.isTrusted) return;
                  if (e.repeat && consumeUp) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    return;
                  }
                  consumeUp = false;
                  if (
                    e.isComposing ||
                    e.keyCode === 229 ||
                    e.repeat ||
                    e.altKey ||
                    e.ctrlKey ||
                    e.metaKey ||
                    e.shiftKey ||
                    e.defaultPrevented
                  )
                    return;
                  const url = new URL(location.href);
                  if (
                    !/^\/u\/\d+\/messages\/?$/.test(url.pathname) ||
                    !url.searchParams.get('itemId') ||
                    blocked()
                  )
                    return;
                  const entries = [...document.querySelectorAll('gv-message-entry textarea')].filter(visible);
                  if (entries.length !== 1 || entries[0].value || safeComposer?.hasDraft(entries[0]) || entries[0].disabled || entries[0].readOnly)
                    return;
                  if (
                    e.target !== entries[0] && e.target.id !== 'bt-safe-composer' &&
                    e.target.closest?.(
                      'input,textarea,[contenteditable=true],[role=search],[role=combobox],[aria-expanded=true],#ct-ui,#bt-dock',
                    )
                  )
                    return;
                  if (
                    mediaArea(entries[0]) ||
                    [...document.querySelectorAll('gv-message-entry input[type=file]')].some(
                      (n) => n.files?.length,
                    ) ||
                    Array.from(
                      document.querySelectorAll(
                        'gv-message-entry :is(img:not(.emoji):not(button img),video,[class*="attachment-preview" i],[class*="media-preview" i],gv-message-attachment)',
                      ),
                    ).some(visible)
                  )
                    return;
                  const accountPath = url.pathname.replace(/\/$/, '');
                  const links = [
                    ...document.querySelectorAll(
                      'mat-nav-list :is(a,button,[role=link]),.navListItemWrapper .navListItem,nav a.navListItem',
                    ),
                  ].filter((n) => {
                    if (
                      !visible(n) ||
                      n.closest('[hidden],[inert],[disabled],[aria-disabled="true"],[aria-hidden="true"]') ||
                      n.hasAttribute('download') ||
                      (n.target && n.target !== '_self')
                    )
                      return false;
                    const href = n.getAttribute('href');
                    if (href && href !== '#') {
                      try {
                        const u = new URL(href, location.href);
                        return (
                          u.origin === location.origin &&
                          u.pathname.replace(/\/$/, '') === accountPath &&
                          !u.searchParams.has('itemId') &&
                          !u.hash
                        );
                      } catch {
                        return false;
                      }
                    }
                    const label =
                      n.querySelector('.navItemLabel')?.textContent ||
                      n.getAttribute('aria-label') ||
                      n.title ||
                      '';
                    return /^(messages|短信|消息|信息|簡訊|訊息|mensajes)$/i.test(label.trim());
                  });
                  if (links.length !== 1) return;
                  const link = links[0];
                  consumeUp = true;
                  e.preventDefault();
                  e.stopImmediatePropagation();
                  const cancelFallback = (event) => {
                    if (event.target === link) event.preventDefault();
                  };
                  window.addEventListener('click', cancelFallback);
                  try {
                    link.click();
                  } finally {
                    window.removeEventListener('click', cancelFallback);
                  }
                },
                true,
              );
              document.addEventListener('visibilitychange', sync);
              window.addEventListener('pageshow', sync);
              setInterval(sync, 1200);
              sync();
            })();
          }
        },
        observe() {
          const recheck = () => {
            if (!document.hidden && cfg.bubble !== 'off' && composerAdapter.active()) scheduleScan();
          };
          document.addEventListener('visibilitychange', recheck);
          window.addEventListener('pageshow', recheck);
          let lastRoute = '';
          setInterval(() => {
            if (document.hidden || cfg.bubble === 'off' || !composerAdapter.active()) return;
            if (lastRoute !== location.href) {
              lastRoute = location.href;
              recheck();
              return;
            }
            const list = document.querySelector('gv-message-list');
            if (!list) return;
            for (const b of list.querySelectorAll('.subject-content-container.bubble')) {
              if (records.get(b)?.row.isConnected) continue;
              const r = b.getBoundingClientRect();
              if (r.top < innerHeight && r.bottom > 0 && gvText(b)) {
                recheck();
                break;
              }
            }
          }, 3000);
        },
        sender(el) {
          if (el.closest('gv-message-item .message-row.outgoing')) return '我';
          if (el.closest('gv-message-item .message-row.incoming')) return '对方';
        },
        readText: (el) =>
          el?.closest?.('gv-text-message-item,gv-message-item') ? clean(voiceBody(el)) : undefined,
        classify(el) {
          if (el.closest(gvBubbleSelector)) {
            if (!el.matches(gvBubbleSelector)) return false;
            const txt = gvText(el);
            return !!txt && /[\p{L}\p{N}]/u.test(txt) && !/^\d{1,2}:\d{2}(?:\s*[ap]m)?$/i.test(txt);
          }
        },
        acceptsRow(el) {
          const row = el.closest('gv-text-message-item,gv-message-item');
          const bubble = el.closest(
            'gv-message-list gv-message-item .message-row .subject-content-container.bubble',
          );
          if (bubble && bubble.querySelector('gv-annotation.content') && bubble !== el) return false;
          if (bubble === el && !bubble.querySelector('gv-annotation.content')) return false;
          if (
            !row ||
            el === row ||
            (el.closest('[class*="attachment" i]') && !el.closest('[class*="caption" i],figcaption')) ||
            el.closest(
              'time,button,[role="button"],[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i]',
            )
          )
            return false;
          const box = el.getBoundingClientRect();
          if (box.width <= 2 || box.height <= 2 || getComputedStyle(el).visibility === 'hidden') return false;
          // 一个消息正文仅插入一份译文，图注已由外层正文合并。
          const parentBody = el.parentElement?.closest('.content,.message-text,.text');
          if (
            parentBody &&
            row.contains(parentBody) &&
            parentBody.matches(EXTRA_TEXT) &&
            !parentBody.closest('[class*="attachment" i]')
          )
            return false;
          if (!voiceBody(el)) return false;
          if (!el.innerText?.trim()) return false;
          return true;
        },
        skipBounds: (el) => el.closest('gv-message-list gv-message-item .message-row'),
        skipNested: (el) => el.matches(EXTRA_TEXT),
        merged: true,
        seed(result) {
          for (const bubble of document.querySelectorAll(gvBubbleSelector)) {
            const r = bubble.getBoundingClientRect();
            if (
              r.bottom >= -200 &&
              r.top <= innerHeight + 200 &&
              r.right > 0 &&
              r.left < innerWidth &&
              isMessageText(bubble)
            )
              result.add(bubble);
          }
        },
        roots: () => document.querySelectorAll('gv-message-list'),
        prepareRow(row, text) {
          row.translate = false;
          row.style.minWidth = '0';
          row.style.maxWidth = '100%';
          row.style.boxSizing = 'border-box';
          text.style.whiteSpace = 'pre-wrap';
          text.style.overflowWrap = 'anywhere';
          text.dir = 'auto';
        },
        appendInside: (el) => el.matches('gv-message-list gv-message-item .subject-content-container.bubble'),
        alwaysCheck: true,
      };
    },
// #endmessages
  };
}
