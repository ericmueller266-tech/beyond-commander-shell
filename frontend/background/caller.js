// Bound this private extension port to the exact top-frame chat origins where Beyond injects it.
// Chrome's onConnect listener is internal to the extension, not onConnectExternal.
function isBeyondCaller(sender) {
// #target desktop
   if(globalThis.__sdGate && sender?.id===chrome.runtime.id && sender.frameId===0 && sender.tab &&
      sender.url===location.href && window===top && location.protocol==='file:' && location.pathname.endsWith('/background.html'))return true;
// #endtarget
  if (!sender || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || typeof sender.url !== 'string') return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === 'https:' && (
// #caller worker
    );
  } catch { return false; }
}
