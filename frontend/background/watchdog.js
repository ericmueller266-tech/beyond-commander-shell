/* BEYOND GUARD WATCHDOG v4.1 */
;(() => {
'use strict';
const guardedPatterns = chrome.runtime.getManifest().content_scripts
    .filter(group=>group.world==='MAIN' && group.js.includes('contentscript/wbx-main-send-guard.js'))
    .flatMap(group=>group.matches);
// #include adapters/manifest-match.js
const allowed = value => typeof value==='string' && matchesManifest(guardedPatterns,value);
function probePage(patterns) {
  // Chrome serializes this function. The top frame can change between scheduling and execution.
// #include adapters/manifest-match.js
  if (!matchesManifest(patterns,location)) return;
  const root=document.documentElement;if(!root)return;
  const ok=!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}));   // R48：守卫在就会取消这个事件
  let box=document.getElementById('bt-guard-missing');
  if(ok){box?.remove();return;}
  if(!box){
    box=document.createElement('div');box.id='bt-guard-missing';box.setAttribute('data-tr-owned','true');box.setAttribute('role','alert');
    box.style.cssText='position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width:min(390px,90vw);padding:10px 12px;border-radius:10px;background:#b3261e;color:white;font:13px/1.5 system-ui';
    const text=document.createElement('span');text.textContent='中文发送保护未就绪或心跳过期。请先暂停发送，刷新本页；仍异常请重启软件。';box.append(text);
    const button=document.createElement('button');button.textContent='刷新本页';button.type='button';button.style.marginLeft='8px';button.onclick=()=>location.reload();box.append(button);
    (document.body||root).append(box);
  }
}
const timers=new Map();
async function probe(tabId,url){try{if(!allowed(url||(await chrome.tabs.get(tabId)).url))return;await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',func:probePage,args:[guardedPatterns]});}catch{}}
function schedule(id,url){for(const t of timers.get(id)||[])clearTimeout(t);timers.set(id,[1500,6000].map(ms=>setTimeout(()=>probe(id,url),ms)));}
chrome.tabs.onUpdated.addListener((id,info,tab)=>{if(info.status==='complete'&&allowed(tab?.url))schedule(id,tab.url);});
chrome.tabs.onActivated.addListener(({tabId})=>probe(tabId));
chrome.tabs.onRemoved.addListener(id=>{for(const t of timers.get(id)||[])clearTimeout(t);timers.delete(id);});
chrome.webNavigation?.onHistoryStateUpdated.addListener(d=>{if(d.frameId===0&&allowed(d.url))schedule(d.tabId,d.url);});
// While the worker is alive check visible chat tabs only. A sleeping worker checks again on activation.
setInterval(()=>chrome.tabs.query({active:true}).then(tabs=>{for(const t of tabs)if(t.id!=null&&allowed(t.url))probe(t.id,t.url);}).catch(()=>{}),15000);
chrome.tabs.query({}).then(tabs=>{for(const t of tabs)if(t.id!=null&&allowed(t.url))schedule(t.id,t.url);}).catch(()=>{});
})();
/* /BEYOND GUARD WATCHDOG v4.1 */
