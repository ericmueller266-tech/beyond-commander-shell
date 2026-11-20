'use strict';

// A sleeping MV3 worker is normal. Only an authoritative inventory can prove
// the sideloaded extension is disabled/missing, including while the worker sleeps.
function createPatchMonitor({extensionId, connection, isCurrent, changed, now = Date.now, shown = () => true, sleeping = () => false}) {
  const records = new WeakMap();
  const workerURL = 'chrome-extension://' + extensionId + '/background/worker.js';
  const workerCheck = `(() => {
    if (chrome.runtime.id !== ${JSON.stringify(extensionId)}) return 'unknown';
    if (!globalThis.__btStore || !chrome.runtime.onMessage.hasListeners()) return 'partial';
    return globalThis.btPatchPagesNeedAttention?.() ? 'partial' : 'ready';
  })()`;
  let busy = false;
  function watch(tab) {
    records.set(tab, {due:now()+18000,status:'starting',previous:'',count:0,alerted:false});
  }
  async function inspect(tab, record) {
    const conn = connection(tab);
    if (!conn) return 'unknown';
    if (conn !== record.conn) { record.conn = conn; record.noInventory = false; }
    let installed;
    if (!record.noInventory) {
      try {
        const result = await conn.send('Extensions.getExtensions', {}, 2200);
        if (Array.isArray(result?.extensions)) {
          const ext = result.extensions.find(x => x.id === extensionId);
          if (ext) record.seenInInventory = true;
          if (ext?.enabled === false) return 'offline';
          installed = ext?.enabled === true ? true : ext ? undefined : false;
        }
      } catch (err) {
        if (/method.*not found|wasn't found|not allowed|not available|not supported|requires.*flag|not enabled/i.test(String(err.message))) record.noInventory = true;
      }
    }
    const response = await conn.send('Target.getTargets', {filter:[{type:'service_worker'}]}, 2200);
    const worker = response?.targetInfos?.find(x=>x.type==='service_worker' && x.url===workerURL);
    if (!worker) {
      if (installed === true) return 'enabled';
      if (installed === false && (record.seenInInventory || (tab.type==='chrome' && !tab.ordinary))) return 'offline';
      // Vendors can centrally install a packed extension that is absent from the unpacked inventory.
      return 'unknown';
    }
    const {sessionId} = await conn.send('Target.attachToTarget', {targetId:worker.targetId,flatten:true}, 2200);
    try {
      const result = await conn.send('Runtime.evaluate', {expression:workerCheck,returnByValue:true}, 2200, sessionId);
      const state = result?.result?.value;
      return state==='ready'||state==='partial' ? state : 'unknown';
    } finally { await conn.send('Target.detachFromTarget',{sessionId},1500).catch(()=>{}); }
  }
  function accept(tab, r, value) {
    // R59：补丁后台闲着会自己休眠（MV3 正常现象），这时查不到 = “待确认”。确认过正常的窗口，休眠后不再改口成“待确认”
    if (value === 'ready' || value === 'enabled') r.everReady = true;
    if (value === 'unknown' && r.everReady) { r.previous = value; return; }
    r.count = r.previous === value ? r.count + 1 : 1;
    r.previous = value;
    const bad = value==='partial' || value==='offline';
    if ((bad || value==='unknown') && r.count < 2) return;
    if (r.alerted && value === 'enabled') return;
    if (value === r.status) return;
    r.status = value;
    let alert = '';
    if (bad && !r.alerted) {
      alert = value==='offline' ? '的补丁未启用。请在这个分身的扩展管理页检查 Beyond 翻译补丁。' : '的补丁有部分功能未就绪。请刷新对应聊天页，仍异常时检查扩展。';
      r.alerted = true;
    } else if (r.alerted && value==='ready') { alert='的补丁已恢复。'; r.alerted=false; }
    changed(tab,value,alert);
  }
  async function tick(tabs) {
    if (busy) return;
    const time = now();
    for (const t of tabs) if (!records.has(t) && ['chrome','ads','bit'].includes(t.type)) watch(t);
    // 切回来正在看的窗口：如果下次检查排得很远（后台时 5 分钟一次），提前到几秒后
    for (const t of tabs) { const r = records.get(t); if (r && shown(t) && r.due - time > 60000) r.due = time + 3000; }
    const due = tabs.filter(t=>records.has(t)&&records.get(t).due<=time).sort((a,b)=>records.get(a).due-records.get(b).due).slice(0,2);
    if (!due.length) return;
    busy = true;
    try {
      await Promise.all(due.map(async tab=>{
        const r=records.get(tab);
        // R64：在后台睡着的窗口（冻结 / 深度静默）不去叫醒它，过一分钟再看
        if (!shown(tab) && sleeping(tab)) { r.due=now()+60000; return; }
        const value=await inspect(tab,r).catch(()=> 'unknown');
        if (!isCurrent(tab) || records.get(tab)!==r) return;
        accept(tab,r,value);
        const retry = r.count===1 && ['unknown','partial','offline'].includes(value);
        r.due=now()+(retry ? 10000 : (r.everReady && !shown(tab)) ? 300000 : 60000);
      }));
    } finally { busy=false; }
  }
  return {watch,tick};
}
module.exports={createPatchMonitor};
