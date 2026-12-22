// Only accept internal ports from the chat document that owns this embedded extension view.
const owner = chrome.tabs.getCurrent().catch(() => null);
const ticket = location.hash.slice(1);
chrome.runtime.onConnect.addListener(port => {
  if (!/^[a-f\d-]{36}$/i.test(ticket) || port.name !== 'bt-drawer-relay:' + ticket ||
      port.sender?.id !== chrome.runtime.id || port.sender.frameId !== 0) return;
  port.onMessage.addListener(async packet => {
    const tab = await owner;
    if (!Number.isInteger(tab?.id) || port.sender.tab?.id !== tab.id || !Number.isSafeInteger(packet?.seq)) return;
    handleDrawerRequest(packet.request, port.sender, result => {
      try { port.postMessage({seq: packet.seq, result}); } catch {} // The user can close the drawer during a request.
    });
  });
});
