    unobstructed(button) {
      const rect = button.getBoundingClientRect();
      const left = Math.max(0, rect.left),
        right = Math.min(innerWidth, rect.right);
      const top = Math.max(0, rect.top),
        bottom = Math.min(innerHeight, rect.bottom);
      const hit =
        right > left && bottom > top && document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      if (!hit) return false;
      if (button.contains(hit) || hit.contains(button) && button.parentElement === hit) return true;
      const overlay = hit.closest('[data-tr-owned]');
      if (!overlay || !(getComputedStyle(overlay).pointerEvents === 'none' || getComputedStyle(overlay).opacity === '0')) return false;
      const below = document.elementsFromPoint((left+right)/2,(top+bottom)/2).find(n => !overlay.contains(n));
      return !!below && (button.contains(below) || button.parentElement === below);
    },
    afterSend(el, text, draft, sent) {
      if(sent && draft.safe?.quoted) dispatchedReply.set(el,{text,sameQuote:draft.safe.sameQuote});
      plainScope.delete(el);
      trustedGesture = null;
      typed.delete(el);
      translated = null;
      cancelConfirm();
      clearPreview();
      // The inline composer replaces any residual web draft before its next
      // send. A delayed background erase would steal focus from that draft.
      if (!draft.safeWriteCurrent) watchSentEcho(el, text);
    },
    beginRead(el, control) {
      const tag = crypto.randomUUID();
      el.setAttribute('data-bt-read', tag);
      // The host needs both ends of the route when a portal submits another form.
      const form = control?.form || control?.closest('form');
      control?.setAttribute('data-bt-submit-read', tag);
      const current = () => el.dataset.btRead === tag && (!control ||
        control.dataset.btSubmitRead === tag && (control.form || control.closest('form')) === form);
      return {
        tag,
        current,
        recheck: (suffix = '') => !el.dispatchEvent(new Event('bt-recheck-' + tag + suffix, { cancelable: true })),
        clear() {
          if (el.dataset.btRead === tag) el.removeAttribute('data-bt-read');
          if (control?.dataset.btSubmitRead === tag) control.removeAttribute('data-bt-submit-read');
        },
      };
    },
