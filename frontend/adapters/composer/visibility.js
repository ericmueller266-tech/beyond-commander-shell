  // A menu of actions on a message has no editor. This classification
  // controls presentation only, never approval of a native key or button.
  function actionMenu(layer,input) {
    if (layer.matches('dialog,[role=alertdialog]') ||
        layer.querySelector('input,textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox],[role=listbox],[role=option]')) return false;
    return layer.matches('[role=menu]') && !!layer.querySelector('[role=menuitem]') ||
      !!btSite.messageMenu?.(layer,input);
  }
  function coveredEditor(el) {
    if (btSite.pickerCovers?.(el)) return true;
    if (!el?.isConnected || !el.getClientRects().length || el.closest('[hidden],[inert]')) return false;
    return [...document.querySelectorAll('[role=menu],[role=dialog],[aria-modal=true]')].some(n=>
      visible(n) && !n.contains(el) && actionMenu(n,el));
  }
  function findComposer(target, previous) {
    const list = editors();
    // Ownership and visibility have already been checked by editors(). Only
    // competing fields need to be ranked by edit, caption, target or focus.
    if(list.length===1)return list[0];
    if(!list.length && previous?.closest('[aria-hidden=true]') && coveredEditor(previous))return previous;
    if(btSite.editDialog){
      const edits=list.filter(el=>btSite.editDialog(el));
      if(edits.length===1)return edits[0];
    }
    if(btSite.captionArea){
      const captions=list.filter(el=>btSite.captionArea(el));
      if(captions.length===1)return captions[0];
    }
    return (
      list.find((el) => el === target || (target instanceof Node && el.contains(target))) ||
      list.find((el) => el === document.activeElement || el.contains(document.activeElement)) ||
      (list.includes(previous) ? previous : null)
    );
  }
  function isEnterOnly(el, overlayFocused=false) {
    return !!btSite.enterOnly && btSite.isEnterOnly(el, api, overlayFocused);
  }
  // A marker only selects a candidate. The host still has to read the
  // framework's committed body independently of the visible DOM.
  const modelMarker = el => ['[data-lexical-editor]', '.ql-editor', '.ProseMirror', '[data-slate-editor]']
    .find(selector => el.matches(selector));
