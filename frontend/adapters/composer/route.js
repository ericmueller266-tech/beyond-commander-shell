  function route(target) {
    return active() ? resolveRoute(target,specialButton(target)) : null;
  }
  // Reuse the label scan only within this synchronous lookup. A site can
  // replace the button or repurpose it between pointer down and release.
  function resolveRoute(target,special) {
    const b = resolveButton(target,special);
    if (!b) return null;
    const kind = (b===node(target) ? special : specialButton(b))?.kind;
    if (kind==='card' || kind==='like' || voiceButton(b)) return { kind: 'media', button: b, editors: [] };
    const preview = btSite.captionBoundary?.(b);
    const dialog = independentDialog(b,b.closest(dialogScope) || preview);
    const list = editors().filter((el) => independentDialog(el) === dialog);
    const scoped = preview || btSite.editDialog?.(b);
    const boundary = scoped || b.closest(scopeSelector);
    // Associate only a local composer, never the previously focused draft.
    for (
      let root = b.parentElement, depth = 0;
      root && root !== document.body && (scoped || depth < 12);
      root = root.parentElement, depth++
    ) {
      if (
        root !== boundary &&
        root.querySelector(
          '[data-testid="ptt-preview"],[data-testid="ptt-recording"],[data-icon="ptt-stop"],[data-icon="ptt-pause"],[aria-label="Pause recording"],[aria-label="Stop recording"]',
        )
      ) {
        return { kind: 'media', button: b, editors: [] };
      }
      const local = list.filter((el) => root.contains(el));
      if (local.length) {
        if (local.length !== 1) return { kind: 'ambiguous', button: b, editors: local };
        return { kind: 'text', button: b, editor: local[0], editors: local };
      }
      if (root === boundary) break;
    }
    // Voice, attachment-only and other non-text sends must keep native behavior.
    return { kind: 'media', button: b, editors: [] };
  }
