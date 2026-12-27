// Build-time transformations for the pinned Signal web bridge.
function replace(source, from, to) {
    if (source.split(from).length !== 2) throw Error('Send guard anchor changed: '+from.slice(0,80));
    return source.replace(from, () => to);
}
function section(source, start, end, value) {
    const a=source.indexOf(start), b=source.indexOf(end,a+start.length);
    if (a<0 || b<0 || source.lastIndexOf(start)!==a) throw Error('Send guard section changed: '+start);
    return source.slice(0,a)+value+'\n'+source.slice(b);
}

function editingGesture(e) {
    if (e.type==='beforeinput') return e.inputType==='insertLineBreak' || e.inputType==='insertCompositionText';
    if (!e.type.startsWith('key')) return false;
    return e.isComposing || e.keyCode===229 || (e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter') &&
        e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}
const plainDraftSource = require('node:fs').readFileSync(require('node:path').join(__dirname,'../frontend/core/plain-draft.js'),'utf8');
const {addresses,entityDifference}=require('./translation-entities.cjs');
// The built-in composer is also the editor. Both media pickers create their
// caption fields on demand, so test the live bridge on each input gesture.
function installSignalInputLock(ready,notify){
    function guard(e){
        if(!e.target.matches?.('#composerInput,input.gif-caption'))return;
        if(e.type==='keydown' && (e.ctrlKey || e.metaKey || e.altKey || e.key?.length!==1 && e.keyCode!==229))return;
        if(e.type==='beforeinput' && !e.inputType.startsWith('insert'))return;
        if(ready())return;
        if(e.cancelable)e.preventDefault();
        e.stopImmediatePropagation();
        if(e.type==='compositionstart')e.target.blur();
        if(!e.repeat)notify('发送保护尚未就绪，聊天输入已暂停。连接恢复后可继续输入。',true);
    }
    for(const type of ['compositionstart','beforeinput','paste','drop','keydown'])document.addEventListener(type,guard,true);
}
exports.signalReview = source => replace(source,
    "typeof draft.text !== 'string' || !chineseProblem(draft.text)",
    "typeof draft.text !== 'string' || !(draft.language==='zh-CN' || (draft.language==='ja' && /[ぁ-ヿ]/u.test(draft.text))) || !chineseProblem(draft.text)");
// Signal Web already requires a single-use server token for the exact body
// and recipient. Invalidate the UI approval while that request is in flight.
exports.signalWeb = source => {
    const swap = (from,to) => { source=replace(source,from,to); };
    swap('let workspaceTools;', 'let workspaceTools;\n'+installSignalInputLock+
        '\ninstallSignalInputLock(()=>!!workspaceTools?.authorize && sendBridgeReady(),toast);');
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
    // The same textarea hosts chat and edit mode. Park the chat (including
    // its reply and files) once. Navigation must leave it parked in that chat.
    swap("  cancelReply(); // a reply in progress isn't what's being edited",
         `  if (!state.editing) {
    captureComposerDraft(state.activeId);
    state.pendingAttachments = [];
    renderPending();
  }
  cancelReply();`);
    swap("  if (!id) return;\n  if (!(state.editing ? '' : $('#composerInput').value)",
         "  if (!id || state.editing) return;\n  if (!$('#composerInput').value");
    swap("text: state.editing ? '' : $('#composerInput').value,", "text: $('#composerInput').value,");
    swap('function cancelEdit() {','function cancelEdit(restore = true) {');
    swap("  $('#editBanner').classList.add('hidden');\n  const input",
         "  $('#editBanner').classList.add('hidden');\n  if (restore && state.activeId && state.activeId === state.composerId) return restoreComposerDraft(state.activeId);\n  const input");
    swap('    cancelEdit();   // an in-progress edit belongs to the conversation it started in','    cancelEdit(false);');
    swap('  closeEmojiPop();\n  cancelEdit();\n  cancelReply();','  closeEmojiPop();\n  cancelEdit(false);\n  cancelReply();');
    swap('state.replyTo = draft.replyTo;', 'state.replyTo = draft.replyTo;\n  workspaceTools?.restoredDraft(id);');
    swap('if (!event.isTrusted || reviewingManual ||',
         `if (event.type!=='click' || event.detail!==1 || !event.isTrusted || event.repeat || event.isComposing || event.keyCode===229 ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.detail>1 ||
      document.hidden || reviewingManual ||`);
    swap('const current = () => version === openToken && state.activeId === id && input.value === raw',
         'const language=workspaceTools.reviewLanguage(),revision=state.replyRevision; const current = () => !!language && workspaceTools.reviewLanguage()===language && revision===state.replyRevision && !document.hidden && input.isConnected && version === openToken && state.activeId === id && input.value === raw');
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
    swap("api('/api/review-single-chinese',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,text})})",
         "api('/api/review-single-chinese',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id,text,language})})");
    source=section(source,"  if (!window.confirm('仅发送这一条中文原文？","  if (!current()) return;",
        "  if (!window.confirm('确认按当前发送语言发送这条消息？\\n\\n' + text)) return;");
    swap('function requireSendTarget(reviewDraft = false) {',
        'function composerReadyForSend() { return !!state.activeId && !state.threadLoading && state.composerId === state.activeId; }\nfunction requireSendTarget() {');
    swap('!recipientMatches(state) || state.sending || (!hasText','!composerReadyForSend() || state.sending || (!hasText');
    swap("if (state.activeId !== id || !recipientMatches(state)) throw new Error('聊天已切换，未发送');",
         "if (state.activeId !== id || !composerReadyForSend()) throw new Error('聊天已切换，未发送');");
    swap('isCurrent: target => state.activeId === target && recipientMatches(state), send: sendVoiceNote',
         'isCurrent: target => state.activeId === target && composerReadyForSend(), send: sendVoiceNote');
    source=section(source,'  if (recipientMatches(state)) {\n    if (reviewDraft && state.draftNeedsReview)',"  traceRecipient('send-blocked'",
        '  if (composerReadyForSend()) return true;');
    swap('聊天身份尚未确认，草稿已保留，请重新选择联系人后再发送','聊天正在切换，请等加载完成后再发送');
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
        if (!e.isTrusted || e.isComposing || document.activeElement!==field ||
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
        const keep=s && e.isTrusted && !e.isComposing && s===current() &&
            s.rev===configRev && s.safe(field.value) && field.value.trim() &&
            !chineseProblem(field.value) && signalValueMatches(field);
        reset();
        if(keep)adopt({...s,text:field.value,safe:signalScope(state,field)});
    },true);
}
function trackPlain(field) {
    const snapshot = () => ({text:field.value,safe:signalScope(state,field),rev:configRev});
    let typed = snapshot(), trustedUntil = 0, lastReason = '';
    field.addEventListener('beforeinput', e => {
        if (e.isTrusted && !(field===input && applyingDraft)) trustedUntil = Date.now() + 80;
    }, true);
    field.addEventListener('compositionend', e => {
        if (e.isTrusted && !(field===input && applyingDraft)) typed = snapshot();
    }, true);
    field.addEventListener('input', e => {
        const trusted = (e.isTrusted || Date.now() <= trustedUntil) && !(field===input && applyingDraft);
        // The site's picker replaces the selection and emits a synthetic input.
        // Keep the trusted body only for an emoji-only delta in this composer.
        const prior=field===input && (confirmed || typed);
        const picked=!trusted && prior && !applyingDraft && prior.rev===configRev &&
            emojiOnlyEdit(prior.text,field.value) && prior.safe(field.value,true) && signalValueMatches(field);
        typed = trusted || picked ? snapshot() : null;
    },true);
    const check = (fresh=false) => {
        lastReason = '';
        const text=plainDraft(field.value);
        if (text===null) { lastReason = 'not-plain'; return null; }
        if (!typed) { lastReason = 'no-typed'; return null; }
        if (!typed.safe(undefined,fresh)) { lastReason = 'scope'; return null; }
        if (!fresh && typed.rev!==configRev) { lastReason = 'rev'; return null; }
        if (!signalValueMatches(field)) { lastReason = 'value-mismatch'; return null; }
        if (chineseProblem(text)) { lastReason = 'chinese'; return null; }
        if (text!==field.value) {
            field.value=text;
            if (!typed.safe(text,fresh) || !signalValueMatches(field)) { lastReason = 'punct-mismatch'; return null; }
            typed = snapshot();
        }
        return {...snapshot(),text};
    };
    check.clear = () => { typed = null; trustedUntil = 0; };
    check.afterAppend = () => typed && typed.rev===configRev && typed.safe() ? () => {typed=snapshot();} : null;
    check.reason = () => lastReason || 'unknown';
    return check;
}
function signalInputGate() {
    const plain=trackPlain(input);
    let permit=null, suspended=null, restored=null;
    function restoredDraft(id) {
        invalidate();
        plain.clear();
        // The bridge restores .value without an input event, before the
        // conversation preferences load. Keep the original scope, not a permit.
        restored=id===state.activeId && input.value ? {text:input.value,safe:signalScope(state,input)} : null;
    }
    input.addEventListener('input',e=>{if(e.isTrusted||applyingDraft)restored=null;},true);
    function invalidate() {
        suspended=confirmed=permit=null;
        draftRequest++;
        busy=false;
    }
    function verified(draft=confirmed) {
        return !!draft?.safe && signalValueMatches(input) && draft.safe() && draft.rev===configRev && isSameDraft(draft,snap());
    }
    // Bind only the file reader's own append. At send time neither equal
    // text nor an equal file count can authorize a replacement attachment.
    function watchAttachments(event) {
        if(!event?.isTrusted || !['change','paste','drop'].includes(event.type))return;
        let current=signalScope(state,input);
        const rev=configRev;
        return file=>{
            permit=null;
            if(!current || !current() || configRev!==rev || state.composerId!==state.activeId ||
                blocked() || !signalValueMatches(input)){
                current=null;
                state.pendingAttachments.push(file);
                return;
            }
            const reviewed=verified()?confirmed:null;
            const refresh=!confirmed && !suspended && plain.afterAppend();
            state.pendingAttachments.push(file);
            current=signalScope(state,input);
            if(reviewed)confirmed={...reviewed,safe:current};
            if(refresh)refresh();
        };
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
        if(!verified(once.result) || (!once.recovered && confirmed!==once.result) || chineseProblem(input.value))return true;
        confirmed=null;
        restored=null;
        plain.clear();
        return false;
    }
    function authorize(event) {
        if(!event.isTrusted || event.repeat || !['keydown','click'].includes(event.type) ||
            event.type==='click' && event.detail!==1 || blocked() || reviewGuard())return false;
        if(input.value && !verified() && !needsReview()) {
            const prior=confirmed || suspended;
            const fresh=!!state.activeId && state.composerId===state.activeId && !state.editing &&
                !state.pendingAttachments?.length && signalValueMatches(input);
            if(prior && fresh && prior.safe?.(undefined,true) && isSameDraft(prior,snap()) &&
                plainDraft(input.value)===input.value && !chineseProblem(input.value)){
                confirmed={...prior,rev:configRev,safe:signalScope(state,input)};
                suspended=null;
            } else {
                const checked=plain(fresh);
                if (checked) confirmed={...snap(),...checked};
                else if (plain.reason()==='no-typed' && !confirmed && !suspended &&
                    fresh && (!state.replyTo || restored) &&
                    (!restored || restored.safe(undefined,true) || emojiOnlyEdit(restored.text,input.value) && restored.safe(input.value,true)) &&
                    state.composerId===state.activeId &&
                    plainDraft(input.value)===input.value && !chineseProblem(input.value)) {
                    const draft={...snap(),rev:configRev,safe:signalScope(state,input)};
                    if(!verified(draft))return false;
                    permit={result:draft,recovered:true,until:Date.now()+300,
                        safe:()=>state.composerId===draft.id && draft.safe()};
                    return true;
                }
            }
        }
        if(input.value && !verified()){
            if (plainDraft(input.value)!==null) {
                console.warn('[bt-signal-web] plain-rejected:', plain.reason());
                draftStatus.textContent=!signalValueMatches(input)?'输入框与实际草稿不一致，未发送':
                    state.composerId!==state.activeId?'聊天正在切换，请等加载完成后再发送':
                    state.pendingAttachments?.length?'附件或说明已变化，请重新核对':
                    state.editing?'编辑状态已变化，请核对正在修改的消息':
                    needsReview()?'请先核对译文':
                    '草稿已变化，无法确认当前正文，请重新编辑后发送';
                return false;
            }
            draftStatus.textContent='请先'+(shortcutEnabled()?'按翻译快捷键':'按回车')+'翻译，再核对发送';
            return false;
        }
        if(chineseProblem(input.value)){draftStatus.textContent='请核对发送语言，中文原文仅在目标为中文时可发';return false;}
        const diff=entityDifference(confirmed?.original,input.value);
        if(diff && (!window.confirm(diff+'\n确认按当前内容发送？') || !verified() || blocked()))return false;
        permit={result:confirmed,safe:signalScope(state,input),until:Date.now()+300};
        return true;
    }
    signalEdits(input,()=>!permit && !blocked() && confirmed?.safe && confirmed.id===state.activeId &&
        confirmed.epoch===snap().epoch ? confirmed : null,invalidate,s=>{confirmed=s;});
    input.addEventListener('compositionstart',invalidate,true);
    document.addEventListener('visibilitychange',()=>{
        if(!document.hidden)return;
        // A translated write clears the trusted typing record. Keep only the
        // comparison data across a hide, never a live permit or auto-send.
        const previous=confirmed || suspended;
        invalidate();
        suspended=previous;
    });
    input.addEventListener('keydown',e=>{
        if(e.key!=='Enter' && e.code!=='NumpadEnter' && e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        if(composing)return;
        e.preventDefault();
        if(!e.isTrusted||e.altKey||e.metaKey||e.ctrlKey)return;
        if(e.repeat||busy||state.sending)return;
        if(!signalValueMatches(input)){
            invalidate();draftStatus.textContent='输入框与实际草稿不一致，未发送';return;
        }
        if(Date.now()<imeUntil){
            const safe=signalScope(state,input), ticket=++draftRequest;
            setTimeout(()=>{
                if(ticket===draftRequest && safe() && !blocked() && !shortcutEnabled() && cfg.draft!=='off' && plainDraft(input.value)===null)
                    void translateDraft();
            },imeUntil-Date.now()+1);
            return;
        }
        if(blocked())return;
        if(verified()||plainDraft(input.value)!==null)return sendPressed(e);
        if(shortcutEnabled())draftStatus.textContent='请先按 '+shortcutEnabled.chord()+' 翻译，再按回车发送';
        else if(cfg.draft==='off')draftStatus.textContent='请开启输入翻译通道，未发送';
        else void translateDraft();
    },true);
    for(const type of ['keypress','keyup','beforeinput'])input.addEventListener(type,e=>{
        if(type==='beforeinput'?!/^insert(Paragraph|LineBreak)$/.test(e.inputType):
            e.key!=='Enter'&&e.code!=='NumpadEnter'&&e.code!=='Enter')return;
        if(editingGesture(e))return;
        e.stopImmediatePropagation();
        e.preventDefault();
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
    return {beforeSend,authorize,verified,restoredDraft,watchAttachments,manualReady:()=>!blocked()};
}

exports.signalTools=source=>{
    const swap=(from,to)=>{source=replace(source,from,to);};
    swap('installWorkspaceTools({state,api,toast,reloadThread})','installWorkspaceTools({state,api,toast,reloadThread,sendPressed})');
    swap("enabled=v==='shortcut';remember();paint();","enabled=v==='shortcut';configRev++;confirmed=null;remember();paint();");
    swap('return ()=>enabled;','return Object.assign(()=>enabled,{chord:()=>chord,restoreMode});');
    swap('let draftRequest=0;','let draftRequest=0;let applyingDraft=false;');
    swap('if(!s.text.trim())return;busy=true;', 'if(!s.text.trim()||plainDraft(s.text)!==null)return;confirmed=null;busy=true;');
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
    swap('function cacheDescriptor(',plainDraftSource+'\n'+addresses+'\n'+entityDifference+'\nfunction cacheDescriptor(');
    swap('confirmed={id:s.id,text:out,epoch};','confirmed={id:s.id,text:out,epoch,safe,rev,original:s.text};');
    swap("if(cfg.reverse!=='off'){const translated=snap();", "const difference=entityDifference(s.text,out);if(difference){draftStatus.textContent=difference;toast(difference,true);} if(cfg.reverse!=='off'){const translated=snap();");
    swap("draftStatus.textContent='中文回翻：'+back","draftStatus.textContent=(difference?difference+'\\n':'')+'中文回翻：'+back");
    swap("cfg.draft!=='off' && !!confirmed && isSameDraft(confirmed,snap())","cfg.draft!=='off' && sending.verified()");
    source=section(source,' function beforeSend(){if(productivity.isOpen())',' let replyGeneration=0;',
        protectCaption+'\n'+editingGesture+'\n'+signalValueMatches+'\n'+signalEdits+'\n'+trackPlain+'\n'+signalInputGate+'\n const sending=signalInputGate();');
    swap('return {beforeSend,reviewGuard,chineseAllowed,manualReady:()=>chineseAllowed()',
        'return {protectCaption,restoredDraft:sending.restoredDraft,watchAttachments:sending.watchAttachments,beforeSend:sending.beforeSend,authorize:sending.authorize,reviewGuard,chineseAllowed,reviewLanguage:()=>chineseAllowed()?cfg.lang:null,manualReady:()=>sending.manualReady()&&chineseAllowed()');
    return source;
};
// GIF preview editors live outside #composerInput and have separate send
// callbacks. Bind authorization to the exact preview node and reply.
function protectCaption(caption, buttons) {
    const plain=trackPlain(caption);
    let version=0, result, composing=false, until=0, translating=false;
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
        if (Date.now()<until || e.repeat || translating || plainDraft(caption.value)!==null) return;
        invalidate();
        if (shortcutEnabled()&&!shortcut)return hint('请先按翻译快捷键翻译说明文字');
        if (!caption.value)return;
        if (!state.activeId||cfg.draft==='off'||state.threadLoading)return hint('聊天或翻译通道未就绪');
        const current=version, rev=configRev, safe=signalScope(state,caption);
        translating=true;
        try {
            const captionValid=()=>current===version && configRev===rev && !document.hidden && safe() && signalValueMatches(caption);
            const out=await translateText({id:state.activeId,message:'caption',text:caption.value,to:cfg.lang,lane:'draft',force:true,context:[],captionValid});
            if (!captionValid())return;
            if (!out?.trim()||chineseProblem(out))return hint('说明文字仍含中文或为空，未发送');
            const original=caption.value;
            caption.value=out;
            if (caption.value!==out || !signalValueMatches(caption))return hint('说明文字写入异常，未发送');
            await Promise.resolve();
            if (version===current && configRev===rev && safe(out) && signalValueMatches(caption)) {
                result={rev,original,safe:signalScope(state,caption)};
                toast(entityDifference(original,out)||'说明已翻译，请核对后点击发送');
            }
        } catch {if(version===current)hint('说明翻译失败，未发送');}
        finally {translating=false;}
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
            translating||composing||Date.now()<until||document.hidden||!caption.isConnected||state.threadLoading||state.sending)return false;
        if (caption.value && !result) result=plain();
        if(!signalValueMatches(caption) || caption.value && (!result?.safe() || result.rev!==configRev || chineseProblem(caption.value))){
            hint('请先在说明框翻译，核对后点击发送');return false;
        }
        const diff=entityDifference(result?.original,caption.value);
        if(diff && (!window.confirm(diff+'\n确认按当前说明发送？') || !result?.safe() || !signalValueMatches(caption)))return false;
        invalidate();
        plain.clear();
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
