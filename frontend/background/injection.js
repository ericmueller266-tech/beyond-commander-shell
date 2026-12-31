/* BEYOND LATE INJECT v1 (R31)
   有两种情况，页面里没有补丁的脚本：右边的翻译竖栏不出来，客户跟进、拦中文也都没有。
   1. 在网站里点进聊天页：比如在 Facebook 首页点 Messenger，网址变成 /messages/…，但页面没有重新加载，
      浏览器只在“打开页面”那一刻按网址装脚本，这时候不会再装。
   2. 页面先打开、补丁后装上（浏览器启动时恢复的标签页等）。
   发现页面对得上、脚本却没在跑，就补装一份。每个脚本开头都会看“已经有一份在跑”就不再跑，不会装重。 */
;(() => {
'use strict';
const groups = () => (chrome.runtime.getManifest().content_scripts || []).filter(g => Array.isArray(g.js) && g.js.length && Array.isArray(g.matches) && g.matches.length);
// #include adapters/manifest-match.js
const matches = (g, url) => matchesManifest(g.matches,url);
// 每组脚本靠哪个标记判断“已经在跑”
const loadedKey = g => g.world === 'MAIN' ? (g.js.some(f => /send-guard/.test(f)) ? 'guard' : '') :
  g.js.some(f => /wbx-translate\.js$/.test(f)) ? 'translate' : g.js.some(f => /wbx-crm\.js$/.test(f)) ? 'crm' : '';
const checking = new Map(), failedTabs = new Set();
// Only a Boolean crosses the extension boundary. Page URLs and chat contents stay private.
globalThis.btPatchPagesNeedAttention = () => failedTabs.size > 0;
// 这些情况不是补丁坏了，只是页面此刻没法装：没加载完、断网出错页、被浏览器冻结或丢弃、标签已关。等页面好了再装，不算失败。
const TRANSIENT = /error page|no tab|no frame|frame.*(removed|not found)|frozen|discarded|prerender|back.?forward|not.*ready|document.*(unload|not)|no document|tab was closed|receiving end/i;
const RETRY_MS = [3000, 10000, 30000];
async function ensureScripts(tabId, url, attempt = 0) {
  if (tabId == null) return;
  const ticket = {};
  checking.set(tabId, ticket);
  let eligible = false, transient = false;
  try {
    const tab = await chrome.tabs.get(tabId);
    url = url || tab.url;
    const wanted = groups().filter(g => loadedKey(g) && matches(g, url));
    if (!wanted.length) { if (checking.get(tabId) === ticket) failedTabs.delete(tabId); return; }
    eligible = true;
    // 冻结 / 丢弃的后台标签不去叫醒，等切回来（onActivated）再查；还在加载的等加载完（onCompleted）
    if (tab.discarded || tab.frozen) { failedTabs.delete(tabId); return; }
    if (tab.status !== 'complete') { transient = true; throw Error('not ready'); }
    const [probe] = await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',
      func:() => ({url:location.href,loaded:Object.keys(globalThis.__btLoaded||{}),failed:Object.entries(globalThis.__btLoaded||{}).filter(([,status])=>status==='failed').map(([key])=>key),guard:!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}))})});
    if (!probe?.result) { transient = true; throw Error('no document'); }
    const page = probe.result;
    if (!/^https?:/.test(page.url)) { failedTabs.delete(tabId); return; }   // 出错页 / 空白页
    let initFailed = false;
    for (const g of wanted) {
      if (checking.get(tabId) !== ticket) return;
      const k = loadedKey(g);
      if (!matches(g,page.url)) continue;
      const failed = page.failed?.includes(k);
      if (failed) initFailed = true;
      if (!failed && (k === 'guard' ? page.guard : page.loaded.includes(k))) continue;
      // 初始化失败的那份：脚本开头认得 'failed' 标记，会重新跑一遍
      const target = probe.documentId ? {tabId,documentIds:[probe.documentId]} : {tabId,frameIds:[0]};
      await chrome.scripting.executeScript({target,world:g.world==='MAIN'?'MAIN':'ISOLATED',files:g.js});
    }
    if (initFailed) throw Error('initialization failed');   // 补装过了，过一会儿再确认一次
    if (checking.get(tabId) === ticket) failedTabs.delete(tabId);
  } catch (error) {
    if (checking.get(tabId) !== ticket || !eligible) return;
    if (transient || TRANSIENT.test(String(error?.message || error))) {
      // 页面暂时装不了：不算失败，过一会儿再看（最多等到下一次打开 / 切回来）
      failedTabs.delete(tabId);
      if (attempt < RETRY_MS.length) soon(tabId,'',RETRY_MS[attempt],attempt + 1);
      return;
    }
    if (attempt < RETRY_MS.length) soon(tabId,'',RETRY_MS[attempt],attempt + 1);
    else failedTabs.add(tabId);
  } finally {
    if (checking.get(tabId) === ticket) checking.delete(tabId);
  }
}
const later = new Map();
function soon(tabId, url, ms, attempt = 0) { checking.delete(tabId); clearTimeout(later.get(tabId)); later.set(tabId, setTimeout(() => { later.delete(tabId); ensureScripts(tabId, url, attempt); }, ms)); }
chrome.webNavigation?.onHistoryStateUpdated.addListener(d => { if (d.frameId === 0) soon(d.tabId, d.url, 300); });
chrome.webNavigation?.onCompleted.addListener(d => { if (d.frameId === 0) soon(d.tabId, d.url, 1200); });
chrome.tabs.onActivated.addListener(({ tabId }) => soon(tabId, '', 200));
chrome.tabs.onRemoved.addListener(id => { clearTimeout(later.get(id)); later.delete(id); checking.delete(id); failedTabs.delete(id); });
// 补丁刚装上（或者后台刚醒）：看一遍已经开着的页面
chrome.tabs.query({}).then(tabs => { for (const t of tabs) if (t.id != null && t.status === 'complete') soon(t.id, t.url, 500); }).catch(() => {});
})();
