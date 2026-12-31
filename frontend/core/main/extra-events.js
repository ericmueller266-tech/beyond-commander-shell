function guardExtraEvents(e) {
    const key=e.type.startsWith('key'), paragraph=e.type==='beforeinput';
    if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return;
    const enter=e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter';
    if (key && !enter && e.key!==' ') return;
    const target=eventTarget(e);
    if (acceptedEvents.has(e) || adapter.owned(target) || nonChat(target) || contactControl(target) ||
        !adapter.active() && !popupSurface()) return;
    if (choosingMention(e)) { block(e); return; }
    if (e.type==='click' && !e.isTrusted && target.matches?.('[role=option]') &&
        !adapter.sendButton(target) && !unknownSend(target) && adapter.editors().some(el=>activeMention(el)===target) &&
        !target.dispatchEvent(new Event('bt-final-mention',{bubbles:true,cancelable:true}))) {
        acceptedEvents.add(e);
        return;
    }
    const submit=e.type==='submit';
    const action=adapter.nativeAction(submit?e.submitter:target,submit?target:null);
    if (action!==null) {
        const sameMedia=action && adapter.watchMedia(action.button);
        if (action && translatorReady() && (e.type==='click' || submit) &&
            !action.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true}))) {
            const final=adapter.nativeAction(action.button,submit?target:null);
            if (final?.editor===action.editor && final.button===action.button && final.text===action.text && sameMedia() &&
                readSendEditor(final.editor,'media',final.button)===(action.text ?? '')) {
                acceptedEvents.add(e);
                return;
            }
        }
        block(e);
        return;
    }
    if (unknownSend(target) && !(btSite.captionControl?.(target) && adapter.route(target)?.editor)) {
        block(e);
        if(e.type==='click'||e.type==='keydown')notice('发送控件已变化，无法核实本次发送。');
        return;
    }
    const field=(key||paragraph)&&chatEditor(target);
    if (field && key && !enter) return;
    if (field && editingGesture(e)) {
        // Let the editor and React root handle candidate selection, but keep
        // document-level Enter shortcuts from treating it as a send.
        if (key && (e.isComposing || e.keyCode===229))
            document.body?.addEventListener(e.type,event=>{if(event===e)event.stopPropagation();},{once:true});
        return;
    }
    const route=adapter.route(submit?e.submitter:target);
    const fields=field?[field]:submit?adapter.formFields(target):
        route?.editors?.length?route.editors:popupRoute(target);
    // Authentication forms can contain an unlabeled account or phone input.
    // Keep hidden chat fields and external send controls in the submit check.
    if (submit && !route && fields.length && scLoginPage(target) && fields.every(n=>n.matches('input') && !chatEditor(n))) return;
    const el=fields[0];
    if (!el) {
        if (submit && readSendEditor(target,'form')!=='') return block(e);
        const area=target.closest?.('footer,[class*="composer" i],[data-testid*="compose"],[data-testid*="caption"],[role=dialog]');
        const b=route?.button || scSendLike(target);
        if (area && (b||submit) && !scLoginPage(target) && !area.closest('[data-testid^="drawer-"]') &&
            !area.querySelector('[data-testid*="ptt-"],[data-icon*="ptt-"],[data-testid*="attachment-preview"],[data-testid*="media-preview"]') &&
            !/voice|audio|语音|語音/i.test(b?.getAttribute('aria-label')||'') &&
            ![...area.querySelectorAll(FB_EDIT)].some(nonChat)) {
            block(e);
            if (e.type==='click'||submit) notice('无法确认聊天输入框，未发送。请检查网站是否改版。');
            return;
        }
        if (key && fbRiskyButton(target)) block(e);
        return;
    }
    // The isolated window listener must already have consumed the exact
    // KeyboardEvent. Re-read the page's React model before reaching the site.
    if (e.type==='keydown' && !e.isTrusted && e.key==='Enter' && target===el &&
        adapter.isEnterOnly(el) && translatorReady() && !chinese(el)) {
        const expected=readSendEditor(el,undefined,el);
        if (expected!=null && !el.dispatchEvent(new Event('bt-final-enter',{bubbles:true,cancelable:true})) &&
            adapter.isEnterOnly(el) && readSendEditor(el,undefined,el)===expected) return;
    }
    const before=route?.editor===el && (submit || e.type==='click') ? readSendEditor(el,undefined,route.button) : null;
    if (before!=null && fields.length===1 && translatorReady() && !route.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true})) &&
        readSendEditor(el,undefined,route.button)===before && adapter.route(route.button)?.editor===el &&
        (!submit || route.button.form===target && adapter.formFields(target).length===1)) {
        acceptedEvents.add(e);
        return;
    }
    block(e);
    if (e.type==='click'||e.type==='keydown'&&!e.repeat||submit) {
        if (scBox(el)) scReport(el,'unrecognized');
        else if (popupSurface()) notice('小窗无法核实发送，请打开完整私信页翻译后发送。');
        else notice(!translatorReady()?'发送保护尚未就绪，已阻止发送。请刷新页面。':'未核实本次发送或编辑器状态，已保留草稿。');
    }
}
for (const type of ['keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) window.addEventListener(type,guardExtraEvents,{capture:true,passive:false});
