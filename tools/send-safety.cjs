// Build-time transformations for the pinned web and Signal payloads.
function replace(source, from, to) {
    if (source.split(from).length !== 2) throw Error('Send guard anchor changed: '+from.slice(0,80));
    return source.replace(from, () => to);
}
function section(source, start, end, value) {
    const a=source.indexOf(start), b=source.indexOf(end,a+start.length);
    if (a<0 || b<0 || source.lastIndexOf(start)!==a) throw Error('Send guard section changed: '+start);
    return source.slice(0,a)+value+'\n'+source.slice(b);
}

function nonChat(target) {
    const el=target?.closest?.('input,textarea,[contenteditable],[role=textbox],button,[role=button],form');
    if (!el) return false;
    if (el.closest('[role=search],[role=searchbox],nav,#side,#pane-side,[data-tr-owned],input[type=tel],input[type=password],input[type=search],[autocomplete=one-time-code]')) return true;
    const hint=n=>['aria-label','aria-placeholder','placeholder','data-placeholder','data-testid','title','name','autocomplete'].map(k=>n?.getAttribute(k)||'').join(' ');
    const safe=/search|搜索|搜尋|查找|verification code|one.time.code|phone number|login code|验证码|驗證碼|手机号|電話號碼|电话号码|(?:first|last|full|given|family|display|group|profile|contact|user)[ _-]?name|group subject|edit name|昵称|暱稱|姓名|名字|姓氏|群名|群组名称|群組名稱|个人简介|bio\b/i;
    if (el.closest('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],.CompositionArea') && !/search|搜索|搜尋/i.test(hint(el))) return false;
    if (safe.test(hint(el)) || el.matches('input[inputmode=numeric]')) return true;
    if (/message|caption|消息|訊息|说明|說明/i.test(hint(el))) return false;
    const panel=el.closest('[role=dialog],dialog,[data-testid^="drawer-"],[data-testid*="profile"],[data-testid*="contact"],form');
    if (!panel || panel.querySelector('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"]')) return false;
    const head=panel.querySelector('h1,h2,h3,[role=heading],header');
    return /(?:add|new|edit) (?:a )?(?:contact|profile|group|name)|link with phone|新建联系人|新联系人|编辑联系人|修改联系人|编辑群名|编辑资料|关联手机号|個人資料/i.test(hint(panel)+' '+(head?.textContent||'')) ||
        (el.matches('button,[role=button],form,input[type=submit]') &&
         [...panel.querySelectorAll('input:not([type=hidden]):not([type=submit]),textarea,[contenteditable]')].some(n=>safe.test(hint(n))||n.type==='tel') &&
         !panel.querySelector('[contenteditable][aria-label*="message" i],textarea[placeholder*="message" i]'));
}
// A redesigned icon or div is never used as an authorized button. Keep
// blocking it until an adapter can prove which composer it belongs to.
function unknownSend(target) {
    if (!target?.closest || target.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox]')) return false;
    const candidate=target.closest('[tabindex],[onclick],[aria-label],[data-icon],[data-testid],[class*="send" i]');
    if (!candidate || !candidate.closest('footer,form,[class*="composer" i],[data-testid*="compose"],[role=dialog]')) return false;
    const label=[candidate.ariaLabel,candidate.title,candidate.dataset.icon,candidate.dataset.testid,
        candidate.getAttribute('class'),candidate.childElementCount?null:candidate.textContent].join(' ');
    return /(?:^|[\s_-])send|发送|傳送|送信|enviar/i.test(label) &&
        !/verification|code|验证码|驗證碼|phone|关联|登录/i.test(label);
}
// Use the very same reader in CDP and at the last MAIN-world send event.
// The isolated world can compare DOM snapshots but cannot see page expandos.
const reader=require('node:fs').readFileSync(require('node:path').join(__dirname,'../src/Core/Core.R2_Inject.cs'),'utf8')
    .match(/const string ReadSendEditor = """([\s\S]*?)""";/)[1].trim();
function editingGesture(e) {
    if (e.type==='beforeinput') return e.inputType==='insertLineBreak' || e.inputType==='insertCompositionText';
    if (!e.type.startsWith('key')) return false;
    return e.isComposing || e.keyCode===229 || (e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter') &&
        e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}
function editingField(e) {
    return editingGesture(e) && e.target?.closest?.('textarea,input[type=text],input:not([type]),[contenteditable]:not([contenteditable=false]),[role=textbox]');
}
const editing=editingGesture+'\n'+editingField+'\n';
// Restrict the Enter-only contract to the focused primary chat composer.
// A disabled send control or two possible editors is not a buttonless chat.
function snapEnter(el,adapter) {
    if (location.protocol!=='https:' || !(location.hostname==='web.snapchat.com' ||
        location.hostname==='www.snapchat.com' && /^\/web(?:\/|$)/.test(location.pathname))) return false;
    if (el!==document.activeElement || adapter.editorAt(el)!==el || adapter.editors().length!==1 ||
        el.closest('dialog,[role=dialog],[aria-modal=true],nav,aside,[data-testid*="caption" i],[data-testid*="preview" i]') ||
        /caption|comment|search|recipient|说明|說明|评论|搜索/i.test([el.ariaLabel,el.placeholder,el.dataset.testid].join(' ')) ||
        adapter.buttonFor(el)) return false;
    const area=el.closest('footer,[data-testid*="compose" i],[class*="composer" i],[class*="chat-input" i],[class*="message-input" i],form');
    if (!area && !/message|chat|聊天|消息|訊息/i.test([el.ariaLabel,el.placeholder,el.dataset.placeholder,el.dataset.testid].join(' '))) return false;
    // Disabled controls are invisible to route(). They may sit beside an
    // inner composer wrapper, so also inspect its enclosing form or footer.
    const root=el.closest('footer') || el.closest('form') || area || el.parentElement;
    return ![...root.querySelectorAll('button,[role=button],input[type=submit],[data-icon],[data-testid],[onclick]')].some(b=>
        !adapter.owned(b) && (adapter.sendButton(b) || unknownSend(b) ||
        /(?:^|[\s_-])send(?:$|[\s_-])|发送|傳送|送信|enviar/i.test([b.id,b.ariaLabel,b.title,b.dataset.icon,b.dataset.testid,
            b.getAttribute('class'),b.matches('button,[role=button]')?b.textContent:''].join(' '))));
}
function adapterChanges(source) {
    source=replace(source,'function createBTComposerAdapter()',editing+nonChat+'\n'+unknownSend+'\n'+snapEnter+'\nconst readSendEditor='+reader+';\nfunction createBTComposerAdapter()');
    source=replace(source,"const text = el => String(el && ('value' in el ? el.value : el.innerText || el.textContent) || '').trim();",
        "const text = el => (readSendEditor(el,'visible') ?? el?.value ?? el?.innerText ?? '').trim();");
    source=replace(source,'const editSelector = \'[contenteditable]:not([contenteditable="false"]),textarea\';',
        'const editSelector = \'[contenteditable]:not([contenteditable="false"]),textarea,input[type=text],input:not([type])\';');
    source=replace(source,'if (el.closest(\'[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]\')) return false;',
        `if (el.matches('input') && !/message|caption|消息|訊息|说明|說明/i.test(hint(el)) &&
                !el.closest('[data-testid*="caption"],[data-testid*="compose"]')) return false;
            if (el.closest('[role="search"],#side,#pane-side,#conversationList,[data-testid="chat-list"]')) return false;`);
    source=replace(source,'if (!visible(el) || owned(el) || el.disabled','if (!visible(el) || owned(el) || nonChat(el) || waContactControl(el) || el.disabled');
    source=replace(source,'if (!b || owned(b) || !visible(b)','if (!b || owned(b) || nonChat(b) || !visible(b)');
    return replace(source, 'const sendLabel = /^(?:send|send message|',
        'const sendLabel = /^(?:send|send reply|发送回复|傳送回覆|send message|');
}

function draftConflict(el) {
    // Use the same strict DOM and optional model checks as the host.
    return readSendEditor(el)==null;
}

// This label is only for the confirmation dialog. Authorization is bound
// to the original composer snapshot, never to a guessed URL segment.
function manualRecipient(editor, identity=[]) {
    const heading=editor.closest('#main,[role="main"],main')?.querySelector('header [title],header h1,header h2,[role="heading"]');
    const name=globalThis.__sdGate?.label() || heading?.title || heading?.textContent || '';
    const param=params=>{
        for (const [key,value] of params)
            if (/^(itemId|thread|threadId|conversation|conversationId|chatId)$/i.test(key) && value) return value;
    };
    const route=path=>/\/(?:t|thread|conversations?|inbox|messages|chat)\/([^/?#]+)\/?$/i.exec(path)?.[1];
    const hash=location.hash.slice(1);
    const id=(identity[1]==='thread' && identity[2]) || globalThis.__sdGate?.thread() ||
        param(new URLSearchParams(location.search)) || param(new URLSearchParams(hash.slice(hash.indexOf('?')+1))) ||
        route('/'+hash.split('?')[0]) || route(location.pathname);
    const label=value=>String(value||'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160);
    const title=label(name), thread=label(id);
    return title && thread ? title+' ('+thread+')' : thread || title || location.host+location.pathname;
}

// This layer runs even if the isolated translator throws during a gesture.
function guardExtraEvents(e) {
    const target=eventTarget(e);
    if (acceptedEvents.has(e) || adapter.owned(target) || nonChat(target) || waContactControl(target) ||
        !adapter.active() && !popupSurface()) return;
    const key=e.type.startsWith('key'), paragraph=e.type==='beforeinput';
    if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return;
    const enter=e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter';
    if (key && !enter && e.key!==' ') return;
    if (unknownSend(target)) {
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
    const submit=e.type==='submit';
    const route=adapter.route(submit?e.submitter:target);
    const fields=field?[field]:submit?[...target.querySelectorAll(FB_EDIT)].map(chatEditor).filter(Boolean):
        route?.editors?.length?route.editors:popupRoute(target);
    const el=fields[0];
    if (!el) {
        const area=target.closest?.('footer,[class*="composer" i],[data-testid*="compose"],[data-testid*="caption"],[role=dialog]');
        const b=route?.button || scSendLike(target);
        if (area && (b||submit) && !scLoginPage() && !area.closest('[data-testid^="drawer-"]') &&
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
    if (!field && !fields.some(n=>adapter.text(n)||draftConflict(n)) &&
        el.closest('[role=dialog],[data-testid*="caption"],[data-testid*="media-preview"]')) return;
    // The isolated window listener must already have consumed the exact
    // KeyboardEvent. Re-read the page's React model before reaching the site.
    if (e.type==='keydown' && !e.isTrusted && e.key==='Enter' && target===el &&
        snapEnter(el,adapter) && translatorReady() && !chinese(el) &&
        !el.dispatchEvent(new Event('bt-final-enter',{bubbles:true,cancelable:true}))) return;
    if ((submit || e.type==='click') && route?.editor===el && fields.length===1 && translatorReady() &&
        !draftConflict(el) && !route.button.dispatchEvent(new Event('bt-final-'+e.type,{bubbles:true,cancelable:true}))) {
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

// A reattached host may find a live isolated world whose startup hello was
// consumed by the previous connection. Replay only its own registration,
// ahead of queued operations, without restarting translation or the editor.
exports.runtime = source => {
    source=replace(source,"if (any) post({ id: 0, op: 'hello', data: { url: location.origin } });",
        "registration = any ? { id: 0, op: 'hello', data: { url: location.origin } } : null;\n  if (registration) post(registration);");
    return replace(source,'globalThis.__btPump = () => (lastPump = Date.now(), queue.length)',
        `let registration;
function pumpReady(reconnect) {
  lastPump = Date.now();
  if (reconnect && TOP && registration && registration.data.url === location.origin && queue[0] !== registration) {
    const index = queue.indexOf(registration);
    if (index > 0) queue.splice(index,1);
    queue.unshift(registration);
  }
  return queue.length;
}
globalThis.__btPump = reconnect => pumpReady(reconnect)`);
};

exports.main = source => {
    source = adapterChanges(source);
    const swap = (from,to) => {source=replace(source,from,to);};
    swap('function block(e, preserveDefault = false) {','function block(e, preserveDefault = false) {\n    if (editingField(e)) return;');
    swap('function lockUnready(e) {','function lockUnready(e) {\n    if (editingField(e)) return;');
    swap("if (e.key === 'Enter' && chinese(popupEditorAt(e.target)))", "if (e.key === 'Enter' && !editingField(e) && chinese(popupEditorAt(e.target)))");
    swap('const chinese = el => !!el && forbidden.test(adapter.text(el)) && !yueApproved(el);',
        draftConflict + '\nconst chinese = el => !!el && (draftConflict(el) || (forbidden.test(adapter.text(el)) && !yueApproved(el)));');
    swap('adapter.route(button)?.editor !== editor || !chinese(editor)',
         'adapter.route(button)?.editor !== editor || draftConflict(editor) || !chinese(editor)');
    source=section(source,'function manualRecipient(editor) {','function manualContext(editor, button)',String(manualRecipient));
    source=section(source,"    if (!window.confirm('仅发送这一条中文原文？","const forbidden =",
        "    e.preventDefault();\n},true);");
    swap('let pendingSubmission = null;', '');
    swap('if (!button || pendingSubmission) return;', 'if (!button) return;');
    source=section(source,'function translate(el, gesture)', '// A candidate', '');
    const key = "window.addEventListener('keydown', e => {\n    if (e.key !== 'Enter') return;\n    const el = adapter.editorAt(e.target);";
    source=section(source,key,'const POPUP_HOSTS =',guardExtraEvents+"\nfor (const type of ['keydown','keypress','keyup','beforeinput','pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click','submit']) window.addEventListener(type,guardExtraEvents,{capture:true,passive:false});");
    for (const anchor of ['if (!el || el.closest(\'[data-tr-owned]\') || el.disabled','if (!el || adapter.owned(el) || el.disabled']) {
        source=source.replaceAll(anchor,anchor.replace('if (!el ||','if (!el || nonChat(el) || waContactControl(el) ||'));
    }
    swap('if (adapter.owned(target) || translatorReady()', 'if (nonChat(target) || waContactControl(target) || adapter.owned(target) || translatorReady()');
    swap('if (!b || adapter.owned(b)) return;', 'if (!b || nonChat(b) || waContactControl(b) || adapter.owned(b)) return;');
    swap('if (acceptedEvents.has(e) || (!adapter.active() && !popupSurface()) || !e.target?.querySelectorAll) return;',
        'if (acceptedEvents.has(e) || nonChat(e.target) || waContactControl(e.target) || (!adapter.active() && !popupSurface()) || !e.target?.querySelectorAll) return;');
    swap('if (!b || adapter.owned(b) || b.closest(', 'if (!b || nonChat(b) || waContactControl(b) || adapter.owned(b) || b.closest(');
    swap('if (labels && FB_NOT_SEND.test(labels)) return null;',
        "if (labels && FB_NOT_SEND.test(labels) && !scSendLike(b) && !/^(reply|回复|回覆)$/i.test(labels.trim())) return null;");
    swap('if (list.length) return list.some(fbChinese) ? b : null;',
        "if (list.length) return list.some(el=>(el.closest('footer,[class*=composer i],[data-testid*=compose]') && adapter.text(el)) || fbChinese(el)) ? b : null;");
    return source;
};

exports.lock = source => {
    source=replace(source,"    'use strict';",`    'use strict';
    if(globalThis.__btEarlySendLock)return;
    globalThis.__btEarlySendLock=true;`);
    source=replace(source,"if (document.querySelector('input[type=\"password\"]')) return false;",
        "if (document.querySelector('input[type=\"password\"]') && !target?.closest?.('footer,[data-testid*=compose],[class*=composer i]')) return false;");
    source=replace(source,"if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main');",
        "if (host === 'web.whatsapp.com') return !!document.querySelector('#side,#pane-side,#main,footer [contenteditable],[data-testid*=compose],[data-testid*=caption]');");
    source=source.replaceAll('[role="dialog"] [role="textbox"],[role="dialog"] footer','[role="dialog"] [role="textbox"],[role="dialog"] footer,footer[role="dialog"],[role=dialog] [aria-label*="message" i]');
    source=replace(source,'function chatPage(target)',editing+nonChat+'\n'+unknownSend+'\nfunction chatPage(target)');
    source=replace(source,'function risky(e, target) {','function risky(e, target) {\n        if (unknownSend(target)) return true;');
    source=replace(source,'if (!chatPage(target) || waContactControl(target)) return;',
        "if (!chatPage(target) || nonChat(target) || waContactControl(target) || editingField(e)) return;");
    source=replace(source,"document.getElementById('bt-input-lock-status')?.remove();",
        "document.getElementById('bt-input-lock-status')?.remove();\n            globalThis.__btSendGate(e);");
    source=replace(source,"            globalThis.__btSendGate(e);\n            return;",
        "            try { globalThis.__btSendGate(e); return; } catch { /* fall through to the independent lock */ }");
    source=replace(source,"if (hostOk && ready('bt-strict-send-guard-ready')", "if (hostOk && globalThis.__btSendGate && ready('bt-strict-send-guard-ready')");
    source=replace(source,"if (e.type === 'submit') return true;",
        "if (e.type === 'submit') return [...target.querySelectorAll('textarea,[contenteditable],[role=textbox],input[type=text]')].some(n=>!nonChat(n)&&!waContactControl(n));");
    source=replace(source,"if (e.type.startsWith('key') && e.key !== 'Enter' && e.key !== ' ' && e.key?.length !== 1) return;",
        "if (e.type.startsWith('key') && e.key !== 'Enter' && e.code!=='Enter' && e.code!=='NumpadEnter' && e.key !== ' ') return;");
    source=replace(source,"if (/^(?:pointer|mouse|touch|click)/.test(e.type)) return sendLike(target);",
        `if (/^(?:pointer|mouse|touch|click)/.test(e.type)) {
            const button=target.closest?.('button,[role=button],input[type=submit]');
            return sendLike(target) || !!button?.closest('footer,[data-testid*=compose],[data-testid*=caption],[class*=composer i]') &&
                !/emoji|表情|attach|附件|cancel|取消|close|关闭|更多|menu/i.test([button.ariaLabel,button.title,button.textContent].join(' '));
        }`);
    source=replace(source,"if (e.type.startsWith('key')) return e.key === 'Enter' && !(e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) &&",
        "if (e.type.startsWith('key') && sendLike(target)) return true;\n        if (e.type==='beforeinput' && /^insert(Paragraph|LineBreak)$/.test(e.inputType) || e.type.startsWith('key') && e.key!==' ') return");
    return source;
};
const {addresses,entityDifference}=require('./translation-entities.cjs');
// These functions are installed in the private world. No DOM flag, custom
// event or language setting can create a send ticket.
function installSendGate() {
    let sequence = 0, verifying = false, held = null, lastEnter = -Infinity;
    let ime = null, committed = null, imeUntil = 0;
    const raw = el => readSendEditor(el,'visible') ?? el.value ?? el.innerText;
    const exact = (el, text) => readSendEditor(el,'visible') === text;
    function cancel(reason) {
        sequence++;
        clearTimeout(held?.timer);
        held = approved = translated = null;
        cancelConfirm();
        if (reason) notify(reason);
    }
    function usable(s) {
        return !!s && s.verified && valid(s) && exact(s.el,s.text) && strictGuardReady() &&
            !document.hidden && !offline() && !composing && !ime && !writing && !outgoing;
    }
    async function verify(el,text,language,stage='write',final) {
        // Keep both local checks mandatory. A failed first read still needs
        // the independent host read so it can classify a hidden node.
        const matched=exact(el,text);
        const tag = crypto.randomUUID();
        el.setAttribute('data-bt-read',tag);
        try {
            const decision = await globalThis.__btRuntime.host('verifyDraft',{tag,text,language,stage},2200);
            if (final && (globalThis.__sdGate || snapEnter(el,composerAdapter)))
                final.check=()=>!el.dispatchEvent(new Event('bt-recheck-'+tag,{cancelable:true}));
            return matched && (decision==='ok'||decision==='review') && el.dataset.btRead===tag && exact(el,text);
        } finally {
            if (el.dataset.btRead===tag) el.removeAttribute('data-bt-read');
        }
    }
    // A null adapter result can also mean disabled or ambiguous controls.
    function enterOnly(el) {
        if (!globalThis.__sdGate) return snapEnter(el,composerAdapter);
        if (!el.matches(globalThis.__sdGate.field) ||
            el.closest('[role=dialog],dialog,.module-Modal') || document.activeElement!==el || buttonFor(el)) return false;
        const area=el.closest('.CompositionArea') || el.closest('[data-testid="CompositionInput"]');
        return !area.querySelector('.CompositionArea__button-edit,.CompositionArea__button-send') &&
            ![...area.querySelectorAll('button,[role=button],input[type=submit]')].some(b=>
                composerAdapter.sendButton(b) || /send|发送|傳送|送信|enviar/i.test([b.ariaLabel,b.title,b.className,b.dataset.testid,b.textContent].join(' ')));
    }
    function ticketMatches(button) {
        const t = approved;
        return !!t && t.button === button && t.until >= performance.now() && t.seq === sequence &&
            usable(t.state) && buttonFor(t.state.el) === button &&
            (t.manual || translated === t.state && !leakBlocked(t.state.text));
    }
    const accepted = new WeakSet();
    // A DOM event cannot carry a KeyboardEvent reference across isolated
    // worlds. Only acknowledge MAIN during that exact event's capture phase.
    document.addEventListener('bt-final-enter',e=>{
        const event=approved?.captured;
        if (!event || event.eventPhase!==Event.CAPTURING_PHASE || event.currentTarget!==window ||
            event.target!==e.target || !accepted.has(event) || !ticketMatches(null) ||
            !snapEnter(e.target,composerAdapter)) return;
        approved.captured=null;
        e.preventDefault();
    },true);
    // MAIN rechecks the DOM and any readable model in the same task as click.
    for (const kind of ['click','submit']) document.addEventListener('bt-final-'+kind, e=>{
        if (!approved || approved[kind+'Checked'] || !ticketMatches(e.target)) return;
        approved[kind+'Checked'] = true;
        e.preventDefault();
    },true);
    async function release(el, button, manual=false) {
        const state = manual ? {...snapshot(el),verified:true} : translated;
        const seq = sequence;
        let identity;
        try { identity=JSON.parse(state.mark); }
        catch { return cancel('无法识别当前会话，未发送'); }
        if (!Array.isArray(identity)) return cancel('无法识别当前会话，未发送');
        if (button ? button!==buttonFor(el) : !enterOnly(el)) return siteChanged({why:'button',host:location.hostname});
        if (verifying || held || !usable(state) || state.el!==el || needsReview()) return cancel('草稿或保护状态已改变，未发送');
        verifying=true;
        try {
            if (manual) {
                if (globalThis.__sdGate) {
                    if (!el.matches(globalThis.__sdGate.field) || el.closest('.CompositionArea')?.querySelector('.module-quote,[class*="Attachment"]'))
                        return notify('手动确认仅支持无附件和引用的纯文字消息');
                } else {
                    manualDraft={button,snapshot:state};
                    try {
                        if (el.dispatchEvent(new Event('bt-review-single-body',{bubbles:true,cancelable:true}))) return;
                    } finally { manualDraft=null; }
                }
                // Confirmation belongs to the private world. A page listener
                // cancelling a custom event cannot replace this user action.
                if (!window.confirm('仅发送这一条中文原文？\n收件人：'+manualRecipient(el,identity)+'\n\n'+state.text)) return;
            }
            const diff=entityDifference((manual ? translated : state)?.original,state.text);
            if(diff && !window.confirm(diff+'\n确认按当前内容发送？'))return;
            const final={};
            if (sequence!==seq || !usable(state) || !await verify(el,state.text,cfg.lang,manual?'confirmed':'send',final) ||
                sequence!==seq || !usable(state) || (button ? button!==buttonFor(el) || button.disabled : !enterOnly(el)) ||
                manual && (hanPending || (cfg.lang==='zh-CN' ? !usable(translated) : !hanConfirm)) ||
                !manual && (translated!==state || leakBlocked(state.text)) || final.check && !final.check()) {
                return cancel('输入框、编辑器草稿、会话或保护状态不一致，未发送');
            }
            if (button) {
                const rect=button.getBoundingClientRect();
                const left=Math.max(0,rect.left),right=Math.min(innerWidth,rect.right);
                const top=Math.max(0,rect.top),bottom=Math.min(innerHeight,rect.bottom);
                const hit=right>left && bottom>top && document.elementFromPoint((left+right)/2,(top+bottom)/2);
                if (!hit || !button.contains(hit))return notify('发送按钮被遮挡，请先关闭浮层或滚动到按钮后再发送');
            }
            const options={bubbles:true,cancelable:true,composed:true};
            const event=button ? new MouseEvent('click',options) :
                new KeyboardEvent('keydown',{...options,key:'Enter',code:'Enter',keyCode:13,which:13});
            approved={state,button,manual,seq,[button?'click':'enter']:event,until:performance.now()+300};
            try { (button || el).dispatchEvent(event); }
            finally {
                approved=null; translated=null; cancelConfirm();
                clearPreview();
                watchSentEcho(el,state.text);
            }
        } catch { cancel('指挥舱未确认编辑器草稿，已停止发送。请检查连接或刷新页面。'); }
        finally { verifying=false; }
    }
    function act(el, b) {
        if (!strictGuardReady()) return notify(guardUnavailable);
        if (offline()) return notify(OFFLINE_MSG);
        if (sync(el)!==el) return cancel('会话已变化，未发送');
        changed();
        if (composing || ime || writing || outgoing || verifying) return cancel('输入或翻译尚未完成，已停止发送');
        if (needsReview()) return notify('请先核对译文');
        if (translated?.verified && !usable(translated)) {
            const retry=translated.edited && !b;
            cancel();
            if (!retry) return notify('草稿、引用或会话已改变，请重新翻译');
        }
        if (b && leaksChinese(raw(el)) && !yueDraftOk(raw(el)) &&
            (cfg.lang==='zh-CN' ? usable(translated) : hanConfirm)) return void release(el,b,true);
        if (cfg.draft==='off') return notify('请先开启输入翻译通道，未发送');
        if (!usable(translated)) {
            if (cfg.sendMode==='shortcut') return notify('请先按 '+(cfg.translateShortcut||'F8')+' 翻译');
            if (b) return notify('请先按回车翻译，再核对发送');
            return void translateDraft(el, cfg.sendMode==='direct');
        }
        if (leakBlocked(raw(el))) return notify('本条含中文，须点击发送并确认');
        if (cfg.sendMode==='strict' && (!pending || !valid(pending))) return askConfirm();
        void release(el,b||buttonFor(el));
    }
    function capture(e) {
        const target=e.composedPath?.()[0]||e.target;
        if (own(target) || waContactControl(target) || !composerAdapter.active()) return false;
        const key=e.type.startsWith('key'), paragraph=e.type==='beforeinput';
        if (paragraph && !/^insert(Paragraph|LineBreak)$/.test(e.inputType)) return false;
        const enter=e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter';
        if (key && !enter && e.key!==' ') return false;
        const field=(key||paragraph) && composerAdapter.editorAt(target);
        if (field && key && !enter) return false;
        const submit=e.type==='submit';
        const route=!field && composerAdapter.route(submit?e.submitter:target);
        const fields=field?[field]:submit?editors().filter(el=>target.contains(el)):route?.editors||[];
        if (!fields.length) return false;
        const el=fields[0], button=route?.button;
        if (approved?.enter===e && target===approved.state.el && field===target &&
            ticketMatches(null) && enterOnly(field)) {
            approved.enter=null;
            if (!globalThis.__sdGate) { approved.captured=e; accepted.add(e); }
            return 'approved-enter';
        }
        if (approved && button && ticketMatches(button)) {
            if (e===approved.click && !approved.clicked && route.editor===el) {
                approved.clicked=true; accepted.add(e); return true;
            }
            if (submit && approved.clicked && !approved.submitted && e.target===button.form &&
                fields.length===1 && el===approved.state.el) {
                approved.submitted=true; accepted.add(e); return true;
            }
        }
        if (field && editingGesture(e)) return true;
        if (ime===el) { stop(e); return true; }
        if (key && field && e.type==='keyup') {
            stop(e);
            if (held?.el===el && e.isTrusted) {
                const prev=held;
                clearTimeout(prev.timer); held=null;
                if (performance.now()-lastEnter>=450) cancel('长按回车已取消发送，草稿已保留');
                else if (prev.next) {
                    // Do not mint a ticket until a potential second Enter has
                    // had a chance to cancel this press, even on a fast host.
                    const reviewed=translated;
                    setTimeout(()=>{
                        if (prev.seq===sequence && reviewed===translated && !held &&
                            document.activeElement===el && valid(prev.snapshot)) prev.next();
                    },250);
                }
            }
            return true;
        }
        if (!field && !submit && e.type!=='click' || field && e.type!=='keydown') { stop(e);return true; }
        if (!field && !submit && !raw(el) && fields.length===1 && !el.textContent &&
            el.closest('[role=dialog],[data-testid*="caption"],[data-testid*="media-preview"]') &&
            !el.matches('[data-lexical-editor],.ql-editor')) return false;
        stop(e);
        if (submit) return true;
        if (fields.length!==1 || !field && route?.kind!=='text') {cancel('无法确认唯一输入框，已阻止发送');return true;}
        if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !field && e.detail!==1) return true;
        const justCommitted=el===committed && performance.now()<imeUntil;
        if (justCommitted && !field) {cancel('刚完成选字，请核对后再发送');return true;}
        if (e.repeat || held || verifying || outgoing || writing || field && performance.now()-lastEnter<250) {
            cancel('连续操作已取消发送，草稿已保留');return true;
        }
        if (!field) {act(el,button);return true;}
        lastEnter=performance.now();
        if (!raw(el)) return true;
        if (translated?.edited && !valid(translated)) cancel();
        if (cfg.sendMode==='shortcut') {
            if (draftChord(e)===(cfg.translateShortcut||'F8') && cfg.draft!=='off' && strictGuardReady()) {
                sync(el); void translateDraft(el,false);
            } else notify('快捷键模式：请按 '+(cfg.translateShortcut||'F8')+' 翻译，核对后点击发送');
            return true;
        }
        sync(el);
        const before=snapshot(el);
        held={el,seq:sequence,snapshot:before,next:translated?.verified?()=>act(el):null,
            timer:setTimeout(()=>cancel('长按回车已取消发送，草稿已保留'),450)};
        if (justCommitted) {
            held.next=null;
            if(cfg.draft==='off')notify('请先开启输入翻译通道，未发送');
            else void translateDraft(el,false);
        } else if (!held.next) act(el);
        return true;
    }
    globalThis.__btSendGate=capture;
    window.addEventListener('compositionstart',e=>{
        const el=composerAdapter.editorAt(e.target);
        if(el){ime=el;cancel();}
    },true);
    window.addEventListener('compositionend',e=>{
        ime=null;committed=composerAdapter.editorAt(e.target);imeUntil=performance.now()+100;
    },true);
    window.addEventListener('focusout',e=>{if(ime===e.target)ime=null;if(held?.el===e.target)cancel();},true);
    // A trusted edit can retain the translation history, never a send
    // ticket. Capture the verified draft before the browser changes it.
    let edit;
    function beginEdit(e) {
        if (e.type==='keydown' && !['Backspace','Delete'].includes(e.key)) return;
        const s=translated;
        if (!s?.verified || cfg.sendMode==='shortcut' || !s.el.contains(e.target) ||
            e.type==='keydown' && !s.el.isContentEditable ||
            !e.isTrusted || e.isComposing || e.keyCode===229 || verifying || held || approved ||
            document.activeElement!==s.el || leaksChinese(s.text) || !valid(s) || needsReview() ||
            !strictGuardReady() || document.hidden || offline() || composing || ime || writing || outgoing) return;
        if (e.type==='beforeinput' && !/^(insertText|insertReplacementText|insertFromPaste|insertLineBreak|delete\w+)$/.test(e.inputType)) return;
        const action=edit={s,e};
        // Lexical and Draft can cancel native deletion and commit their
        // own DOM mutation without an input event. Limit observation to
        // this gesture, and never treat a later page rewrite as an edit.
        if (s.el.isContentEditable) {
            const observer=new MutationObserver(()=>{
                if (edit===action && e.defaultPrevented && readSendEditor(s.el,'raw')!==s.raw) finishEdit(action);
            });
            observer.observe(s.el,{subtree:true,childList:true,characterData:true});
            action.observer=observer;
        }
        setTimeout(()=>{
            action.observer?.disconnect();
            if (edit===action) edit=null;
        },0);
    }
    function finishEdit(action) {
        edit=null;
        action?.observer?.disconnect();
        const s=action?.s;
        const retain=s && s===translated && s.el===editor && s.epoch===epoch && s.rev===editRev &&
            s.config===configRev && s.mark===stamp(editor) && s.safe() && cfg.sendMode!=='shortcut' &&
            !held && !verifying && !approved && !composing && !ime && !writing && !outgoing && !document.hidden;
        cancel();
        if (!retain) return;
        changed();
        const text=value(editor);
        // A space between words may temporarily be trailing whitespace.
        // Bind the raw draft here. Sending still requires exact() in usable().
        const current=readSendEditor(editor,'raw');
        if (current!=null && text && !leaksChinese(current) && !leaksChinese(text))
            translated={...s,text,raw:current,rev:editRev,edited:true};
    }
    window.addEventListener('keydown',beginEdit,true);
    window.addEventListener('beforeinput',beginEdit,true);
    window.addEventListener('input',e=>{
        if (!writing && !e.__btTypingOnly && editor?.contains(e.target))
            finishEdit(e.isTrusted && !e.isComposing && edit?.e.type==='beforeinput' ? edit : null);
    },true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
    return {act,verify,accepted,capture,revision:()=>sequence};
}
exports.translator = source => {
    source = adapterChanges(source);
    const swap = (from,to) => { source=replace(source,from,to); };
    swap("const host=el.closest('#main');", `const dialog=el.closest('[role=dialog]');
        const host=el.closest('#main') || (dialog && document.querySelectorAll('#main').length===1 && document.querySelector('#main'));`);
    swap('if(!id&&wid)id=wid[1];',`if(!id&&wid)id=wid[1];
        if (dialog && !el.closest('#main')) {
            const recipient=dialog.dataset.chatId||dialog.dataset.conversationId;
            if (!id || recipient!==id) return 'wa:pending';
        }`);
    swap('const title = WA ? header?.querySelector(\'span[title]\')?.getAttribute(\'title\') : \'\';',
        "const title=header?.querySelector('[title],h1,h2,[role=heading]')?.getAttribute('title')||header?.querySelector('h1,h2,[role=heading]')?.textContent||'';");
    swap("const manual=correctionFor(cfg.workbench,{scope:webChatKey(),lane:'draft',source:s.text,to:cfg.lang,variant:memoryVariant});",
         "clearPreview();");
    swap("job = request(s.text, cfg.lang, 'draft', cfg.lang==='zh-CN', contextMessages, null, {manual:true});",
         "job = request(s.text, cfg.lang, 'draft', true, contextMessages, null, {manual:true});");
    swap('if (!manual && isAIProvider(cfg.draft) && suspicious(result))', 'if (isAIProvider(cfg.draft) && suspicious(result))');
    swap('if (isRefusal(result, s.text)&&!manual)', 'if (isRefusal(result, s.text))');
    swap('if (!hanOk(result) && leaksChinese(result)) {',
         `let decision;
            try {
                decision = await globalThis.__btRuntime.host('checkDraft',{text:result,language:cfg.lang},3500);
            } catch { return notify('指挥舱没有确认发送保护状态，原文已保留，未发送'); }
            if (outgoing !== job || !valid(s) || composing || document.hidden) return;
            if (decision !== 'ok' && decision !== 'review' || !hanOk(result) && leaksChinese(result)) {`);
    swap('observed = value(el); editRev++; translated = snapshot(el);',
         'observed = value(el); editRev++; translated = {...snapshot(el),verified:true,original:originalText}; const difference=entityDifference(originalText,result);');
    // A language setting is not evidence that a provider translated the text.
    // A Chinese echo, or one followed by a kana suffix, must never auto-send.
    swap("else if (cfg.lang==='zh-CN') notify('中文已通过翻译通道，请核对后再次发送');",
         "else if (difference) notify(difference); else if (decision==='review' || cfg.lang==='zh-CN' || leaksChinese(result)) notify('请核对输入框中的译文，确认无误后再发送');");
    swap("const hanTarget = () => cfg.lang === 'zh-CN' ||", "const hanTarget = () =>");
    swap("const value = el => clean(el ? ('value' in el ? el.value : el.innerText || el.textContent) : '');",
         "const value = el => clean(readSendEditor(el,'visible') ?? el?.value ?? el?.innerText ?? '');");
    swap('mark: stamp(el), text: value(el), config: configRev','mark: stamp(el), url: location.href, raw: el && readSendEditor(el,"raw"), text: value(el), config: configRev');
    swap('s.config === configRev && s.text === value(s.el);','s.config === configRev && s.url === location.href && s.text === value(s.el) && s.raw === readSendEditor(s.el,"raw");');
    swap('return hanTarget() && !!translated', 'return hanTarget() && !!translated?.verified');
    swap('const originalText = value(el);','const sendRevision=gate.revision(); translated=null; const originalText = value(el);');
    swap('if (outgoing !== job || !valid(s) || composing || document.hidden) return;',
        'if (gate.revision()!==sendRevision || outgoing !== job || !valid(s) || composing || document.hidden) return;');
    source=section(source,'            // R54：写入步骤','            observed = value(el); editRev++; translated = {...snapshot(el)', `
            if (!currentChat() || composing || gate.revision()!==sendRevision) return;
            if (writeError || !ok || !await gate.verify(el,result,cfg.lang))
                throw Error('无法确认编辑器真实草稿，已阻止发送');
            if (!currentChat() || composing || gate.revision()!==sendRevision || document.hidden ||
                readSendEditor(el,'visible')!==result) return;`);
    source=section(source,'    function manualMatches(button)',"    document.addEventListener('bt-verify-manual-intent'",`
    function manualMatches(button) {
        return manualDraft && manualDraft.button===button && strictGuardReady() &&
            valid(manualDraft.snapshot) && buttonFor(manualDraft.snapshot.el)===button;
    }`);
    source=section(source,'    function act(el, b) {','    // ===== UI 5.12',manualRecipient+'\n'+entityDifference+'\n'+installSendGate+'\n    const gate=installSendGate(), act=gate.act;');
    source=section(source,'    // 回车直发（只用于','    // After a send','');
    source=section(source,'    // BT_SEND_TRANSLATE_FIX_V2','function waContactControl(target)', '');
    source=section(source,'        // 输入法组词时不阻断','        // Unknown buttons and non-text media',`
        if (gate.accepted.delete(e)) return;
        if (composerAdapter.editorAt(e.target) && !editingGesture(e)) stop(e);
    },true);
    window.addEventListener('click',e=>{
        if (own(e.target) || gate.accepted.has(e)) return;
        const node=asElement(e.target);
        const route = composerAdapter.route(node);
        if (route?.editors.some(el=>value(el))) return stop(e);`);
    source=section(source,"    window.addEventListener('submit', e => {","    document.addEventListener('focusin', e => { if (!own(e.target)) sync(e.target);",`
    window.addEventListener('submit',e=>{
        if (!gate.accepted.has(e) && editors().some(el=>e.target.contains(el)&&value(el))) stop(e);
    },true);`);
    swap("if (waContactControl(e.target)) return;\n        if (own(e.target)) return;",
        "if (waContactControl(e.target) || nonChat(e.target) || editingField(e)) return;\n        if (own(e.target)) return;");
    swap('放中文：含中文的消息发送前单独确认，确认后发原文。','放中文：回车仍先翻译。点击发送并确认后才发中文原文。');
    swap('含中文的消息发送前会单独确认，确认后直接发原文。','回车仍先翻译。点击发送并确认后才发中文原文。');
    swap('Enter 把中文翻成外文写进输入框，核对后再按 Enter 发送','Enter 先翻译输入框中的文字，核对后再按 Enter 发送');
    return source;
};

// Signal Web already requires a single-use server token for the exact body
// and recipient. Invalidate the UI approval while that request is in flight.
exports.signalWeb = source => {
    const swap = (from,to) => { source=replace(source,from,to); };
    // Focus and visibility changes can start overlapping status reads. An
    // older HTTP completion must not supersede a newer SSE status or retry.
    swap('function loadStatus() {',`let statusRevision=0;
function loadStatus() {
  const revision=++statusRevision;`);
    swap('function setStatus(status,desktop) {','function setStatus(status,desktop) {\n  statusRevision++;');
    swap('liveSync492?liveSync492.receive(s):setStatus(s.status,s.desktop);',
        'if(revision===statusRevision)liveSync492?liveSync492.receive(s):setStatus(s.status,s.desktop);');
    swap("}).catch(() => setStatus('disconnected'));",
        "}).catch(() => {if(revision===statusRevision)setStatus('disconnected');});");
    source=source.replaceAll('state.replyTo = ', 'state.replyRevision=(state.replyRevision||0)+1; state.replyTo = ');
    swap('if (!event.isTrusted || reviewingManual ||',
         `if (event.type!=='click' || event.detail!==1 || !event.isTrusted || event.repeat || event.isComposing || event.keyCode===229 ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.detail>1 ||
      document.hidden || reviewingManual ||`);
    swap('const current = () => version === openToken && state.activeId === id && input.value === raw',
         'const revision=state.replyRevision; const current = () => revision===state.replyRevision && !document.hidden && input.isConnected && version === openToken && state.activeId === id && input.value === raw');
    swap("input.addEventListener('input',invalidate);",
         `input.addEventListener('input',invalidate);
  input.addEventListener('compositionstart',invalidate);
  document.addEventListener('visibilitychange',invalidate);`);
    swap("finally { reviewingManual = false; input.removeEventListener('input',invalidate); }",
         `finally {
    reviewingManual = false;
    input.removeEventListener('input',invalidate);
    input.removeEventListener('compositionstart',invalidate);
    document.removeEventListener('visibilitychange',invalidate);
  }`);
    swap('let reviewingManual = false;',`let reviewingManual = false;
function sendBridgeReady() {
  const live=liveSync492?.snapshot();
  return typingReady && live?.transport==='open' && live.status==='ready' && live.desktop==='online';
}`);
    swap('!typingReady || !requireSendTarget()', '!sendBridgeReady() || !requireSendTarget()');
    swap('!state.sending && typingReady &&', '!state.sending && sendBridgeReady() &&');
    swap('!state.pendingAttachments.length && typingReady && workspaceTools?.manualReady?.()', '!state.pendingAttachments.length && sendBridgeReady() && workspaceTools?.manualReady?.()');
    swap('if(!requireSendTarget()||state.sending||workspaceTools?.reviewGuard?.()', "if(!sendBridgeReady()||!workspaceTools)return toast('发送保护未就绪，已阻止发送',true);if(!requireSendTarget()||state.sending||workspaceTools?.reviewGuard?.()");
    swap('openMediaPicker({api,toast,initialQuery,captionText:', 'openMediaPicker({api,toast,initialQuery,protectCaption:workspaceTools?.protectCaption,captionText:');
    swap('const doSend = () => {',`const approve=workspaceTools?.protectCaption(caption,[sendBtn]);
    const doSend = event => {
      if(!approve?.(event))return;`);
    swap('installWorkspaceTools({state, api, toast, reloadThread:', 'installWorkspaceTools({state, api, toast, sendPressed:handleSendGesture, reloadThread:');
    swap('if (event.isTrusted && workspaceTools?.chineseAllowed?.()', `if (!sendBridgeReady() || !workspaceTools?.authorize) return toast('发送保护尚未就绪或连接已断开，草稿已保留',true);
  if (event.type==='click' && event.isTrusted && workspaceTools?.chineseAllowed?.()`);
    swap('  return sendMessage();\n}', '  if (workspaceTools.authorize(event)) return sendMessage();\n}');
    swap('workspaceTools?.beforeSend() || blockChinese', '!sendBridgeReady() || !workspaceTools || workspaceTools.beforeSend() || blockChinese');
    return source;
};

// Compare the native draft and caption with the values used by the send handler.
function signalValueMatches(field) {
    try {
        const proto=field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        return Object.getOwnPropertyDescriptor(proto,'value').get.call(field)===field.value;
    } catch { return false; }
}
function signalEdits(field,current,reset,adopt) {
    let editing;
    field.addEventListener('beforeinput',e=>{
        editing=null;
        if (!e.isTrusted || e.isComposing || shortcutEnabled() || document.activeElement!==field ||
            !/^(insertText|insertReplacementText|insertFromPaste|insertLineBreak|delete\w+)$/.test(e.inputType))return;
        const s=current();
        if (!s || s.rev!==configRev || !s.safe() || !signalValueMatches(field) ||
            field===input && needsReview() || chineseProblem(field.value))return;
        const action=editing={s};
        setTimeout(()=>{if(editing===action)editing=null;},0);
    },true);
    field.addEventListener('input',e=>{
        const s=editing?.s;
        editing=null;
        if(applyingDraft && field===input)return;
        const keep=s && e.isTrusted && !e.isComposing && !shortcutEnabled() && s===current() &&
            s.rev===configRev && s.safe(field.value) && field.value.trim() &&
            !chineseProblem(field.value) && signalValueMatches(field);
        reset();
        if(keep)adopt({...s,text:field.value,safe:signalScope(state,field)});
    },true);
}
function signalInputGate() {
    let held, last=-Infinity, permit=null;
    function invalidate() {
        confirmed=permit=null;
        clearTimeout(held?.timer);
        held=null;
        draftRequest++;
        busy=false;
    }
    function verified() {
        return !!confirmed?.safe && signalValueMatches(input) && confirmed.safe() && confirmed.rev===configRev && isSameDraft(confirmed,snap());
    }
    function blocked() {
        return !input.isConnected || state.threadLoading || !state.activeId || state.sending || document.hidden ||
            productivity.isOpen() || composing || Date.now()<imeUntil || busy;
    }
    function beforeSend(){
        const once=permit;
        permit=null;
        if(!once || blocked() || once.until<Date.now() || !once.safe() || !signalValueMatches(input)) return true;
        if(!input.value) return false;
        if(!verified() || confirmed!==once.result || chineseProblem(input.value))return true;
        confirmed=null;
        return false;
    }
    function authorize(event) {
        if(!event.isTrusted || event.repeat || !['keydown','click'].includes(event.type) ||
            event.type==='click' && event.detail!==1 || blocked() || held || reviewGuard())return false;
        if(input.value && !verified()){
            draftStatus.textContent='请先'+(shortcutEnabled()?'按翻译快捷键':'按回车')+'翻译，再核对发送';
            return false;
        }
        if(chineseProblem(input.value)){draftStatus.textContent='含中文，请点击发送并单独确认';return false;}
        const diff=entityDifference(confirmed?.original,input.value);
        if(diff && (!window.confirm(diff+'\n确认按当前内容发送？') || !verified() || blocked()))return false;
        permit={result:confirmed,safe:signalScope(state,input),until:Date.now()+300};
        return true;
    }
    signalEdits(input,()=>!held && !permit && !blocked() && confirmed?.safe && confirmed.id===state.activeId &&
        confirmed.epoch===snap().epoch ? confirmed : null,invalidate,s=>{confirmed=s;});
    input.addEventListener('compositionstart',invalidate,true);
    input.addEventListener('blur',()=>{if(held)invalidate();},true);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)invalidate();});
    input.addEventListener('keydown',e=>{
        if(e.key!=='Enter' && e.code!=='NumpadEnter' && e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        if(composing)return;
        e.preventDefault();
        if(!e.isTrusted||e.altKey||e.metaKey||e.ctrlKey)return;
        if(e.repeat||held||busy||Date.now()-last<250){
            invalidate();draftStatus.textContent='连续操作已取消发送，草稿已保留';return;
        }
        if(!signalValueMatches(input)){
            invalidate();draftStatus.textContent='输入框与实际草稿不一致，未发送';return;
        }
        if(Date.now()<imeUntil){
            const safe=signalScope(state,input), ticket=++draftRequest;
            last=Date.now();
            setTimeout(()=>{
                if(ticket===draftRequest && safe() && !blocked() && cfg.draft!=='off' && chineseProblem(input.value))
                    void translateDraft();
            },imeUntil-Date.now()+1);
            return;
        }
        if(blocked())return;
        last=Date.now();
        const send=verified()||!input.value;
        const press={event:e,send,safe:signalScope(state,input)};
        held=press;
        press.timer=setTimeout(()=>{invalidate();draftStatus.textContent='长按回车已取消发送';},450);
        if(send)return;
        if(cfg.draft==='off')draftStatus.textContent='请开启输入翻译通道，未发送';
        else void translateDraft();
    },true);
    for(const type of ['keypress','keyup','beforeinput'])input.addEventListener(type,e=>{
        if(type==='beforeinput'?!/^insert(Paragraph|LineBreak)$/.test(e.inputType):
            e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if(type!=='keyup'||!e.isTrusted||!held)return;
        const press=held;
        clearTimeout(press.timer);held=null;
        if(press.send&&press.safe()&&!blocked()&&Date.now()-last<450){
            const ticket=draftRequest, reviewed=confirmed;
            setTimeout(()=>{
                if(ticket===draftRequest && reviewed===confirmed && !held && press.safe() &&
                    document.activeElement===input && !blocked())sendPressed(press.event);
            },250);
        }
    },true);
    const button=document.querySelector('#sendBtn');
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','keydown','keypress','keyup']){
        button?.addEventListener(type,e=>{
            if(type.startsWith('key')&&!['Enter',' '].includes(e.key))return;
            e.stopImmediatePropagation();
            if(type.startsWith('key'))e.preventDefault();
        },true);
    }
    input.closest('form')?.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();},true);
    return {beforeSend,authorize,verified,manualReady:()=>!held&&!blocked()};
}

exports.signalTools=source=>{
    const swap=(from,to)=>{source=replace(source,from,to);};
    swap('installWorkspaceTools({state,api,toast,reloadThread})','installWorkspaceTools({state,api,toast,reloadThread,sendPressed})');
    swap("enabled=v==='shortcut';remember();paint();","enabled=v==='shortcut';configRev++;confirmed=null;remember();paint();");
    swap('return ()=>enabled;','return Object.assign(()=>enabled,{chord:()=>chord});');
    swap('let draftRequest=0;','let draftRequest=0;let applyingDraft=false;');
    swap('if(!s.text.trim())return;busy=true;', 'if(!s.text.trim())return;confirmed=null;busy=true;');
    swap("lane:'draft',force:cfg.lang==='zh-CN'","lane:'draft',force:true");
    swap('writeDraft(out);undo=',String.raw`
        applyingDraft=true;
        try{writeDraft(out);}finally{applyingDraft=false;}
        const safe=signalScope(state,input);
        if(input.value!==out||!signalValueMatches(input)||!canWrite(out))return;
        await Promise.resolve();
        if(ticket!==draftRequest||!safe()||rev!==configRev||composing||input.value!==out||!signalValueMatches(input)||document.hidden){
            draftStatus.textContent='输入框或引用已变化，未发送';return;
        }
        undo=`);
    swap('function cacheDescriptor(',addresses+'\n'+entityDifference+'\nfunction cacheDescriptor(');
    swap('confirmed={id:s.id,text:out,epoch};','confirmed={id:s.id,text:out,epoch,safe,rev,original:s.text};');
    swap("if(cfg.reverse!=='off'){const translated=snap();", "const difference=entityDifference(s.text,out);if(difference){draftStatus.textContent=difference;toast(difference,true);} if(cfg.reverse!=='off'){const translated=snap();");
    swap("draftStatus.textContent='中文回翻：'+back","draftStatus.textContent=(difference?difference+'\\n':'')+'中文回翻：'+back");
    swap("cfg.draft!=='off' && !!confirmed && isSameDraft(confirmed,snap())","cfg.draft!=='off' && sending.verified()");
    source=section(source,' function beforeSend(){if(productivity.isOpen())',' let replyGeneration=0;',
        protectCaption+'\n'+editingGesture+'\n'+signalValueMatches+'\n'+signalEdits+'\n'+signalInputGate+'\n const sending=signalInputGate();');
    swap('return {beforeSend,reviewGuard,chineseAllowed,manualReady:()=>chineseAllowed()',
        'return {protectCaption,beforeSend:sending.beforeSend,authorize:sending.authorize,reviewGuard,chineseAllowed,manualReady:()=>sending.manualReady()&&chineseAllowed()');
    return source;
};
// GIF preview editors live outside #composerInput and have separate send
// callbacks. Bind authorization to the exact preview node and reply.
function protectCaption(caption, buttons) {
    let version=0, result, composing=false, until=0, last=-Infinity;
    const invalidate=()=>{version++;result=null;};
    const hint=text=>toast(text,true);
    signalEdits(caption,()=>!composing && Date.now()>=until ? result : null,invalidate,s=>{result=s;});
    caption.addEventListener('compositionstart',()=>{invalidate();composing=true;},true);
    caption.addEventListener('compositionend',()=>{composing=false;until=Date.now()+100;},true);
    for (const type of ['keydown','keypress','keyup','beforeinput']) caption.addEventListener(type,async e=>{
        const enter=e.key==='Enter'||e.code==='NumpadEnter'||e.code==='Enter';
        const shortcut=shortcutEnabled() && type==='keydown' && draftChord(e)===shortcutEnabled.chord();
        if (!shortcut && !enter && !(type==='beforeinput' && /^insert(Paragraph|LineBreak)$/.test(e.inputType))) return;
        if (editingGesture(e))return;
        e.stopImmediatePropagation();
        if (composing)return;
        e.preventDefault();
        if (type!=='keydown'||!e.isTrusted)return;
        invalidate();
        if (Date.now()<until || e.repeat || Date.now()-last<250) return;
        last=Date.now();
        if (shortcutEnabled()&&!shortcut)return hint('请先按翻译快捷键翻译说明文字');
        if (!caption.value)return;
        if (!state.activeId||cfg.draft==='off'||state.threadLoading)return hint('聊天或翻译通道未就绪');
        const current=version, rev=configRev, safe=signalScope(state,caption);
        try {
            const out=await translateText({id:state.activeId,message:'caption',text:caption.value,to:cfg.lang,lane:'draft',force:true,context:[]});
            if (current!==version||configRev!==rev||!safe()||document.hidden)return;
            if (!out?.trim()||chineseProblem(out))return hint('说明文字仍含中文或为空，未发送');
            const original=caption.value;
            caption.value=out;
            if (caption.value!==out || !signalValueMatches(caption))return hint('说明文字写入异常，未发送');
            await Promise.resolve();
            if (version===current && configRev===rev && safe(out) && signalValueMatches(caption)) {
                result={rev,original,safe:signalScope(state,caption)};
                toast(entityDifference(original,out)||'说明已翻译，请核对后点击发送');
            }
        } catch {hint('说明翻译失败，未发送');}
    },true);
    for(const b of buttons)for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','keydown','keypress','keyup']){
        b.addEventListener(type,e=>{
            if(type.startsWith('key')&&!['Enter',' '].includes(e.key))return;
            e.stopImmediatePropagation();
            if(type.startsWith('key'))e.preventDefault();
        },true);
    }
    return e=>{
        if(!e?.isTrusted||e.type!=='click'||e.detail!==1||!buttons.includes(e.currentTarget)||
            composing||Date.now()<until||document.hidden||!caption.isConnected||state.threadLoading||state.sending)return false;
        if(!signalValueMatches(caption) || caption.value && (!result?.safe() || result.rev!==configRev || chineseProblem(caption.value))){
            hint('请先在说明框翻译，核对后点击发送');return false;
        }
        const diff=entityDifference(result?.original,caption.value);
        if(diff && (!window.confirm(diff+'\n确认按当前说明发送？') || !result?.safe() || !signalValueMatches(caption)))return false;
        invalidate();
        return true;
    };
}

exports.signalPicker=source=>{
    const swap=(from,to)=>{source=replace(source,from,to);};
    swap("captionText='', choose, onClose","captionText='', choose, onClose, protectCaption");
    swap('const doSend = async format => {','const approve=draft?null:protectCaption?.(caption,[sendBtn,videoBtn]);\n    const doSend = async (format,event) => {\n      if(!draft&&!approve?.(event))return;');
    for(const format of ['gif','video'])swap("() => doSend('"+format+"')","e => doSend('"+format+"',e)");
    return source;
};
