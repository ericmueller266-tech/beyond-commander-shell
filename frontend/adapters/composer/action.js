  function buttonFor(el) {
    const edit=btSite.editDialog?.(el);
    if(edit){
      const save=btSite.nativeEdit(edit);
      return save && route(save)?.editor===el ? save : null;
    }
    // An identified preview is a tighter boundary than the surrounding
    // conversation. Its caption and toolbar can be deeply nested siblings.
    const preview=el && btSite.captionArea?.(el);
    if(preview){
      const controls=new Set();
      const selector=btSite.captionExtras ? buttonSelector+','+btSite.captionExtras : buttonSelector;
      for(const candidate of preview.querySelectorAll(selector)){
        const b=sendButton(candidate);
        if(!b || !preview.contains(b) || controls.has(b))continue;
        if(btSite.captionAction && !btSite.captionAction(b))continue;
        const kind=specialButton(b)?.kind;
        if((kind && kind!=='media') || voiceButton(b) || route(b)?.editor!==el)continue;
        controls.add(b);
      }
      return controls.size===1 ? [...controls][0] : null;
    }
    const boundary = el?.closest(scopeSelector);
    for (
      let root = el?.parentElement, depth = 0;
      root && root !== document.body && depth < 12;
      root = root.parentElement, depth++
    ) {
      const buttons = [...root.querySelectorAll(buttonSelector)].filter((b) => {
        const special = specialButton(b);
        if (special && special.kind!=='save') return false;
        const r = active() && resolveRoute(b,special);
        return r?.kind === 'text' && r.editor === el;
      });
      if (buttons.length === 1) return buttons[0];
      if (buttons.length > 1 || root === boundary) return null;
    }
    return null;
  }
  // A caption may have its own media submit. Never infer one for a normal message.
  function captionButton(el, clicked) {
    // Scoped previews must resolve uniquely even when the gesture was a click.
    if(btSite.captionArea?.(el))return null;
    const dialog=independentDialog(el);
    const root=dialog || el.closest('form,footer,.CompositionArea,[data-testid*="media-preview"]');
    const caption=/caption|说明|說明|配文/i.test(hint(el)) || el.closest('[data-testid*="caption" i],[class*="Caption" i]');
    // Only an explicit click or an identified caption can select a media control.
    if (!caption && !dialog && !(clicked && hasPreview(sendArea(clicked)))) return null;
    const buttons=clicked ? [clicked] : caption && root ? [...root.querySelectorAll(buttonSelector)] : [];
    const matches=buttons.filter(b=>['media','forward'].includes(specialButton(b)?.kind) &&
      route(b)?.editor===el && nativeAction(b)===null);
    return matches.length===1 ? matches[0] : null;
  }
