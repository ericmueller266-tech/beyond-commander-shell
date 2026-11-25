/* BEYOND_SITE_SCOPE_V1 */
if (location.protocol === "https:" && (location.hostname === "web.whatsapp.com" || location.hostname === "www.messenger.com" || (location.hostname === "www.facebook.com" && location.pathname.startsWith("/messages/")) || location.hostname === "www.instagram.com" || location.hostname === "instagram.com" || location.hostname === "voice.google.com" || location.hostname === "www.textnow.com" || location.hostname === "web.snapchat.com" || (location.hostname === "www.snapchat.com" && location.pathname.startsWith("/web")))) {
(async () => {
const __NS = 'crm';
// R31：页面里已经有一份在跑就不再跑（后台补装时据此判断）
// 上次初始化失败（标记为 'failed'）的允许重新跑一遍
if ((globalThis.__btLoaded ||= {}).crm && globalThis.__btLoaded.crm !== 'failed') return;
globalThis.__btLoaded.crm = Date.now();
const __btWrite = async request => {
  const result = await chrome.runtime.sendMessage({channel:'__bt_store_v41',request});
  if (!result?.ok) throw Error(result?.error || '后台未完成保存，请重启软件后重试');
  return result;
};

// Only load this module's existing keys; do not copy the whole Wavebox profile into a page content script.
const __storageKeys = [
  'gm:crm:wa-crm-data',
  'gm:crm:wa-crm-theme'
];
const __storageKeySet = new Set(__storageKeys);
const __store = await chrome.storage.local.get(__storageKeys);
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  for (const [k, v] of Object.entries(ch)) {
    if (!__storageKeySet.has(k)) continue;
    if ('newValue' in v) __store[k] = v.newValue; else delete __store[k];
  }
});
const __k = k => 'gm:' + __NS + ':' + k;
const GM_getValue = (k, d) => { const key = __k(k); return key in __store ? JSON.parse(JSON.stringify(__store[key])) : d; };
const GM_setValue = async (k,v) => {
  if (k !== 'wa-crm-theme') throw Error('请通过后台保存客户资料');
  await __btWrite({op:'theme',value:v});__store[__k(k)] = v;
};
const GM_setClipboard = text => globalThis.btCopyText(text);
const GM = { xmlHttpRequest: o => {
  const port = chrome.runtime.connect({ name: '__wbx_gm_xhr' });
  let done = false;
  const end = () => { done = true; try { port.disconnect(); } catch {} };
  port.onMessage.addListener(m => {
    if (done) return;
    end();
    if (m.type === 'load') o.onload && o.onload({ status: m.status, statusText: m.statusText, responseText: m.text, finalUrl: m.url });
    else if (m.type === 'timeout') o.ontimeout && o.ontimeout();
    else if (m.type === 'abort') o.onabort && o.onabort();
    else o.onerror && o.onerror({ error: m.error });
  });
  port.onDisconnect.addListener(() => { if (!done) { done = true; o.onerror && o.onerror({ error: 'disconnected' }); } });
  port.postMessage({ method: o.method || 'GET', url: o.url, headers: o.headers || {}, data: o.data, timeout: o.timeout || 0 });
  return { abort() { if (done) return; end(); o.onabort && o.onabort(); } };
} };
(() => {
    'use strict';

    const VERSION = '1.3.0-bt4.1';
    const KEY = 'wa-crm-data';
    const THEME_KEY = 'wa-crm-theme';
    const OWNED = 'data-tr-owned'; // 翻译插件会忽略带这个属性的界面（避免把备注当聊天草稿去翻译）
    const FIELDS = ['name', 'phone', 'job', 'platformId', 'email', 'notes', 'timezone', 'city', 'siteLabel'];

    let theme = GM_getValue(THEME_KEY, 'dark');

    let panel, toggle, currentChat = null, session = null, crmTitle, statusEl;
    let collapsed = true;
    let timeInterval = null;
    let weatherToken = 0;
    const sessions = new Map();
    const drafts = new Map();       // 每个联系人未提交的“新增跟进”草稿
    const weatherCache = new Map(); // 城市 -> { t, w }

    const TIMEZONES = [
        ['', '未设置'], ['America/New_York', '美东'], ['America/Chicago', '美中'], ['America/Denver', '美山'],
        ['America/Los_Angeles', '美西'], ['America/Phoenix', '亚利桑那'], ['Pacific/Honolulu', '夏威夷'],
        ['America/Anchorage', '阿拉斯加'], ['Europe/London', '伦敦'], ['Europe/Paris', '巴黎'], ['Europe/Berlin', '柏林'],
        ['Europe/Moscow', '莫斯科'], ['Asia/Dubai', '迪拜'], ['Asia/Kolkata', '印度'], ['Asia/Bangkok', '曼谷'],
        ['Asia/Singapore', '新加坡'], ['Asia/Shanghai', '北京'], ['Asia/Tokyo', '东京'], ['Asia/Seoul', '首尔'],
        ['Australia/Sydney', '悉尼'], ['Pacific/Auckland', '奥克兰']
    ];

    const make = (tag, text, parent) => {
        const el = document.createElement(tag);
        if (text != null) el.textContent = text;
        parent?.append(el);
        return el;
    };
    const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
    const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
    const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

    // ===== 数据层：每次操作都读最新存储、只改当前联系人再写回，避免多标签页互相覆盖 =====
    function normalizeRecord(r) {
        if (!isObj(r)) return null;
        const content = str(r.content).trim();
        if (!content) return null;
        const time = Number.isFinite(r.time) ? r.time : Date.now();
        const rec = { time, content, id: str(r.id) || `${time}:${content.length}:${content.slice(0, 24)}` };
        if (Number.isFinite(r.editedAt)) rec.editedAt = r.editedAt;
        return rec;
    }

    function normalizeContact(c) {
        const src = isObj(c) ? c : {};
        const out = { records: [] };
        for (const k of FIELDS) out[k] = str(src[k]);
        const seen = new Set();
        out.records = (Array.isArray(src.records) ? src.records : [])
            .map(normalizeRecord)
            .filter(r => r && !seen.has(r.id) && seen.add(r.id))
            .sort((a, b) => b.time - a.time);
        return out;
    }

    function mergeInto(target, srcRaw) {
        const s = normalizeContact(srcRaw);
        for (const k of FIELDS) if (!target[k] && s[k]) target[k] = s[k];
        const seen = new Set(target.records.map(r => r.id));
        for (const r of s.records) if (!seen.has(r.id)) { target.records.push(r); seen.add(r.id); }
        target.records.sort((a, b) => b.time - a.time);
        return target;
    }

    function loadAll() {
        let raw;
        try { raw = GM_getValue(KEY, {}); } catch { raw = {}; }
        return isObj(raw) ? raw : {};
    }

    async function writeAll(all, mode='replace') {
        try {const r=await __btWrite({op:'crm-import',mode,data:all});__store[__k(KEY)]=r.value;return true;}
        catch(e){alert('保存失败，资料未确认写入：'+e.message);return false;}
    }
    async function mutateContact(key, fn, expected) {
        const base=normalizeContact(expected || loadAll()[key]), next=normalizeContact(base);
        fn(next);
        if (crmLabelCache.key===key && crmLabelCache.label) next.siteLabel=crmLabelCache.label;
        try {
            const r=await __btWrite({op:'crm-delta',key,base,next});
            __store[__k(KEY)]=r.value;return normalizeContact(r.contact);
        } catch(e){setStatus('保存失败，草稿保留：'+e.message);return null;}
    }
    async function deleteContact(key) {
        try {const r=await __btWrite({op:'crm-delete',key,base:normalizeContact(loadAll()[key])});__store[__k(KEY)]=r.value;sessions.delete(key);drafts.delete(key);if(session?.key===key)session=null;return true;}
        catch(e){btLog('客户资料','删除未完成：'+e.message);alert('删除未完成：'+e.message);return false;}
    }
    function saveTheme() {GM_setValue(THEME_KEY,theme).catch(()=>setStatus('主题设置未保存'));}

    function stopTimer() {
        clearInterval(timeInterval);
        timeInterval = null;
    }

    function collapsePanel() {
        collapsed = true;
        panel?.classList.add('collapsed');
        stopTimer();
        flushSession();
        syncCrmState();
    }
    // Beyond 侧边栏：右侧“客户”按钮通过事件打开/收起本面板；面板状态写在 <html data-bt-crm> 上，用于停靠布局。
    function syncCrmState() {
        const root = document.documentElement, v = collapsed ? '' : 'open';
        if ((root.getAttribute('data-bt-crm') || '') === v) return;
        if (v) root.setAttribute('data-bt-crm', v); else root.removeAttribute('data-bt-crm');
        try { document.dispatchEvent(new CustomEvent('bt-crm-state', { detail: v })); } catch {}
    }
    document.addEventListener('bt-crm-command', e => {
        const cmd = e.detail;
        try { ensureUI(); } catch { return; }
        if (!panel) return;
        const open = cmd === 'open' || (cmd === 'toggle' && collapsed);
        if (open === !collapsed) return;
        if (open) { collapsed = false; panel.classList.remove('collapsed'); refresh(); syncCrmState(); }
        else collapsePanel();
    });

    // ===== 弹层 =====
    function openOverlay(id, maxWidth) {
        document.querySelectorAll('[data-crm-overlay]').forEach(n => n.remove());
        const overlay = make('div', null, document.documentElement);
        overlay.id = id;
        overlay.setAttribute('data-crm-overlay', '1');
        overlay.setAttribute(OWNED, '1');
        overlay.className = 'crm-overlay';
        const box = make('div', null, overlay);
        box.className = 'crm-dialog';
        box.style.maxWidth = maxWidth + 'px';
        overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
        return { overlay, box };
    }

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') document.querySelectorAll('[data-crm-overlay]').forEach(n => n.remove());
    }, true);

    function lastActivity(c) { return c.records[0]?.time || 0; }

    function showContactList() {
        const all = loadAll();
        const keys = Object.keys(all).filter(k => isObj(all[k]));
        if (!keys.length) {
            alert('存储中没有客户记录');
            return;
        }
        const contacts = keys
            .map(key => ({ key, c: normalizeContact(all[key]) }))
            .sort((a, b) => lastActivity(b.c) - lastActivity(a.c));

        const { overlay, box } = openOverlay('crm-overlay', 500);
        make('h3', `已存储 ${keys.length} 位客户`, box).className = 'crm-dialog-title';

        const list = make('div', null, box);
        list.className = 'crm-list';

        for (const { key, c } of contacts) {
            const name = crmListName(key, c);

            const item = make('div', null, list);
            item.className = 'crm-list-item';

            const info = make('div', null, item);
            info.className = 'crm-li-info';
            make('div', name.length > 30 ? name.slice(0, 30) + '...' : name, info).className = 'crm-li-name';
            make('div', `${c.records.length} 条跟进`, info).className = 'crm-li-meta';

            const btns = make('div', null, item);
            btns.className = 'crm-li-actions';

            const viewBtn = make('button', '查看', btns);
            viewBtn.className = 'crm-btn small secondary';
            viewBtn.addEventListener('click', e => {
                e.stopPropagation();
                showContactDetail(key, c);
            });

            const importBtn = make('button', '导入到当前', btns);
            importBtn.className = 'crm-btn small secondary';
            importBtn.addEventListener('click', async e => {
                e.stopPropagation();
                const cur = getCurrentName();
                if (!cur) return alert('请先打开一个聊天');
                if (cur === key) return alert('这就是当前联系人，无需导入');
                if (!confirm(`将 "${name}" 的信息合并到当前联系人 "${crmShownName(cur, getCurrentLabel())}"？\n只补充当前为空的字段，跟进记录合并去重，不会覆盖已有内容。`)) return;
                if (await mutateContact(cur, target => mergeInto(target, all[key]))) {
                    overlay.remove();
                    alert('导入成功');
                    if (!collapsed) refresh();
                }
            });

            const delBtn = make('button', '删除', btns);
            delBtn.className = 'crm-btn small danger';
            delBtn.addEventListener('click', async e => {
                e.stopPropagation();
                if (!confirm(`确认删除 "${name}" 的所有数据？`)) return;
                if (!await deleteContact(key)) return;
                overlay.remove();
                if (!collapsed && key === currentChat) refresh();
                showContactList();
            });
        }

        const closeBtn = make('button', '关闭', box);
        closeBtn.className = 'crm-btn secondary crm-block';
        closeBtn.addEventListener('click', () => overlay.remove());
    }

    function showContactDetail(key, contact) {
        const { overlay, box } = openOverlay('crm-detail-overlay', 450);

        make('h3', crmListName(key, contact), box).className = 'crm-dialog-title';

        const fields = [
            ['电话', contact.phone],
            ['职业', contact.job],
            ['平台ID', contact.platformId],
            ['邮箱', contact.email],
            ['时区', contact.timezone],
            ['城市', contact.city],
            ['备注', contact.notes]
        ];

        for (const [label, value] of fields) {
            if (!value) continue;
            const row = make('div', null, box);
            row.className = 'crm-detail-row';
            make('span', label, row).className = 'crm-detail-label';
            make('span', value, row);
        }

        if (contact.records.length) {
            make('h4', `跟进记录 (${contact.records.length})`, box).className = 'crm-dialog-sub';
            for (const r of contact.records.slice(0, 5)) {
                const item = make('div', null, box);
                item.className = 'crm-rec2';
                make('small', formatTime(r.time), item);
                make('div', r.content, item);
            }
            if (contact.records.length > 5) {
                make('div', `还有 ${contact.records.length - 5} 条`, box).className = 'crm-stats';
            }
        }

        const btns = make('div', null, box);
        btns.className = 'crm-dialog-actions';

        const backBtn = make('button', '返回列表', btns);
        backBtn.className = 'crm-btn secondary';
        backBtn.addEventListener('click', () => { overlay.remove(); showContactList(); });

        const closeBtn = make('button', '关闭', btns);
        closeBtn.className = 'crm-btn';
        closeBtn.addEventListener('click', () => overlay.remove());
    }

    // ===== 导出 / 导入 =====
    async function exportData(prefix = 'wa-crm-backup') {
        await saveSession(session);
        const state=await chrome.storage.local.get(__k(KEY));
        __store[__k(KEY)]=state[__k(KEY)] || {};
        const blob = new Blob([JSON.stringify(loadAll(), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${prefix}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
        a.style.display = 'none';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    function importData() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = e => {
            const file = e.target.files?.[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async ev => {
                try {
                    const imported = JSON.parse(ev.target.result);
                    if (!isObj(imported)) throw Error('文件格式错误：应为客户记录对象');
                    const keys = Object.keys(imported).filter(k => k !== '__proto__' && isObj(imported[k]));
                    if (!keys.length) throw Error('文件中没有有效的客户记录');

                    const mode = prompt(
                        `文件含 ${keys.length} 位客户，当前已存 ${Object.keys(loadAll()).length} 位。\n` +
                        '输入 1 = 合并（推荐，不会删除现有数据）\n' +
                        '输入 2 = 整体替换（会先自动下载一份当前数据的备份）', '1');
                    if (mode === null) return;

                    if (mode.trim() === '2') {
                        await exportData('wa-crm-before-replace');
                        const next = {};
                        for (const k of keys) next[k] = normalizeContact(imported[k]);
                        if (!await writeAll(next)) return;
                    } else if (mode.trim() === '1') {
                        const all = {};
                        for (const k of keys) all[k] = normalizeContact(imported[k]);
                        if (!await writeAll(all,'merge')) return;
                    } else {
                        alert('请输入 1 或 2，已取消');
                        return;
                    }
                    alert('导入成功');
                    if (!collapsed) refresh();
                } catch (err) {
                    alert('导入失败：' + err.message);
                }
            };
            reader.readAsText(file);
        };
        input.click();
    }

    // ===== 页面信息 =====
    // ===== 页面信息（多站点）=====
    // WhatsApp：客户键沿用聊天显示名（兼容已有数据）。
    // Messenger / Instagram：客户键取地址栏里的会话编号，显示名只用于界面——
    // 同名客户不会串档，对方改昵称也不会丢记录。
    const CRM_SITE = (function () {
        const h = location.hostname;
        if (h === 'web.whatsapp.com') return 'wa';
        if (h === 'www.messenger.com' || h === 'www.facebook.com') return 'msgr';
        if (h === 'www.instagram.com' || h === 'instagram.com') return 'ig';
        if (h === 'voice.google.com') return 'gv';
        if (h === 'www.textnow.com') return 'tn';
        if (h === 'web.snapchat.com' || h === 'www.snapchat.com') return 'snap';
        return '';
    })();
    const CRM_FLOAT_STYLE = 'position:fixed;top:calc(var(--ct-bar-h,0px) + 72px);right:12px;z-index:99997;margin:0;box-shadow:0 4px 12px rgba(15,27,45,.12)';
    const CRM_GENERIC = /^(?:chats?|messages?|messenger|instagram|direct|inbox|primary|general|requests?|active now|active today|online|聊天|消息|私信|收件箱|在线|活跃)$/i;
    let crmLabelCache = { key: '', label: '' };
    let crmDebugKey = '';

    function crmThreadKey() {
        const p = location.pathname;
        if (CRM_SITE === 'gv') {
            // https://voice.google.com/u/0/messages?itemId=t.%2B15551234567
            const id = new URLSearchParams(location.search).get('itemId') || '';
            return id ? 'gv:' + id.replace(/^t\./, '') : '';
        }
        if (CRM_SITE === 'snap') {
            const s = p.match(/\/web\/([0-9a-f-]{8,})/i);
            return s ? 'snap:' + s[1] : '';
        }
        if (CRM_SITE === 'tn') {
            const parameter = new URLSearchParams(location.search).get('conversationId');
            if (parameter && /^[a-zA-Z0-9_-]{1,128}$/.test(parameter)) return 'tn:thread:' + parameter;
            const id = p.match(/^\/messaging\/(?:conversations?\/)?([a-zA-Z0-9_-]+)\/?$/)?.[1];
            if (id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && /\d/.test(id) && !/^(?:settings|new|compose)$/i.test(id)) return 'tn:thread:' + id;
            const label = crmGuessLabel();
            if (/^\+?[\d().\s-]+$/.test(label)) {
                const number = label.replace(/[().\s-]/g, '');
                if (/^\+?\d{7,15}$/.test(number)) return 'tn:' + number;
            }
            return '';
        }
        const m = CRM_SITE === 'msgr' ? p.match(/^(?:\/messages)?(?:\/e2ee)?\/t\/([^/?#]+)/)
            : CRM_SITE === 'ig' ? p.match(/^\/direct\/t\/([^/?#]+)/) : null;
        if (!m) return '';
        let id = m[1];
        try { id = decodeURIComponent(id); } catch (e) { /* 保持原样 */ }
        return (CRM_SITE === 'ig' ? 'ig:' : 'msgr:') + id;
    }

    // 尽力读取会话标题；读不到就返回空串（客户键不依赖它）。
    function crmGuessLabel() {
        const main = document.querySelector('[role="main"]') || document.querySelector('main') || (['gv', 'tn', 'snap'].includes(CRM_SITE) ? document.body : null);
        if (!main) return '';
        const top = main.getBoundingClientRect().top;
        for (const el of main.querySelectorAll('h1,h2,h3,[role="heading"]')) {
            if (el.closest('[data-tr-owned],#wa-crm-panel')) continue;
            const r = el.getBoundingClientRect();
            const t = (el.textContent || '').trim();
            if (!r.width || !r.height || r.top < top - 5 || r.top > top + 140 || r.left < window.innerWidth * 0.25) continue;
            if (t.length < 1 || t.length > 60 || CRM_GENERIC.test(t)) continue;
            return t;
        }
        return '';
    }

    let waEvidence='',waReadyAt=0,waRoot=null,waWake=null,waKeyMemo={root:null,quick:'',key:''};
    // lid → phone aliases learned from chats that show both ids; chats the user chose to file by name.
    let waAliases={}, waNameBind={}, waDiagText='', waDiagCopied=false;
    const WA_ALIAS_KEY='bt:wa-lid-alias', WA_BIND_KEY='bt:wa-name-bind';
    const waObj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
    chrome.storage.local.get([WA_ALIAS_KEY,WA_BIND_KEY]).then(r=>{waAliases={...waObj(r[WA_ALIAS_KEY]),...waAliases};waNameBind={...waObj(r[WA_BIND_KEY]),...waNameBind};waKeyMemo={root:null,quick:'',key:''};}).catch(()=>{});
    chrome.storage.onChanged.addListener((ch,area)=>{if(area!=='local')return;if(ch[WA_ALIAS_KEY])waAliases=waObj(ch[WA_ALIAS_KEY].newValue);if(ch[WA_BIND_KEY])waNameBind=waObj(ch[WA_BIND_KEY].newValue);if(ch[WA_ALIAS_KEY]||ch[WA_BIND_KEY])waKeyMemo={root:null,quick:'',key:''};});
    function waLabel() {
        const span=document.querySelector('#main header span[title]') || document.querySelector('#main header span[dir="auto"]');
        return span?.getAttribute('title') || span?.textContent?.trim() || '';
    }
    function getCurrentName() {
        if (CRM_SITE!=='wa') return crmThreadKey();
        const root=document.querySelector('#main');
        if (!root?.querySelector('header') || !globalThis.BTContactKey) return '';
        // Reading every message id is O(messages); only redo it when the chat could have changed.
        const quick=waLabel()+'|'+(root.querySelector('[data-id]')?.getAttribute('data-id')||'');
        let key;
        if(root===waKeyMemo.root&&quick===waKeyMemo.quick)key=waKeyMemo.key;
        else{const ids=[...root.querySelectorAll('[data-id]')].map(n=>n.getAttribute('data-id'));
            const pair=BTContactKey.aliasFrom?.(ids);
            if(pair&&waAliases[pair[0]]!==pair[1]){waAliases={...waAliases,[pair[0]]:pair[1]};chrome.storage.local.set({[WA_ALIAS_KEY]:waAliases}).catch(()=>{});}
            key=BTContactKey.fromEvidence(ids,[...root.querySelectorAll('header a[href]')].map(n=>n.href),waAliases);
            if(!key){const label=waLabel();if(label&&waNameBind[label])key='wa:name:'+label;}
            waKeyMemo={root,quick,key};}
        const evidence=key+'|'+waLabel();
        if(root!==waRoot || evidence!==waEvidence){
            waRoot=root;waEvidence=evidence;waReadyAt=Date.now()+750;
            clearTimeout(waWake);waWake=setTimeout(onDomChange,800);return '';
        }
        return Date.now()>=waReadyAt?key:'';
    }

    function waDiagnostics() {
        const root=document.querySelector('#main'), mask=v=>String(v).replace(/[A-F0-9]{12,}/gi,h=>'<hex'+h.length+'>').replace(/[0-9]+/g,d=>'#'+d.length).slice(0,90);
        const ids=root?[...root.querySelectorAll('[data-id]')].map(n=>n.getAttribute('data-id')):[];
        const where=new Map();
        if(root)for(const el of root.querySelectorAll('*')){for(const a of el.attributes){if(/@(?:c\.us|lid|g\.us|s\.whatsapp\.net)|wa\.me\//.test(a.value)){const k=el.tagName.toLowerCase()+'['+a.name+']';if(!where.has(k))where.set(k,mask(a.value));}}if(where.size>=10)break;}
        return ['BT-WA-DIAG v1',location.host+location.pathname,'main:'+!!root+' header:'+!!root?.querySelector('header')+' label:'+waLabel().length+'字',
            'rows:'+(root?root.querySelectorAll('[role="row"]').length:0)+' data-id:'+ids.length+' in/out:'+(root?root.querySelectorAll('.message-in,.message-out').length:0),
            'shapes:',...(BTContactKey.describe?BTContactKey.describe(ids):[]),'id-like attributes:',...[...where].map(([k,v])=>k+' = '+v),
            'aliases:'+Object.keys(waAliases).length+' name-bind:'+Object.keys(waNameBind).length].join('\n');
    }

    // 只用于显示。
    function getCurrentLabel() {
        if (CRM_SITE === 'wa') {const label=waLabel();crmLabelCache={key:getCurrentName(),label};return label;}
        const key = crmThreadKey();
        if (!key) { crmLabelCache = { key: '', label: '' }; return ''; }
        const label = crmGuessLabel();
        crmLabelCache = { key: key, label: label };
        try {
            if (crmDebugKey !== key + '|' + label && localStorage.getItem('bt-guard-debug') === '1') {
                crmDebugKey = key + '|' + label;
                console.log('[BT-CRM]', { site: CRM_SITE, key: key, label: label });
            }
        } catch (e) { /* 忽略 */ }
        return label;
    }

    // 标题 / 列表里显示什么：实时标题 > 资料姓名 > 上次记下的标题 > 会话编号。
    function crmShownName(key, label) {
        if (CRM_SITE === 'wa' && key === label) return label || key;
        if (label) return label;
        const c = loadAll()[key];
        return (isObj(c) && (str(c.name) || str(c.siteLabel))) || key.replace(/^(?:ig|msgr|wa|gv|tn|snap):/, '#');
    }

    function crmListName(key, c) {
        const base = str(c.name) || str(c.siteLabel) || key.replace(/^(?:ig|msgr|wa|gv|tn|snap):/, '#');
        const tag = key.indexOf('ig:') === 0 ? 'Instagram' : key.indexOf('msgr:') === 0 ? 'Messenger' : key.indexOf('wa:') === 0 ? 'WhatsApp' : key.indexOf('gv:') === 0 ? 'Google Voice' : key.indexOf('tn:') === 0 ? 'TextNow' : key.indexOf('snap:') === 0 ? 'Snapchat' : '旧版资料';
        return tag ? '[' + tag + '] ' + base : base;
    }

    // 会话标题常常晚一点才渲染出来：稍后补一次，只改面板标题，不重绘面板（避免打断输入）。
    function crmRetitle(key) {
        if (CRM_SITE === 'wa') return;
        for (const ms of [1200, 4000]) {
            setTimeout(function () {
                if (currentChat !== key || !crmTitle) return;
                const l = getCurrentLabel();
                if (!l) return;
                const t = crmShownName(key, l);
                crmTitle.textContent = '跟进记录 · ' + (t.length > 18 ? t.slice(0, 18) + '…' : t);
            }, ms);
        }
    }

    function isChatOpen() {
        return !!getCurrentName();
    }

    function formatTime(ts) {
        const d = new Date(ts);
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    function validTz(tz) {
        try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; }
        catch { return false; }
    }

    function getLocalTime(tz) {
        if (!tz) return '';
        try {
            return new Date().toLocaleString('zh-CN', {
                timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit',
                hour12: false, weekday: 'short', month: 'numeric', day: 'numeric'
            });
        } catch { return ''; }
    }

    // ===== 天气（带缓存、超时、状态码校验）=====
    function fetchWeather(city, callback) {
        if (!city) return callback(null);
        const cacheKey = city.toLowerCase();
        const hit = weatherCache.get(cacheKey);
        if (hit && Date.now() - hit.t < 20 * 60 * 1000) return callback(hit.w);

        let settled = false;
        const finish = w => {
            if (settled) return;
            settled = true;
            if (w) weatherCache.set(cacheKey, { t: Date.now(), w });
            callback(w);
        };
        const fail = () => finish(null);
        const get = (url, ok) => GM.xmlHttpRequest({
            method: 'GET', url, timeout: 10000,
            onload(res) {
                if (res.status < 200 || res.status >= 300) return fail();
                try { ok(JSON.parse(res.responseText)); } catch { fail(); }
            },
            onerror: fail,
            ontimeout: fail
        });

        get(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh`, geo => {
            const g = geo.results?.[0];
            if (!g) return fail();
            get(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,weather_code&timezone=auto`, weather => {
                const temp = weather.current?.temperature_2m;
                if (!Number.isFinite(temp)) return fail();
                finish({
                    city: g.name,
                    temp,
                    desc: weatherCodeToText(weather.current.weather_code),
                    tz: typeof g.timezone === 'string' ? g.timezone : ''
                });
            });
        });
    }

    function weatherCodeToText(code) {
        const map = {
            0: '晴', 1: '基本晴', 2: '多云', 3: '阴', 45: '雾', 48: '雾凇',
            51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨',
            61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
            71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
            80: '阵雨', 81: '较强阵雨', 82: '暴雨', 85: '阵雪', 86: '强阵雪',
            95: '雷暴', 96: '雷暴伴冰雹', 99: '雷暴伴冰雹'
        };
        return map[code] || '';
    }

    function getStyles() {
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const bg = dark ? '#1b2028' : '#f6f8fb';
        const bg2 = dark ? '#242b35' : '#ffffff';
        const bg3 = dark ? '#364150' : '#e1e7ef';
        const text = dark ? '#e2e9f3' : '#243247';
        const text2 = dark ? '#a1aec0' : '#68778c';
        const border = dark ? '#364150' : '#e1e7ef';
        const accent = '#1a73e8';

        return `
/* Beyond Translator UI 5 · customer follow-up panel. Same tokens as the translator toolbar. */
#wa-crm-toggle, #wa-crm-panel, .crm-overlay {
    --c-font: "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
    --c-bg: ${dark ? '#111823' : '#f6f8fb'}; --c-surface: ${dark ? '#161f2c' : '#ffffff'}; --c-subtle: ${dark ? '#1c2737' : '#f1f4f8'};
    --c-hover: ${dark ? '#233044' : '#e9eef5'}; --c-line: ${dark ? '#263243' : '#e3e8ef'}; --c-line2: ${dark ? '#34445a' : '#cbd3de'};
    --c-text: ${dark ? '#e7edf5' : '#0f1b2d'}; --c-text2: ${dark ? '#a9b6c7' : '#4a5a70'}; --c-text3: ${dark ? '#7f8da1' : '#7a889c'};
    --c-accent: ${dark ? '#5b93f5' : '#2865d8'}; --c-accent2: ${dark ? '#74a5f8' : '#1f55bd'}; --c-accent-soft: ${dark ? '#1d2f4d' : '#eaf1fd'}; --c-accent-text: ${dark ? '#9cc0ff' : '#1f55bd'};
    --c-danger: ${dark ? '#f08592' : '#c23a4b'}; --c-danger-soft: ${dark ? '#3a1d24' : '#fdecee'}; --c-ok: ${dark ? '#5fcf9f' : '#16805c'};
    --c-ring: 0 0 0 3px ${dark ? 'rgba(91,147,245,.32)' : 'rgba(40,101,216,.22)'};
    --c-chev: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%237a889c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    color-scheme: ${dark ? 'dark' : 'light'};
}
#wa-crm-panel *, .crm-overlay * { box-sizing: border-box; }
.crm-ico { width: 16px; height: 16px; flex: none; display: block; }

/* entry button (in the chat header on WhatsApp, floating elsewhere) */
#wa-crm-toggle {
    display: inline-flex; align-items: center; gap: 6px; flex: none; margin: 0 12px 0 8px; height: 32px; padding: 0 12px;
    border: 1px solid var(--c-line); border-radius: 8px; background: var(--c-surface); color: var(--c-text);
    font: 500 12.5px/1 var(--c-font); white-space: nowrap; cursor: pointer; transition: background-color .12s, border-color .12s;
}
#wa-crm-toggle:hover { background: var(--c-subtle); border-color: var(--c-line2); }
#wa-crm-toggle .crm-ico { color: var(--c-accent); }
#wa-crm-toggle:focus-visible { outline: none; box-shadow: var(--c-ring); }
html.ct-has-bar #wa-crm-toggle { position: fixed !important; top: calc(var(--ct-bar-h, 0px) + 10px) !important; right: 12px !important; left: auto !important; margin: 0 !important; z-index: 99997; box-shadow: 0 4px 12px rgba(15,27,45,.10); }

/* panel shell */
#wa-crm-panel {
    position: fixed; right: 0; top: var(--ct-bar-h, 0px); z-index: 99998; width: min(380px, 100vw); height: calc(100vh - var(--ct-bar-h, 0px));
    display: flex; flex-direction: column; background: var(--c-bg); color: var(--c-text); border-left: 1px solid var(--c-line);
    box-shadow: -12px 0 32px rgba(15,27,45,${dark ? '.4' : '.10'}); font: 13px/1.5 var(--c-font); -webkit-font-smoothing: antialiased;
    transition: transform .22s ease;
}
#wa-crm-panel.collapsed { transform: translateX(100%); box-shadow: none; }
#wa-crm-panel header { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 52px; padding: 0 10px 0 18px; background: var(--c-surface); border-bottom: 1px solid var(--c-line); }
#wa-crm-panel header h3 { margin: 0; min-width: 0; font-size: 14px; font-weight: 650; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#wa-crm-panel header .header-btns { display: flex; gap: 4px; }
#wa-crm-panel header button { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--c-text2); cursor: pointer; }
#wa-crm-panel header button:hover { background: var(--c-hover); color: var(--c-text); }
#wa-crm-status { padding: 6px 18px; font-size: 11.5px; line-height: 1.6; color: var(--c-text3); background: var(--c-surface); border-bottom: 1px solid var(--c-line); white-space: pre-wrap; }
#wa-crm-status:empty { display: none; }
#wa-crm-body { flex: 1; overflow-y: auto; padding: 12px 12px 24px; scrollbar-width: thin; scrollbar-color: var(--c-line2) transparent; }

/* sections are cards */
#wa-crm-body .crm-sec { background: var(--c-surface); border: 1px solid var(--c-line); border-radius: 12px; padding: 14px; margin-bottom: 10px; }
#wa-crm-panel .crm-h3 { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; padding: 0; border: 0; font-size: 13px; font-weight: 650; color: var(--c-text); }

/* fields */
#wa-crm-body label { display: block; margin: 10px 0 0; font-size: 12px; font-weight: 500; color: var(--c-text2); letter-spacing: 0; text-transform: none; }
#wa-crm-body label > input, #wa-crm-body label > textarea, #wa-crm-body label > select { display: block; margin-top: 5px; }
#wa-crm-body input, #wa-crm-body textarea, #wa-crm-body select {
    width: 100%; min-height: 34px; padding: 7px 10px; background: var(--c-surface); color: var(--c-text);
    border: 1px solid var(--c-line); border-radius: 8px; font: 13px/1.5 var(--c-font); transition: border-color .12s;
}
#wa-crm-body select { -webkit-appearance: none; appearance: none; padding-right: 28px; background: var(--c-surface) var(--c-chev) no-repeat right 10px center; }
#wa-crm-body input:hover, #wa-crm-body textarea:hover, #wa-crm-body select:hover { border-color: var(--c-line2); }
#wa-crm-body input:focus, #wa-crm-body textarea:focus, #wa-crm-body select:focus { outline: none; border-color: var(--c-accent); box-shadow: var(--c-ring); }
#wa-crm-body textarea { min-height: 72px; resize: vertical; }
#wa-crm-panel .crm-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
#wa-crm-panel .crm-fields > label:nth-child(-n+2) { margin-top: 0; }

/* customer clock card */
#wa-crm-body .crm-clock { background: var(--c-accent-soft); border-color: transparent; }
#wa-crm-body .crm-clock label { margin-top: 0; color: var(--c-accent-text); }
#wa-crm-body .crm-clock select { background-color: var(--c-surface); border-color: transparent; }
#wa-crm-panel .crm-localtime { margin: 10px 0 0; min-height: 0; font-size: 15px; font-weight: 650; letter-spacing: -.01em; color: var(--c-text); font-variant-numeric: tabular-nums; }
#wa-crm-panel .crm-localtime:empty { display: none; }
#wa-crm-panel .crm-weather-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
#wa-crm-panel .crm-weather { margin: 0; font-size: 12.5px; color: var(--c-text2); min-width: 0; }
#wa-crm-panel .crm-weather-row .crm-btn { margin-left: auto; }
#wa-crm-panel .crm-small { display: block; margin: 8px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--c-text3); }

/* buttons */
#wa-crm-panel .crm-btn, .crm-overlay .crm-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; min-height: 0; padding: 0 14px; margin: 0;
    border: 1px solid var(--c-accent); border-radius: 8px; background: var(--c-accent); color: #fff; font: 600 12.5px/1 var(--c-font);
    cursor: pointer; white-space: nowrap; box-shadow: none; transition: background-color .12s, border-color .12s;
}
#wa-crm-panel .crm-btn:hover, .crm-overlay .crm-btn:hover { background: var(--c-accent2); border-color: var(--c-accent2); }
#wa-crm-panel .crm-btn.small, .crm-overlay .crm-btn.small { height: 28px; padding: 0 10px; font-size: 12px; font-weight: 500; }
#wa-crm-panel .crm-btn.secondary, .crm-overlay .crm-btn.secondary { background: var(--c-surface); color: var(--c-text); border-color: var(--c-line); }
#wa-crm-panel .crm-btn.secondary:hover, .crm-overlay .crm-btn.secondary:hover { background: var(--c-subtle); border-color: var(--c-line2); }
#wa-crm-panel .crm-btn.danger, .crm-overlay .crm-btn.danger { background: transparent; color: var(--c-danger); border-color: transparent; }
#wa-crm-panel .crm-btn.danger:hover, .crm-overlay .crm-btn.danger:hover { background: var(--c-danger-soft); }
#wa-crm-panel .crm-btn:disabled { opacity: .5; cursor: default; }
#wa-crm-panel .crm-btn:focus-visible, .crm-overlay .crm-btn:focus-visible, #wa-crm-panel header button:focus-visible { outline: none; box-shadow: var(--c-ring); }
#wa-crm-panel .crm-block, .crm-overlay .crm-block { display: flex; width: 100%; margin-top: 8px; }
#wa-crm-panel .crm-controls { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--c-line); }

/* follow-up composer + timeline */
#wa-crm-panel .crm-composer { display: flex; flex-direction: column; gap: 8px; }
#wa-crm-panel .crm-composer textarea { min-height: 64px; }
#wa-crm-panel .crm-composer .crm-btn { align-self: flex-end; }
#wa-crm-panel .crm-timeline { margin-top: 12px; }
#wa-crm-panel .crm-timeline .crm-rec2 { position: relative; margin: 0; padding: 0 0 14px 18px; border: 0; border-radius: 0; background: none; box-shadow: none; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.6; }
#wa-crm-panel .crm-timeline .crm-rec2::before { content: ""; position: absolute; left: 3px; top: 6px; width: 7px; height: 7px; border-radius: 50%; background: var(--c-accent); }
#wa-crm-panel .crm-timeline .crm-rec2::after { content: ""; position: absolute; left: 6px; top: 17px; bottom: 2px; width: 1px; background: var(--c-line2); }
#wa-crm-panel .crm-timeline .crm-rec2:last-child::after { display: none; }
#wa-crm-panel .crm-rec2 small { display: block; margin-bottom: 2px; font-size: 11.5px; color: var(--c-text3); }
#wa-crm-panel .crm-rec2 > .crm-btn { margin: 6px 4px 0 0; height: 24px; padding: 0 8px; font-size: 11.5px; border-color: transparent; background: transparent; color: var(--c-text3); }
#wa-crm-panel .crm-rec2 > .crm-btn:hover { background: var(--c-hover); color: var(--c-text); border-color: transparent; }
#wa-crm-panel .crm-rec2 textarea { margin: 4px 0 6px; }
#wa-crm-panel .crm-rec2 > div > button { margin: 0 6px 0 0; }
#wa-crm-panel .crm-empty, .crm-overlay .crm-empty { margin: 8px 0 0; padding: 14px; text-align: center; font-size: 12.5px; color: var(--c-text3); border: 1px dashed var(--c-line2); border-radius: 10px; }
#wa-crm-panel .crm-empty-lg { margin: 24px 0 8px; padding: 28px 18px; line-height: 1.7; }

/* backup + stats */
#wa-crm-panel .crm-backup { margin: 0; padding: 0 14px; border: 1px solid var(--c-line); border-radius: 12px; background: var(--c-surface); }
#wa-crm-panel .crm-backup[open] { padding-bottom: 14px; }
#wa-crm-panel .crm-backup summary { display: flex; align-items: center; gap: 8px; min-height: 44px; cursor: pointer; list-style: none; font-size: 12.5px; font-weight: 600; color: var(--c-text2); }
#wa-crm-panel .crm-backup summary::-webkit-details-marker { display: none; }
#wa-crm-panel .crm-backup summary::before { content: ""; width: 10px; height: 6px; background: var(--c-chev) no-repeat center; transform: rotate(-90deg); transition: transform .15s; }
#wa-crm-panel .crm-backup[open] summary::before { transform: none; }
#wa-crm-panel .crm-backup .crm-btn { margin: 0 6px 6px 0; }
#wa-crm-panel .crm-stats, .crm-overlay .crm-stats { margin-top: 12px; text-align: center; font-size: 11.5px; color: var(--c-text3); }

/* dialogs (all customers / customer detail) */
.crm-overlay { position: fixed; inset: 0; z-index: 999999; display: flex; align-items: center; justify-content: center; padding: 16px; background: rgba(10,18,32,${dark ? '.6' : '.42'}); font: 13px/1.5 var(--c-font); color: var(--c-text); }
.crm-overlay .crm-dialog { width: 100%; max-height: 80vh; overflow: auto; padding: 20px; background: var(--c-surface); color: var(--c-text); border: 1px solid var(--c-line); border-radius: 14px; box-shadow: 0 24px 64px rgba(10,18,32,.28), 0 2px 8px rgba(10,18,32,.08); }
.crm-overlay .crm-dialog-title { margin: 0 0 14px; font-size: 15px; font-weight: 650; letter-spacing: -.01em; }
.crm-overlay .crm-dialog-sub { margin: 16px 0 8px; font-size: 13px; font-weight: 650; }
.crm-overlay .crm-list { max-height: 360px; overflow-y: auto; margin: 0 -8px; }
.crm-overlay .crm-list-item { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 8px; border-radius: 8px; border-bottom: 1px solid var(--c-line); }
.crm-overlay .crm-list-item:last-child { border-bottom: 0; }
.crm-overlay .crm-list-item:hover { background: var(--c-subtle); }
.crm-overlay .crm-li-info { min-width: 0; }
.crm-overlay .crm-li-name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.crm-overlay .crm-li-meta { font-size: 12px; color: var(--c-text3); }
.crm-overlay .crm-li-actions { display: flex; gap: 4px; flex-shrink: 0; }
.crm-overlay .crm-detail-row { display: grid; grid-template-columns: 64px 1fr; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--c-line); white-space: pre-wrap; overflow-wrap: anywhere; }
.crm-overlay .crm-detail-label { color: var(--c-text3); font-size: 12px; }
.crm-overlay .crm-rec2 { margin: 6px 0; padding: 10px 12px; border-radius: 8px; background: var(--c-subtle); white-space: pre-wrap; overflow-wrap: anywhere; }
.crm-overlay .crm-rec2 small { display: block; margin-bottom: 2px; font-size: 11.5px; color: var(--c-text3); }
.crm-overlay .crm-dialog-actions { display: flex; gap: 8px; margin-top: 16px; }
.crm-overlay .crm-dialog-actions .crm-btn { flex: 1; }

@media (max-height: 760px) { #wa-crm-body .crm-sec { padding: 12px; } #wa-crm-panel header { min-height: 46px; } }
@media (max-width: 640px) { #wa-crm-panel .crm-fields { grid-template-columns: 1fr; } }
@media (prefers-reduced-motion: reduce) { #wa-crm-panel, #wa-crm-panel *, #wa-crm-toggle { transition: none !important; } }

/* PRODUCT_UI_R1_BEGIN */
#ct-ui,.ct-row,#wa-crm-panel,.crm-overlay,#wa-crm-toggle,#bt-translation-productivity.bt-productivity{--ds-canvas:#f5f6f8;--ds-surface:#ffffff;--ds-sidebar:#f9fafc;--ds-subtle:#f0f3f8;--ds-hover:#e9eef6;--ds-line:#e2e7ef;--ds-line-strong:#cbd3e1;--ds-text:#182237;--ds-secondary:#526078;--ds-muted:#5e6c80;--ds-accent:#496bea;--ds-accent-hover:#3657d3;--ds-accent-soft:#edf1ff;--ds-accent-text:#3655bd;--ds-on-accent:#ffffff;--ds-success:#15785e;--ds-success-soft:#e8f5ee;--ds-warning:#885b17;--ds-warning-soft:#fff4df;--ds-danger:#b93950;--ds-danger-soft:#fcecf0;--ds-outgoing:#edf1ff;--ds-outgoing-text:#243b71;--ds-shadow-sm:0 1px 2px #17233906, 0 2px 5px #17233903;--ds-shadow:0 20px 64px #18233926, 0 2px 8px #1823390d;--ds-overlay:#11182755;--ds-scrollbar:#bdc6d6;--ds-purple:#7450b8;--ds-purple-soft:#f0ebfb;--ds-teal:#14717d;--ds-teal-soft:#e7f3f5;--ds-font:"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;--ds-ring:0 0 0 3px color-mix(in srgb,var(--ds-accent) 14%,transparent);--ds-radius-small:6px;--ds-radius-control:8px;--ds-radius-card:12px;--ds-radius-dialog:16px;--ds-space-1:4px;--ds-space-2:8px;--ds-space-3:12px;--ds-space-4:16px;--ds-space-5:20px;--ds-space-6:24px;--ds-space-7:32px;--b-font:var(--ds-font);--b-bg:var(--ds-canvas);--b-surface:var(--ds-surface);--b-subtle:var(--ds-subtle);--b-hover:var(--ds-hover);--b-line:var(--ds-line);--b-line-strong:var(--ds-line-strong);--b-text:var(--ds-text);--b-text-2:var(--ds-secondary);--b-text-3:var(--ds-muted);--b-accent:var(--ds-accent);--b-accent-hover:var(--ds-accent-hover);--b-accent-soft:var(--ds-accent-soft);--b-accent-text:var(--ds-accent-text);--b-ok:var(--ds-success);--b-ok-soft:var(--ds-success-soft);--b-warn:var(--ds-warning);--b-danger:var(--ds-danger);--b-danger-soft:var(--ds-danger-soft);--b-shadow:var(--ds-shadow);--b-ring:var(--ds-ring);--c-font:var(--ds-font);--c-bg:var(--ds-canvas);--c-surface:var(--ds-surface);--c-subtle:var(--ds-subtle);--c-line:var(--ds-line);--c-text:var(--ds-text);--c-text2:var(--ds-secondary);--c-text3:var(--ds-muted);--c-accent:var(--ds-accent);--c-accent2:var(--ds-accent-hover);--c-accent-soft:var(--ds-accent-soft);--c-accent-text:var(--ds-accent-text);--c-line2:var(--ds-line-strong);--c-hover:var(--ds-hover);--c-danger:var(--ds-danger);--c-danger-soft:var(--ds-danger-soft);--c-ok:var(--ds-success);--c-ring:var(--ds-ring);}
@media(prefers-color-scheme:dark){#ct-ui,.ct-row,#wa-crm-panel,.crm-overlay,#wa-crm-toggle,#bt-translation-productivity.bt-productivity{--ds-canvas:#101216;--ds-surface:#1a1d23;--ds-sidebar:#15181d;--ds-subtle:#22262e;--ds-hover:#2a303b;--ds-line:#2d3440;--ds-line-strong:#475266;--ds-text:#eef1f7;--ds-secondary:#b0bacb;--ds-muted:#929eb2;--ds-accent:#91a9ff;--ds-accent-hover:#afc0ff;--ds-accent-soft:#26334f;--ds-accent-text:#becdff;--ds-on-accent:#122142;--ds-success:#73d3b0;--ds-success-soft:#18392e;--ds-warning:#edc481;--ds-warning-soft:#382d1d;--ds-danger:#f59eaf;--ds-danger-soft:#40252f;--ds-outgoing:#293b61;--ds-outgoing-text:#ecf1ff;--ds-shadow-sm:0 1px 2px #0003, inset 0 1px 0 #ffffff03;--ds-shadow:0 24px 72px #0008, 0 2px 10px #0004;--ds-overlay:#03060ba6;--ds-scrollbar:#4c586b;--ds-purple:#bda3f4;--ds-purple-soft:#2d2640;--ds-teal:#79ced8;--ds-teal-soft:#1b353c;--ds-font:"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;--ds-ring:0 0 0 3px color-mix(in srgb,var(--ds-accent) 14%,transparent);--ds-radius-small:6px;--ds-radius-control:8px;--ds-radius-card:12px;--ds-radius-dialog:16px;--ds-space-1:4px;--ds-space-2:8px;--ds-space-3:12px;--ds-space-4:16px;--ds-space-5:20px;--ds-space-6:24px;--ds-space-7:32px;}}
/* R7 styles are restricted to owned extension UI, never to the host website. */
#bt-rail{padding-top:14px;border-left:1px solid var(--b-line);background:var(--b-surface);box-shadow:none}
#ct-ui #bt-rail .bt-rail-btn{border-radius:8px;font:11px/1.5 var(--b-font);color:var(--b-text-2)}#ct-ui #bt-rail .bt-rail-btn:hover{background:var(--b-hover);color:var(--b-text)}
#ct-ui #bt-rail .bt-rail-btn[aria-pressed=true]{background:var(--b-accent-soft);color:var(--b-accent-text)}
#ct-ui .ct-panel{border:1px solid var(--b-line-strong);border-radius:12px;background:var(--b-surface);color:var(--b-text);font:13px/1.65 var(--b-font);box-shadow:var(--b-shadow)}
#ct-ui button,#ct-ui input,#ct-ui select,#ct-ui textarea{border-radius:8px;font:12px/1.6 var(--b-font);box-shadow:none}
#ct-ui input,#ct-ui select,#ct-ui textarea{border-color:var(--b-line-strong);background-color:var(--b-subtle);color:var(--b-text)}
#ct-ui button.bt-primary{border-color:transparent;background:var(--b-accent);color:var(--ds-on-accent)}#ct-ui button:disabled{opacity:.45}
#ct-ui :focus-visible{outline:2px solid var(--b-accent);outline-offset:2px}
#ct-settings .settings-heading{padding-top:20px;padding-bottom:18px;border-bottom:1px solid var(--b-line);background:var(--b-surface);font-size:18px;font-weight:650}
#ct-settings .key-card{border:1px solid var(--b-line);border-radius:10px;background:var(--b-subtle);box-shadow:none}
#ct-settings .settings-actions{border-top:1px solid var(--b-line);background:var(--b-surface)}
#wa-crm-panel{border-left:1px solid var(--c-line);background:var(--c-bg);color:var(--c-text);box-shadow:none}
#wa-crm-panel header{padding:0 12px 0 20px;min-height:58px;border-bottom:1px solid var(--c-line);background:var(--c-surface)}#wa-crm-panel header h3{font-size:15px;line-height:1.5;font-weight:650}
#wa-crm-body{padding:14px 14px 24px}#wa-crm-panel .crm-sec{padding:16px;border:1px solid var(--c-line);border-radius:10px;background:var(--c-surface);box-shadow:none}
#wa-crm-panel .crm-h3{font-size:13px;font-weight:650}.crm-overlay .crm-dialog-title{font-size:18px;font-weight:650}
#wa-crm-panel input,#wa-crm-panel textarea,#wa-crm-panel select,.crm-overlay input,.crm-overlay textarea{border:1px solid var(--c-line2);border-radius:8px;background:var(--c-subtle);color:var(--c-text);font-family:var(--c-font)}
#wa-crm-panel .crm-btn,.crm-overlay .crm-btn{border-radius:8px;font-weight:550;box-shadow:none;color:var(--ds-on-accent)}
#wa-crm-panel .crm-btn.secondary,.crm-overlay .crm-btn.secondary{background:var(--c-surface);border-color:var(--c-line2);color:var(--c-text)}
#wa-crm-panel .crm-btn.danger,.crm-overlay .crm-btn.danger{color:var(--c-danger)}
#wa-crm-panel .crm-rec2>.crm-btn{color:var(--c-text3)}
.crm-overlay{background:var(--ds-overlay)}.crm-overlay .crm-dialog{border:1px solid var(--c-line2);border-radius:16px;box-shadow:var(--ds-shadow)}
#bt-translation-productivity.bt-productivity{border-color:var(--ds-line-strong);border-radius:14px;background:var(--ds-surface);color:var(--ds-text);font-family:var(--ds-font);box-shadow:var(--ds-shadow)}
html #bt-translation-productivity.bt-productivity{--bp-bg:var(--ds-surface);--bp-field:var(--ds-subtle);--bp-text:var(--ds-text);--bp-muted:var(--ds-secondary);--bp-line:var(--ds-line);--bp-accent:var(--ds-accent);font-family:var(--ds-font)}

/* PRODUCT_UI_R1_END */
`;
    }

    function applyTheme() {
        const styleEl = document.getElementById('wa-crm-style');
        if (styleEl) styleEl.textContent = getStyles();
    }

    // Fixed, code-owned line icons (no HTML parsing).
    function crmIcon(name, parent) {
        const paths = {
            clipboard: ['M9 3h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M16 4.5h1.5A1.5 1.5 0 0 1 19 6v13.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V6a1.5 1.5 0 0 1 1.5-1.5H8', 'M9 11h6', 'M9 15h4'],
            close: ['M6 6l12 12', 'M18 6 6 18']
        }[name] || [];
        const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
        for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['class', 'crm-ico']]) svg.setAttribute(k, v);
        for (const d of paths) { const n = document.createElementNS(ns, 'path'); n.setAttribute('d', d); svg.append(n); }
        parent.prepend(svg);
        return svg;
    }

    function ensureUI() {
        if (btSignInPage()) return;   // R48：登录页上不装面板
        if (document.getElementById('wa-crm-panel')) return;

        const style = make('style', null, document.head || document.documentElement);
        style.id = 'wa-crm-style';
        style.textContent = getStyles();

        toggle = make('button', '跟进记录');
        crmIcon('clipboard', toggle);
        toggle.id = 'wa-crm-toggle';
        toggle.setAttribute(OWNED, '1');
        toggle.addEventListener('click', () => {
            collapsed = !collapsed;
            panel.classList.toggle('collapsed', collapsed);
            if (collapsed) { stopTimer(); flushSession(); }
            else refresh();
            syncCrmState();
        });

        panel = make('div', null, document.documentElement);
        panel.id = 'wa-crm-panel';
        panel.setAttribute(OWNED, '1');
        panel.classList.add('collapsed');

        const header = make('header', null, panel);
        crmTitle = make('h3', '跟进记录', header);

        const headerBtns = make('div', null, header);
        headerBtns.className = 'header-btns';

        const closeBtn = make('button', null, headerBtns);
        closeBtn.title = '收起'; closeBtn.setAttribute('aria-label', '收起跟进面板');
        crmIcon('close', closeBtn);
        closeBtn.addEventListener('click', collapsePanel);

        statusEl = make('div', null, panel);
        statusEl.id = 'wa-crm-status';
        const body = make('div', null, panel);
        body.id = 'wa-crm-body';
    }

    function updateToggleVisibility() {
        if (!toggle) return;
        if (CRM_SITE === 'wa') {
            const header = document.querySelector('#main header');
            if (!header) { if (!collapsed) collapsePanel(); return; }
            if (toggle.parentElement !== header) header.append(toggle);
            return;
        }
        // Messenger / Instagram 没有稳定的标题栏可挂：用悬浮按钮，只在打开了具体会话时显示。
        const open = !!getCurrentName();
        if (!open && !collapsed) collapsePanel();
        if (toggle.parentElement !== document.documentElement) document.documentElement.append(toggle);
        const css = CRM_FLOAT_STYLE + (open ? '' : ';display:none');
        if (toggle.style.cssText !== css) toggle.style.cssText = css;
    }

    // ===== 跟进面板（字段、按钮和保存方式与 Signal 面板一致）=====
    // ===== 错误日志（UI 5.10）：只记错误和失败提示，存本机 chrome.storage，用户手动导出发给 AI =====
    const BT_UI_VERSION = '5.13.7';
    let btWaDiagLogged = '';
    const btLogKey = 'bt:log:' + location.host + '·客户';
    let btLogBuf = [], btLogTimer = null;
    const btRedact = s => String(s ?? '').replace(/((?:authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|session[-_]?key|password|secret)[\"']?\s*[:=]\s*[\"']?)(?:Bearer\s+)?[^\s\"'&,}]+/gi, '$1[密钥已隐藏]').replace(/\bBearer\s+[^\s\"'&,}]+/gi, 'Bearer [密钥已隐藏]').replace(/\b(?:sk|rk|pk|gsk|xai|AIza)[-_A-Za-z0-9]{8,}/g, '[密钥已隐藏]').replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[长串已隐藏]').slice(0, 600);
    function btLog(level, msg) {
        btLogBuf.push({ t: Date.now(), l: level, m: btRedact(msg), v: BT_UI_VERSION });
        if (btLogBuf.length > 100) btLogBuf.splice(0, btLogBuf.length - 100);
        if (!btLogTimer) btLogTimer = setTimeout(btLogFlush, 3000);
    }
    async function btLogFlush() {
        clearTimeout(btLogTimer); btLogTimer = null;
        const add = btLogBuf; btLogBuf = [];
        if (!add.length) return;
        try { const cur = (await chrome.storage.local.get(btLogKey))[btLogKey]; await chrome.storage.local.set({ [btLogKey]: (Array.isArray(cur) ? cur : []).concat(add).slice(-200) }); } catch {}
    }
    const btOwnStack = s => /wbx-[a-z-]+\.js|bt-[a-z-]+\.js|chrome-extension:\/\//.test(String(s || ''));
    addEventListener('error', e => { if (btOwnStack(e.filename) || btOwnStack(e.error?.stack)) btLog('error', (e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno + (e.error?.stack ? '\n' + String(e.error.stack).slice(0, 400) : '')); });
    addEventListener('unhandledrejection', e => { if (btOwnStack(e.reason?.stack)) btLog('error', '未处理的异常：' + (e.reason?.message || e.reason) + '\n' + String(e.reason.stack).slice(0, 400)); });
    addEventListener('pagehide', () => { btLogFlush(); });
    function setStatus(text) { if (statusEl) statusEl.textContent = text; if (/失败|错误|异常/.test(String(text))) btLog('客户资料', text); }

    function reportStatus() {
        const s=session;if(!s)return setStatus('');
        setStatus(s.saving?'正在保存…':s.saveError?('保存失败，草稿保留：'+s.saveError):s.dirty?'尚未保存':
          (s.newRecord || Object.keys(s.editing).length)?'草稿尚未添加或保存为记录（仅在本页内存中）':'已保存 · 本机共享客户资料');
    }
    async function saveSession(s) {
        if(!s)return true;
        while(s.saving){if(!await s.saving)return false;}
        if(!s.dirty)return true;
        clearTimeout(s.saveTimer);
        const values=Object.fromEntries([...s.dirtyFields].map(k=>[k,str(s.contact[k]).trim()]));
        s.saveError='';
        s.saving=(async()=>{
            const updated=await mutateContact(s.key,c=>{for(const [k,v] of Object.entries(values))c[k]=v;},s.base);
            if(!updated){s.saveError='请点“立即保存”重试；也可先导出资料／草稿';return false;}
            s.base=normalizeContact(updated);
            for(const [k,v] of Object.entries(values))if(str(s.contact[k]).trim()===v)s.dirtyFields.delete(k);
            s.dirty=!!s.dirtyFields.size;return true;
        })();
        reportStatus();const ok=await s.saving;s.saving=null;reportStatus();
        if(ok&&s.dirty)s.saveTimer=setTimeout(()=>saveSession(s),700);
        return ok;
    }
    function rememberContact(s,updated){const next=normalizeContact(updated);for(const k of s.dirtyFields)next[k]=s.base[k];s.base=next;}
    function flushSession(){return saveSession(session);}
    function touchField(s,key){s.dirtyFields.add(key);s.dirty=true;s.saveError='';reportStatus();clearTimeout(s.saveTimer);s.saveTimer=setTimeout(()=>saveSession(s),700);}

    function clock() {
        if(document.hidden || collapsed)return;
        const node = document.querySelector('#wa-crm-body [data-local-time]');
        if (!node || !session) return;
        const tz = session.contact.timezone;
        if (!tz) { node.textContent = ''; return; }
        try { node.textContent = '当地时间：' + new Date().toLocaleString('zh-CN', { timeZone: tz, hour12: false }); }
        catch { node.textContent = '时区无效，请重新选择'; }
    }

    function downloadJson(value, name) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = name; a.style.display = 'none';
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    const FIELD_KEYS = ['name', 'phone', 'job', 'platformId', 'email', 'city'];

    function importContactFile(s, body) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = async () => {
            try {
                const file = input.files[0];
                if (!file) return;
                if (file.size > 8 * 1024 * 1024) throw Error('导入文件超过 8 MiB');
                const data = JSON.parse(await file.text());
                if (!isObj(data)) throw Error('格式无效');
                if (!data.fields && !Array.isArray(data.records)) {
                    // 整体备份文件：让你自己选导入哪一位
                    const entries = Object.entries(data).filter(([k, v]) => k !== '__proto__' && isObj(v));
                    if (!entries.length) throw Error('文件中没有可导入的联系人资料');
                    const row = make('div', null, body);
                    const sel = make('select', null, row);
                    for (const [k, v] of entries) make('option', v.name || k, sel).value = k;
                    const ok = make('button', '确认导入选中资料', row);
                    ok.type = 'button'; ok.className = 'crm-btn small';
                    ok.addEventListener('click', () => { apply(data[sel.value]); row.remove(); });
                    return;
                }
                apply(data);
            } catch (e) { alert('导入失败：' + e.message); }
        };
        input.click();

        async function apply(source) {
            try {
                if (session !== s || currentChat !== s.key) throw Error('已切换联系人，请重新导入');
                if (!isObj(source)) throw Error('格式无效');
                if (!confirm('将选中的资料合并到当前联系人？仅按你本次选择导入，不按姓名自动匹配。')) return;
                if (!await saveSession(s)) return;
                const fields = isObj(source.fields) ? source.fields : source;
                const note = source.note ?? source.notes;
                const imported = (Array.isArray(source.records) ? source.records : [])
                    .filter(r => isObj(r) && typeof r.content === 'string')
                    .map(r => ({ id: newId(), time: Number.isFinite(Number(r.time)) && Number(r.time) > 0 ? Number(r.time) : Date.now(), content: r.content.slice(0, 100000) }));
                const updated = await mutateContact(s.key, c => {
                    for (const k of [...FIELD_KEYS, 'timezone']) if (typeof fields[k] === 'string') c[k] = fields[k].slice(0, 2000);
                    if (typeof note === 'string') c.notes = note;
                    c.records.push(...imported);
                });
                if (updated) {sessions.delete(s.key);refresh();}
            } catch (e) { alert(e.message); }
        }
    }

    let refreshVersion=0;
    async function refresh() {
        const version=++refreshVersion;
        stopTimer();
        const body = document.getElementById('wa-crm-body');
        if (!body) return;
        if (session && !await saveSession(session)) { /* keep the failed draft in sessions */ }
        if(version!==refreshVersion)return;

        const displayName = getCurrentName();
        body.textContent = '';

        if (!displayName) {
            const waNoId = CRM_SITE==='wa' && !!document.querySelector('#main header') && Date.now() >= waReadyAt;
            const empty = make('div', CRM_SITE==='tn'?'未识别到这个 TextNow 对话的号码或会话编号。为避免同名串档，可在「查看所有客户」中查找旧记录。':CRM_SITE!=='wa'?'请先打开一个聊天':!document.querySelector('#main header')?'请先打开一个聊天':waNoId?'这个聊天没有读到客户编号（WhatsApp 页面里找不到号码）。可以先按聊天名称建档，或复制诊断信息发给 AI。':'正在确认会话编号…', body);
            if (waNoId) {
                const label = waLabel();
                if (btWaDiagLogged !== label) { btWaDiagLogged = label; btLog('客户识别', '没读到 WhatsApp 客户编号\n' + waDiagnostics()); }
                if (label) {
                    const bind=make('button','按聊天名称“'+(label.length>24?label.slice(0,24)+'…':label)+'”建档',body);bind.type='button';bind.className='crm-btn crm-block';
                    bind.title='以后打开同名聊天会自动显示这份资料；改了聊天名称后需要重新建档';
                    bind.onclick=()=>{waNameBind={...waNameBind,[label]:true};chrome.storage.local.set({[WA_BIND_KEY]:waNameBind}).catch(()=>{});waKeyMemo={root:null,quick:'',key:''};waEvidence='';refresh();setTimeout(refresh,900);};
                }
                const diag=make('button','复制识别诊断（发给 AI）',body);diag.type='button';diag.className='crm-btn secondary crm-block';
                diag.onclick=async()=>{
                    const value=waDiagnostics(); diag.disabled=true;
                    let copied=false;
                    try { await GM_setClipboard(value); copied=true; } catch {}
                    if (!diag.isConnected) return;
                    waDiagText=value; waDiagCopied=copied; refresh();
                };
                if (waDiagText) { diag.textContent=waDiagCopied?'已复制，可直接粘贴发给 AI':'复制失败，可选中下方诊断文字手动复制'; const pre=make('pre',waDiagText,body);pre.style.cssText='white-space:pre-wrap;font-size:11px;max-height:220px;overflow:auto;margin-top:8px;user-select:text'; }
            }
            const view=make('button','查看所有客户',body);view.type='button';view.className='crm-btn crm-block';view.onclick=showContactList;
            const backup=make('button','导出全部客户备份',body);backup.type='button';backup.className='crm-btn secondary crm-block';backup.onclick=()=>exportData();
            empty.className = 'crm-empty crm-empty-lg';
            currentChat = null; session = null;
            if (crmTitle) crmTitle.textContent = '跟进记录';
            setStatus('');
            return;
        }

        currentChat = displayName;
        const displayLabel = crmShownName(displayName, getCurrentLabel());
        const s = session = sessions.get(displayName) || {
            key: displayName, base: normalizeContact(loadAll()[displayName]),
            contact: normalizeContact(loadAll()[displayName]),
            dirty: false, dirtyFields: new Set(), saveTimer: null,
            editing: {}, newRecord: drafts.get(displayName) || ''
        };
        for(const [key,old] of sessions)if(key!==displayName&&!old.dirty&&!old.saving&&!old.newRecord&&!Object.keys(old.editing).length)sessions.delete(key);
        sessions.set(displayName,s);
        if (CRM_SITE==='wa' && displayLabel && isObj(loadAll()[displayLabel])) {
            const old=make('button','关联旧版同名资料（需确认）',body);old.className='crm-btn small secondary';old.type='button';
            old.onclick=async()=>{if(!await saveSession(s))return;if(!confirm('请核对客户身份。将旧资料“'+displayLabel+'”合并到当前会话？旧资料会保留，不会按姓名自动关联。'))return;
              if(await mutateContact(s.key,c=>mergeInto(c,loadAll()[displayLabel]))){sessions.delete(s.key);refresh();}};
        }
        if (crmTitle) crmTitle.textContent = '跟进记录 · ' + (displayLabel.length > 18 ? displayLabel.slice(0, 18) + '…' : displayLabel);
        crmRetitle(displayName);
        // UI 5 layout. Elements and handlers are unchanged; only their containers and order differ.
        const secClock = make('section', null, body); secClock.className = 'crm-sec crm-clock';
        const secLog = make('section', null, body); secLog.className = 'crm-sec crm-sec-log';
        const secProfile = make('section', null, body); secProfile.className = 'crm-sec crm-sec-profile';
        make('h3', '客户资料', secProfile).className = 'crm-h3';

        // —— 资料字段 ——
        const fieldsBox = make('div', null, secProfile);
        fieldsBox.className = 'crm-fields';
        for (const [k, label] of [['name', '资料姓名'], ['phone', '电话'], ['job', '职业'], ['platformId', '平台 ID'], ['email', '邮箱'], ['city', '城市']]) {
            const l = make('label', label, fieldsBox), inp = make('input', null, l);
            inp.value = s.contact[k] || '';
            inp.addEventListener('input', () => { s.contact[k] = inp.value; touchField(s, k); });
        }

        // —— 时区 / 当地时间 / 天气（点击才查询）——
        const tzLabel = make('label', '联系人时区', secClock), tz = make('select', null, tzLabel);
        const tzList = TIMEZONES.slice();
        if (s.contact.timezone && !tzList.some(([v]) => v === s.contact.timezone)) tzList.push([s.contact.timezone, s.contact.timezone]);
        for (const [v, tx] of tzList) make('option', tx, tz).value = v;
        tz.value = s.contact.timezone || '';
        tz.addEventListener('change', () => { s.contact.timezone = tz.value; touchField(s, 'timezone'); clock(); });
        const localTime = make('div', null, secClock);
        localTime.className = 'crm-localtime';
        localTime.setAttribute('data-local-time', '1');
        const weatherRow = make('div', null, secClock); weatherRow.className = 'crm-weather-row';
        const weatherText = make('div', null, weatherRow);
        weatherText.className = 'crm-weather';
        const weatherBtn = make('button', '查询当地天气', weatherRow);
        weatherBtn.type = 'button'; weatherBtn.className = 'crm-btn small secondary';
        weatherBtn.addEventListener('click', () => {
            const city = str(s.contact.city).trim();
            if (!city) { weatherText.textContent = '请先填写城市'; return; }
            weatherText.textContent = '查询中…';
            fetchWeather(city, w => {
                if (session !== s || !weatherText.isConnected) return;
                weatherText.textContent = w ? `${w.city}：${w.temp} °C${w.desc ? ' · ' + w.desc : ''}` : '天气获取失败，请核对城市名称';
            });
        });
        make('small', '点击才查询，将城市名称发送给天气服务。请核对返回的地区。', secClock).className = 'crm-small';

        // —— 备注 ——
        const noteLabel = make('label', '联系人备注', secProfile), note = make('textarea', null, noteLabel);
        note.value = s.contact.notes || '';
        note.addEventListener('input', () => { s.contact.notes = note.value; touchField(s, 'notes'); });

        // —— 操作按钮 ——
        const controls = make('div', null, secProfile);
        controls.className = 'crm-controls';
        const cbtn = (text, fn) => {
            const b = make('button', text, controls);
            b.type = 'button'; b.className = 'crm-btn small secondary';
            b.addEventListener('click', fn);
            return b;
        };
        cbtn('立即保存', async () => { await saveSession(s); reportStatus(); });
        cbtn('导出资料／草稿', () => {
            const ct = s.contact;
            downloadJson({
                fields: { name: ct.name, phone: ct.phone, job: ct.job, platformId: ct.platformId, email: ct.email, city: ct.city, timezone: ct.timezone },
                note: ct.notes, records: ct.records,
                drafts: {newRecord:s.newRecord,editing:{...s.editing}}
            }, '联系人资料.json');
        });
        cbtn('重新载入', () => {
            if ((s.dirty || s.newRecord || Object.keys(s.editing).length) && !confirm('当前草稿可能尚未保存。建议先导出。确定放弃当前草稿，读取最新资料？')) return;
            clearTimeout(s.saveTimer);
            s.dirty = false; s.dirtyFields.clear();
            drafts.delete(s.key);sessions.delete(s.key);
            refresh();
        });
        cbtn('导入到当前联系人', () => importContactFile(s, body));

        // —— 跟进记录 ——
        make('h3', '跟进记录', secLog).className = 'crm-h3';
        const composer = make('div', null, secLog); composer.className = 'crm-composer';
        const draftBox = make('textarea', null, composer);
        draftBox.placeholder = '填写本次跟进内容…';
        draftBox.value = s.newRecord || '';
        draftBox.addEventListener('input', () => {
            s.newRecord = draftBox.value;
            if (draftBox.value) drafts.set(s.key, draftBox.value); else drafts.delete(s.key);
            reportStatus();
        });
        const addBtn = make('button', '添加记录', composer);
        addBtn.type = 'button'; addBtn.className = 'crm-btn';
        addBtn.addEventListener('click', async () => {
            if(addBtn.disabled)return;addBtn.disabled=true;
            try {
            const content = draftBox.value.trim();
            if (!content) return;
            const rec = { time: Date.now(), content, id: newId() };
            const updated = await mutateContact(s.key, ct => { ct.records.unshift(rec); },s.base);
            if (!updated) return;
            rememberContact(s,updated); s.contact.records = updated.records;
            if(draftBox.value.trim()===content){draftBox.value = ''; s.newRecord = ''; drafts.delete(s.key);}
            renderRecords(); reportStatus();
            } finally {addBtn.disabled=false;}
        });

        const list = make('div', null, secLog); list.className = 'crm-timeline';
        function renderRecords() {
            list.textContent = '';
            if (!s.contact.records.length) make('p', '暂无跟进记录', list).className = 'crm-empty';
            for (const r of [...s.contact.records].sort((a, b) => b.time - a.time)) {
                const card = make('div', null, list);
                card.className = 'crm-rec2';
                make('small', new Date(r.time).toLocaleString('zh-CN') + (r.editedAt ? ' · 已编辑 ' + formatTime(r.editedAt) : ''), card);
                const content = make('div', r.content, card);
                const mk = (text, parent, fn) => {
                    const b = make('button', text, parent);
                    b.type = 'button'; b.className = 'crm-btn small secondary';
                    b.addEventListener('click', fn);
                    return b;
                };
                if (r.id.startsWith('sync-conflict:')) {
                    let conflict;
                    try { conflict = JSON.parse(r.content); } catch {}
                    if (conflict && Array.isArray(conflict.variants)) {
                        const labels = { name:'姓名',phone:'电话',job:'职业',platformId:'平台 ID',email:'邮箱',notes:'备注',timezone:'时区',city:'城市',siteLabel:'联系人名称' };
                        const field = Object.hasOwn(labels, conflict.field) && conflict.kind === 'field';
                        content.textContent = conflict.kind === 'delete' ? '一个分身删除客户时，另一个分身修改了资料。已保留客户，可核对后决定是否删除。' :
                            '同步冲突 · ' + (field ? labels[conflict.field] : '跟进记录');
                        if (field || conflict.kind === 'record') {
                            conflict.variants.forEach((v,i) => {
                                make('p', '版本 '+(i+1)+'：'+(v === null ? '删除记录' : v || '（空）'),content);
                                mk('采用版本 '+(i+1),card,async()=>{
                                    if (session !== s || !await saveSession(s) || session !== s) return;
                                    const saved = await mutateContact(s.key,ct=>{
                                        if (field) ct[conflict.field]=v;
                                        else {
                                            const prior=ct.records.find(e=>e.id===conflict.field);
                                            ct.records=ct.records.filter(e=>e.id!==conflict.field);
                                            if (v!==null) ct.records.push({id:conflict.field,time:prior?.time||r.time,editedAt:Date.now(),content:v});
                                        }
                                        ct.records=ct.records.filter(e=>e.id!==r.id);
                                    },s.base);
                                    if(saved){sessions.delete(s.key);if(session===s)refresh();}
                                });
                            });
                            continue;
                        }
                    }
                }
                const editRecord = () => {
                    content.textContent = '';
                    const edit = make('textarea', null, content);
                    edit.value = s.editing[r.id] ?? r.content;
                    edit.addEventListener('input', () => { s.editing[r.id] = edit.value; reportStatus(); });
                    mk('保存修改', content, async () => {
                        const v = edit.value.trim();
                        if (!v) return;
                        const updated = await mutateContact(s.key, ct => {
                            const x = ct.records.find(y => y.id === r.id);
                            if (x) { x.content = v; x.editedAt = Date.now(); }
                        },s.base);
                        if (updated) { if (!Object.hasOwn(s.editing,r.id) || str(s.editing[r.id]).trim() === v) delete s.editing[r.id]; rememberContact(s,updated); s.contact.records = updated.records; renderRecords(); reportStatus(); }
                    });
                    mk('取消', content, () => { delete s.editing[r.id]; renderRecords(); reportStatus(); });
                };
                mk('编辑', card, editRecord);
                mk('删除', card, async () => {
                    if (!confirm('删除这条跟进记录？')) return;
                    const updated = await mutateContact(s.key, ct => { ct.records = ct.records.filter(y => y.id !== r.id); },s.base);
                    if (updated) { delete s.editing[r.id]; rememberContact(s,updated); s.contact.records = updated.records; renderRecords(); reportStatus(); }
                });
                if (Object.hasOwn(s.editing, r.id)) editRecord();
            }
        }
        renderRecords();

        // —— 全部客户的备份（资料只存在本机，请定期备份）——
        const backup = make('details', null, body);
        backup.className = 'crm-backup';
        // 不再把展开状态写进网站自己的 localStorage（网站能看到这个键）：存到补丁自己的存储
        chrome.storage.local.get('bt:crm:backup-open').then(r=>{backup.open=r['bt:crm:backup-open']===true;}).catch(()=>{});
        backup.addEventListener('toggle',()=>{chrome.storage.local.set({'bt:crm:backup-open':backup.open}).catch(()=>{});});
        make('summary', '全部客户 · 备份与导入', backup);
        for (const [text, fn] of [['导出全部备份', () => exportData()], ['导入全部备份', importData], ['查看所有客户', showContactList]]) {
            const b = make('button', text, backup);
            b.type = 'button'; b.className = 'crm-btn small secondary';
            b.addEventListener('click', fn);
        }
        const where = make('button', '资料保存位置 · 完整备份（含翻译设置和密钥）', backup);
        where.type = 'button'; where.className = 'crm-btn small';
        where.addEventListener('click', () => { try { chrome.runtime.sendMessage({ channel: '__bt_open_data_page_v1' }, () => void chrome.runtime.lastError); } catch {} });
        make('small', '客户资料只保存在本机，不会上传。点上面的按钮可以看到具体保存在哪个文件夹，并导出给新电脑或同事。', backup).className = 'crm-small';
        make('div', `已存储 ${Object.keys(loadAll()).length} 位客户`, body).className = 'crm-stats';

        reportStatus();
        clock();
        timeInterval = setInterval(clock, 1000);
    }

    // ===== 启动 =====
    let rafPending = false;
    function onDomChange() {
        if (rafPending) return;
        if(!globalThis.document || document.hidden)return;
        rafPending = true;
        setTimeout(() => {
            rafPending = false;
            updateToggleVisibility();
            const name = getCurrentName();
            if (name !== currentChat) {
                flushSession();
                currentChat = name;
                getCurrentLabel();
                if (!collapsed) refresh();
            }
        },150);
    }

    function boot() {
        if (!document.body) return;
        // R48：别的浏览器（经指挥舱同步）或别的标签页改了正在看的这个客户：没在编辑就当场换成最新的，不用重新打开
        let extTimer=0;
        chrome.storage.onChanged.addListener((ch,area)=>{
            if(area!=='local'||!ch[__k(KEY)])return;
            clearTimeout(extTimer);extTimer=setTimeout(()=>{
                const s=session;if(!s||collapsed||document.hidden)return;
                if(s.dirty||s.saving||s.newRecord||Object.keys(s.editing).length)return;
                if(JSON.stringify(normalizeContact(loadAll()[s.key]))===JSON.stringify(s.base))return;
                sessions.delete(s.key);session=null;refresh();
            },300);
        });
        ensureUI();
        updateToggleVisibility();
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

        // Typing in the composer and chat-list reshuffles cannot switch the open chat: skip them.
        new MutationObserver(changes=>{if(document.hidden)return;if(changes.some(m=>!m.target.closest?.('[data-tr-owned],#wa-crm-panel,[data-crm-overlay],[contenteditable]:not([contenteditable="false"]),footer,#pane-side,#side,[role="navigation"]')))onDomChange();}).observe(document.body, { subtree: true, childList: true });
        window.addEventListener('pagehide', () => { flushSession(); });
        window.addEventListener('beforeunload', e => {
            flushSession();
            if (drafts.size || [...sessions.values()].some(s=>s.dirty || s.saving || s.newRecord || Object.keys(s.editing).length)) { e.preventDefault(); e.returnValue = ''; }
        });

        document.addEventListener('visibilitychange',()=>{if(document.hidden){stopTimer();flushSession();}else{onDomChange();if(!collapsed&&!timeInterval){clock();timeInterval=setInterval(clock,1000);}}});
        setInterval(() => {
            if(!globalThis.document || document.hidden)return;
            ensureUI();
                updateToggleVisibility();
            onDomChange();
        }, 2000);
    }

// R48：登录 / 注册页上什么都不装（不加按钮、样式、面板），登录进去以后再装。网站在登录页看不到任何翻译插件的痕迹
    function btSignInPage() { return document.readyState === 'loading' || /^\/(?:accounts\/(?:login|emailsignup|signup|password)|login|signup|register|checkpoint|recover|reg\/)/i.test(location.pathname) ||
        !!document.querySelector('input[type="password"]') || (location.hostname === 'web.whatsapp.com' && !document.querySelector('#side,#pane-side')); }
    function btWhenSignedIn(fn) { const go = () => (!document.body || btSignInPage()) ? setTimeout(go, 1500) : fn(); go(); }
    btWhenSignedIn(boot);
})();

})().catch(error => { globalThis.__btLoaded.crm = 'failed'; console.error('Beyond crm initialization failed'); });

}
