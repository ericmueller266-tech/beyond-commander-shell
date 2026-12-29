/* Beyond Translator · data page: where data lives, export, import (with undo). */
(function () {
  'use strict';
  const P = globalThis.BTPack;
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const call = (op, extra = {}) => new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ channel: '__bt_data_v1', op, ...extra }, (r) => {
      const err = chrome.runtime.lastError;
      if (err) return reject(new Error(err.message));
      if (!r || !r.ok) return reject(new Error(r?.error || '操作失败'));
      resolve(r);
    });
  });
  const note = (id, text, kind = 'info') => { const n = $(id); n.textContent = text || ''; n.className = 'note ' + kind; };
  const fmtBytes = (n) => !n ? '0 KB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const stamp = () => { const d = new Date(), p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()); };

  let snap = null;

  function statsInto(box, s) {
    box.replaceChildren();
    const add = (n, label) => { const c = el('div', 'stat'); c.append(el('b', null, String(n)), el('span', null, label)); box.append(c); };
    add(s.customers, '位客户');
    add(s.records, '条跟进记录');
    add(s.sites.length, '个平台的翻译设置');
    add(s.terms + ' / ' + s.replies, '条术语 / 快捷回复');
  }

  function location(title, desc, path, extra) {
    const row = el('div', 'loc');
    row.append(el('div', 't', title));
    if (path) row.append(el('div', 'path', path));
    row.append(el('div', 'd', desc));
    if (path) {
      const b = el('button', null, '打开文件夹');
      b.onclick = async () => {
        try { await call('open-folder', { path }); }
        catch (e) { try { await navigator.clipboard.writeText(path); note('#whereNote', '无法直接打开（' + e.message + '），路径已复制，可粘贴到文件资源管理器地址栏。', 'warn'); } catch { note('#whereNote', '无法直接打开，请手动打开：' + path, 'warn'); } }
      };
      row.append(b);
    }
    if (extra) row.append(extra);
    return row;
  }

  async function loadLocations() {
    const box = $('#locations');
    box.replaceChildren();
    let panel = null;
    try {
      const res = await fetch('http://127.0.0.1:7790/api/bt-data-locations', { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (res.ok) panel = await res.json();
    } catch { /* panel not running */ }
    const info = snap?.location;   // 指挥舱注入版：资料由指挥舱按窗口加密保存
    if (info && info.dir) {
      box.append(location('这个窗口的资料', '这个窗口在网页平台（WhatsApp / Messenger / Instagram 等）里的客户资料、跟进记录、翻译设置和密钥，由出海指挥舱加密保存在这个文件夹里，只有这台电脑上的这个 Windows 账号能打开。要换电脑或给同事用，请用下面的“导出资料包”。当前占用约 ' + fmtBytes(info.bytes) + (info.modified ? '，最近修改 ' + info.modified : '') + '。', info.dir));
    }
    const webDesc = '网页平台（WhatsApp / Messenger / Instagram 等）的客户资料、跟进记录、翻译设置和密钥都在这里。这是浏览器内部数据库文件，不能直接双击查看；要转移或查看内容，请用下面的“导出资料包”。';
    if (info && info.dir) { /* 已显示指挥舱保存的位置 */ }
    else if (panel && Array.isArray(panel.web) && panel.web.length) {
      for (const w of panel.web) box.append(location('网页平台资料' + (panel.web.length > 1 ? '（配置：' + w.profile + '）' : ''), webDesc + ' 占用 ' + fmtBytes(w.bytes) + '，最近修改 ' + w.modified + '。', w.path));
    } else {
      const prof = snap?.profile || {};
      const guess = prof.path || prof.profilePath || prof.dir || '';
      const where = guess ? guess + '\\Local Extension Settings\\' + snap.extensionId : '浏览器的用户数据文件夹\\<配置名>\\Local Extension Settings\\' + (snap?.extensionId || '');
      box.append(location('网页平台资料', webDesc + (panel ? '' : ' 打开 Signal 账号面板后，这里会显示准确路径。') + ' 当前占用约 ' + fmtBytes(snap?.bytes) + '。', guess ? where : '', guess ? null : el('div', 'path', where)));
    }
    if (panel) {
      box.append(location('Signal 账号数据', '每个 Signal 账号的聊天数据库和附件（' + (panel.accounts?.length || 0) + ' 个账号）。这是 Signal 桌面端自己的数据，换电脑请在新电脑上重新扫码登录。', panel.signalDataRoot));
      box.append(location('Signal 联系人备注与网页程序', 'Signal 网页端里给联系人写的备注、昵称，以及账号面板的设置。', panel.signalBridge));
    } else {
      note('#whereNote', 'Signal 账号面板没有运行，所以这里只显示网页平台的资料。打开账号面板后刷新本页，可以看到 Signal 的数据位置。', 'info');
    }
  }

  async function refresh() {
    snap = await call('snapshot');
    try { statsInto($('#stats'), P.summarize(P.build(snap.storage, { crm: true, settings: true, keys: true }))); }
    catch (e) { $('#stats').textContent = e.message; }
    await loadLocations();
    const undo = snap.undo;
    $('#undoRow').classList.toggle('hidden', !undo);
    if (undo) $('#undoText').textContent = '上次导入：' + new Date(undo.at).toLocaleString('zh-CN') + '（导入前的资料已自动保存）';
    paintExport();
  }

  // ---- export ----
  function paintExport() {
    const keys = $('#exKeys').checked && $('#exSettings').checked;
    $('#exKeys').disabled = !$('#exSettings').checked;
    $('#exLockRow').classList.toggle('hidden', keys);
    const needPw = keys || $('#exLock').checked;
    $('#pwRow').classList.toggle('hidden', !needPw);
    if (!snap) return;
    let s;
    try { s = P.summarize(P.build(snap.storage, { crm: $('#exCrm').checked, settings: $('#exSettings').checked, keys })); }
    catch (e) {
      $('#exSummary').textContent = e.message;
      $('#doExport').disabled = true;
      return;
    }
    const parts = [];
    if ($('#exCrm').checked) parts.push(s.customers + ' 位客户、' + s.records + ' 条记录');
    if ($('#exSettings').checked) parts.push(s.sites.length + ' 个平台的设置' + (keys ? '（含密钥）' : '（不含密钥）'));
    $('#exSummary').textContent = parts.length ? '将导出：' + parts.join('；') : '请至少选择一项';
    $('#doExport').disabled = !parts.length;
  }
  ['#exCrm', '#exSettings', '#exKeys', '#exLock'].forEach((id) => $(id).addEventListener('change', paintExport));

  $('#doExport').onclick = async () => {
    try {
      // 快照读取会让出事件循环。范围和密码必须来自同一次确认。
      const crm = $('#exCrm').checked, settings = $('#exSettings').checked;
      const keys = $('#exKeys').checked && settings;
      const lock = keys || $('#exLock').checked;
      const password = lock ? $('#exPw').value : '';
      if (lock) {
        if (password.length < 6) throw new Error('请设置至少 6 位的密码');
        if (password !== $('#exPw2').value) throw new Error('两次输入的密码不一致');
      }
      const snapshot = await call('snapshot');
      const pack = P.build(snapshot.storage, { crm, settings, keys }, { from: navigator.platform });
      const body = lock ? await P.encrypt(pack, password) : pack;
      const blob = new Blob([JSON.stringify(body, null, lock ? 0 : 2)], { type: 'application/json' });
      const a = el('a'); a.href = URL.createObjectURL(blob); a.download = '出海指挥舱资料-' + stamp() + '.btpack'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      const s = P.summarize(pack);
      note('#exNote', '已导出到“下载”文件夹：' + a.download + '。包含 ' + s.customers + ' 位客户、' + s.sites.length + ' 个平台的设置' + (keys ? '和 API 密钥' : '') + (lock ? '，已加密，请记住密码。' : '。文件未加密，请妥善保管。'), 'ok');
    } catch (e) { note('#exNote', '导出失败：' + e.message, 'bad'); }
  };

  // ---- import ----
  let incoming = null, envelope = null, selection = 0;
  function showPreview(pack) {
    incoming = pack;
    const s = P.summarize(pack);
    statsInto($('#imStats'), s);
    $('#imCrmBox').classList.toggle('hidden', !pack.crm);
    $('#imSetBox').classList.toggle('hidden', !pack.settings);
    $('#imKeyHint').textContent = s.keys ? '资料包自带 API 密钥，会替换本机同一平台的密钥' : '资料包不含 API 密钥，本机已有的密钥会保留';
    $('#imPreview').classList.remove('hidden');
    note('#imNote', '资料包创建于 ' + (pack.createdAt ? new Date(pack.createdAt).toLocaleString('zh-CN') : '未知时间') + '。确认选项后点“开始导入”。', 'info');
  }
  $('#imFile').addEventListener('change', async () => {
    const ticket = ++selection;
    incoming = envelope = null; $('#imPreview').classList.add('hidden'); $('#imPwRow').classList.add('hidden');
    $('#imPw').value = '';
    note('#imNote', '');
    const f = $('#imFile').files[0];
    if (!f) return;
    try {
      if (f.size > 60 * 1024 * 1024) throw new Error('文件过大');
      const bytes = await f.arrayBuffer();
      if (ticket !== selection) return;
      const parsed = P.parse(P.decodeRecords(bytes));
      if (parsed.encrypted) { envelope = parsed.envelope; $('#imPwRow').classList.remove('hidden'); $('#imPw').focus(); note('#imNote', '这个资料包已加密，请输入导出时设置的密码。', 'info'); }
      else showPreview(parsed.pack);
    } catch (e) { if (ticket === selection) note('#imNote', e.message, 'bad'); }
  });
  const unlock = async () => {
    if (!envelope) return;
    // 选了另一份文件后，旧密码验证的成功和错误都不能改变当前预览。
    const ticket = ++selection;
    try {
      const pack = await P.decrypt(envelope, $('#imPw').value);
      if (ticket !== selection) return;
      envelope = null;
      $('#imPw').value = '';
      showPreview(pack);
      $('#imPwRow').classList.add('hidden');
    } catch (e) { if (ticket === selection) note('#imNote', e.message, 'bad'); }
  };
  $('#imUnlock').onclick = unlock;
  $('#imPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlock(); });

  $('#doImport').onclick = async () => {
    if (!incoming) return;
    const mode = document.querySelector('input[name=crmMode]:checked')?.value || 'merge';
    const req = {};
    if (incoming.crm && mode !== 'skip') req.crm = { mode, data: incoming.crm };
    if (incoming.settings && Object.keys(incoming.settings).length && $('#imSettings').checked) req.settings = incoming.settings;
    if (!req.crm && !req.settings) return note('#imNote', '没有选择要导入的内容', 'warn');
    if (req.crm?.mode === 'replace' && !confirm('确定用资料包替换本机全部客户资料？导入前的资料会自动保存，可以撤销。')) return;
    $('#doImport').disabled = $('#doUndo').disabled = $('#imFile').disabled = true;
    try {
      // 旧版后台仍要求页面补齐本机密钥。新版后台在保存队列内读取最新设置。
      if (req.settings && !snap?.stagedImport) {
        const latest = await call('snapshot');
        if (!latest.stagedImport) req.settings = Object.fromEntries(Object.entries(req.settings).map(([site, cfg]) =>
          [site, P.hasSecrets(cfg) ? cfg : P.restoreSecrets(cfg, latest.storage[P.SETTINGS_PREFIX + site] || {})]));
      }
      const r = await call('import', req);
      note('#imNote', '导入完成' + (r.customers != null ? '：本机现有 ' + r.customers + ' 位客户' : '') + (r.sites ? '；已更新 ' + r.sites + ' 个平台的设置' : '') + '。已打开的聊天页面请刷新一次（F5）。', 'ok');
      $('#imPreview').classList.add('hidden'); $('#imFile').value = ''; incoming = null;
      await refresh().catch(e => note('#imNote', '导入完成，资料概览刷新失败，请刷新页面查看。' + e.message, 'warn'));
    } catch (e) { note('#imNote', '导入失败，请核对本机资料后重试。' + e.message, 'bad'); }
    finally { $('#doImport').disabled = $('#doUndo').disabled = $('#imFile').disabled = false; }
  };

  $('#doUndo').onclick = async () => {
    if (!confirm('撤销上次导入，恢复到导入前的客户资料和设置？')) return;
    $('#doImport').disabled = $('#doUndo').disabled = $('#imFile').disabled = true;
    try {
      await call('undo-import');
      note('#imNote', '已恢复到导入前的资料。已打开的聊天页面请刷新一次（F5）。', 'ok');
      await refresh().catch(e => note('#imNote', '已恢复到导入前的资料，概览刷新失败，请刷新页面查看。' + e.message, 'warn'));
    }
    catch (e) { note('#imNote', '撤销失败：' + e.message, 'bad'); }
    finally { $('#doImport').disabled = $('#doUndo').disabled = $('#imFile').disabled = false; }
  };

  refresh().catch((e) => note('#whereNote', '读取资料失败：' + e.message, 'bad'));
})();
