function choosingMention(e) {
    if (!e.isTrusted || e.type !== 'keydown' || e.key !== 'Enter' || e.repeat ||
        e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    return activeMention(e.target.closest?.('[contenteditable],textarea,input,[role=textbox]'));
}
function activeMention(el) {
    if (!el || !/@[^\s@]*$/u.test(el.value ?? el.innerText ?? '')) return;
    const combo=el.closest('[aria-expanded],[role=combobox]');
    if (combo?.getAttribute('aria-expanded')!=='true') return;
    const list=document.getElementById(combo.getAttribute('aria-controls') || combo.getAttribute('aria-owns'));
    const visible=n=>n?.getClientRects().length && !n.closest('[hidden],[aria-hidden=true],[inert],[aria-disabled=true]') &&
        n.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true});
    if (!list?.matches('[role=listbox]') || !visible(list)) return;
    const id=combo.getAttribute('aria-activedescendant') || el.getAttribute('aria-activedescendant');
    const selected=id ? [document.getElementById(id)] : list.querySelectorAll('[role=option][aria-selected=true]');
    const option=selected[0];
    if (selected.length===1 && option?.matches('[role=option]') && option.closest('[role=listbox]')===list &&
        visible(option) && !option.closest('a,button:not([type=button]),input,[type=submit]')) return option;
}
