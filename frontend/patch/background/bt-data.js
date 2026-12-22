/* Beyond Translator · data page backend: snapshot for export, import (with one-step undo),
   and opening the data page from chat pages. Writes go through the same queue as chat pages
   (globalThis.__btStore from index.js), so an import never interleaves with a chat-page save. */
(function () {
  'use strict';
  if (!self.chrome || !chrome.runtime || !self.BTPack) return;
  const P = self.BTPack;
  const PAGE = 'beyond-shell-v2/data.html';
  const UNDO_KEY = 'bt:data:before-import';
  const isPage = (sender) => sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(PAGE));
  const store = () => { if (!self.__btStore) throw new Error('存储服务尚未就绪，请稍后重试'); return self.__btStore; };

  async function snapshot() {
    const all = await chrome.storage.local.get(null);
    const out = {};
    for (const [k, v] of Object.entries(all)) if (k === P.CRM_KEY || k.startsWith(P.SETTINGS_PREFIX)) out[k] = v;
    let profile = null;
    try { profile = await chrome.waveboxProfilesPrivate.getCurrentProfile(); } catch { /* not available */ }
    let undo = null;
    if (all[UNDO_KEY] && all[UNDO_KEY].at) undo = { at: all[UNDO_KEY].at };
    let bytes = 0;
    try { bytes = await chrome.storage.local.getBytesInUse(null); } catch { /* ignore */ }
    // 补丁由指挥舱直接注入时：资料由指挥舱按窗口加密保存，问它保存在哪
    let location = null;
    try { const rt = globalThis.__btRuntime; if (rt?.host) location = await rt.host('dataInfo', {}, 5000); } catch { /* 旧版指挥舱没有这个功能 */ }
    return { storage: out, extensionId: chrome.runtime.id, profile: profile && typeof profile === 'object' ? profile : null, undo, bytes, location };
  }

  async function importPack(req) {
    const all = await chrome.storage.local.get(null);
    const settingsBefore = {};
    for (const [k, v] of Object.entries(all)) if (k.startsWith(P.SETTINGS_PREFIX)) settingsBefore[k.slice(P.SETTINGS_PREFIX.length)] = v;
    await chrome.storage.local.set({ [UNDO_KEY]: { at: Date.now(), crm: all[P.CRM_KEY] || {}, settings: settingsBefore } });
    const done = {};
    if (req.crm) {
      if (!['merge', 'replace'].includes(req.crm.mode)) throw new Error('导入方式无效');
      const r = await store().request({ op: 'crm-import', mode: req.crm.mode, data: req.crm.data }, 'beyond-data-page');
      done.customers = Object.keys(r.value || {}).length;
    }
    if (req.settings && Object.keys(req.settings).length) {
      await store().request({ op: 'settings-replace', sites: req.settings }, 'beyond-data-page');
      done.sites = Object.keys(req.settings).length;
    }
    return done;
  }

  async function undoImport() {
    const saved = (await chrome.storage.local.get(UNDO_KEY))[UNDO_KEY];
    if (!saved || !saved.at) throw new Error('没有可以撤销的导入');
    await store().request({ op: 'crm-import', mode: 'replace', data: saved.crm || {} }, 'beyond-data-page');
    const all = await chrome.storage.local.get(null);
    const stale = Object.keys(all).filter((k) => k.startsWith(P.SETTINGS_PREFIX) && !Object.hasOwn(saved.settings || {}, k.slice(P.SETTINGS_PREFIX.length)));
    if (stale.length) await chrome.storage.local.remove(stale);
    if (saved.settings && Object.keys(saved.settings).length) await store().request({ op: 'settings-replace', sites: saved.settings }, 'beyond-data-page');
    await chrome.storage.local.remove(UNDO_KEY);
    return { restoredAt: saved.at };
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.channel === '__bt_open_data_page_v1') {
      // Any page of ours (chat pages, settings) may open the data page; it only shows information.
      if (sender.id !== chrome.runtime.id) return;
      chrome.tabs.create({ url: chrome.runtime.getURL(PAGE) }).then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
      return true;
    }
    if (message?.channel !== '__bt_data_v1') return;
    if (!isPage(sender)) { reply({ ok: false, error: '来源无效' }); return; }
    (async () => {
      const op = message.op;
      if (op === 'snapshot') return snapshot();
      if (op === 'import') return importPack(message);
      if (op === 'undo-import') return undoImport();
      if (op === 'open-folder') {
        if (typeof message.path !== 'string' || !/^[A-Za-z]:\\/.test(message.path) || /\.\.|[<>|"*?]/.test(message.path)) throw new Error('路径无效');
        const rt = globalThis.__btRuntime;
        if (rt?.host) await rt.host('openFolder', { path: message.path }, 8000);   // 指挥舱注入版：由指挥舱打开文件夹
        else await chrome.waveboxPrivate.openFolderInPlatformExplorer(message.path);
        return { opened: true };
      }
      throw new Error('未知操作');
    })().then((r) => reply({ ok: true, ...r }), (e) => reply({ ok: false, error: e?.message || '操作失败' }));
    return true;
  });
})();
