'use strict';
const {replace,section}=require('./signal-source-edit.cjs');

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
// Signal Web already requires a single-use server token for the exact body
// and recipient. Invalidate the UI approval while that request is in flight.
module.exports = source => {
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
    // A receipt only acknowledges the submitted version. The user may have
    // edited it again, even back to the original, or started an IME candidate.
    swap("  const editing = state.editing;\n  const raw = input.value.trim();",
         "  const editing = state.editing;\n  const submitted = input.value;\n  const raw = submitted.trim();");
    swap("  try {\n    const r = await api(`/api/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/edit`, {",
         "  let composing = false;\n  const markComposition = () => { composing = true; };\n  input.addEventListener('compositionstart', markComposition);\n  try {\n    const r = await api(`/api/conversations/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/edit`, {");
    swap('    if (id === state.activeId && state.editing === editing) cancelEdit();',
         `    if (id === state.activeId && state.editing === editing) {
      editing.original = submitted;
      if (!composing && input.value === submitted) cancelEdit();
      else toast('上一版编辑已保存，新的修改已保留在编辑框');
    }`);
    swap("  } finally {\n    state.sending = false;\n    updateSendEnabled();\n  }\n}\n\n// ----- delete -----",
         "  } finally {\n    input.removeEventListener('compositionstart', markComposition);\n    state.sending = false;\n    updateSendEnabled();\n  }\n}\n\n// ----- delete -----");
    // While editing a message the chat attachment belongs to the parked draft.
    swap('const attachments = state.activeId === id ? state.pendingAttachments : conversationDrafts.get(id)?.attachments;',
         'const attachments = state.activeId === id && !state.editing ? state.pendingAttachments : conversationDrafts.get(id)?.attachments;');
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
    // Both pickers prefill the caption from the shared composer. Editing a
    // previous message must never seed an unrelated outgoing GIF.
    for(const open of ["function openGifPicker(initialQuery = '') {","function openAdultGifPicker(initialQuery='') {"])
        swap(open,open+"\n  if (state.editing) return toast('请先结束消息编辑再发送动图', true);");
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
