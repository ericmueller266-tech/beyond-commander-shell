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
