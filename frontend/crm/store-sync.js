const __btWrite = async request => {
  const result = await chrome.runtime.sendMessage({channel:'__bt_store_v41',request});
  if (!result?.ok) throw Error(result?.error || '后台未完成保存，请重启软件后重试');
  return result;
};

// Only load this module's existing keys; do not copy the whole Wavebox profile into a page content script.
const __storageKeys = ['gm:crm:wa-crm-data'];
// #include core/storage-listen.js
let refreshActiveContact;
const __store = await chrome.storage.local.get(__storageKeys);
listenStorage(chrome.storage.onChanged, __storageKeys, (ch, area) => {
  const key = __storageKeys[0];
  if (area !== 'local' || !ch[key]) return;
  if ('newValue' in ch[key]) __store[key] = ch[key].newValue;
  else delete __store[key];
  refreshActiveContact?.();
});
const __k = k => 'gm:' + __NS + ':' + k;
