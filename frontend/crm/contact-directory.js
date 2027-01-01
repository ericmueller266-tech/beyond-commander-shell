    function lastActivity(c) { return c.records[0]?.time || 0; }

    // 客户跟进防丢：合并（不覆盖，原资料进回收站）、回收站
    async function crmMerge(from, into, fromBase) {
        if (!canRecoverInto(into) || !canDiscardSession(from)) return false;
        try {
            const r=await __btWrite({op:'crm-merge',from,into,fromBase});
            __store[__k(KEY)]=r.value;
            discardIdleSession(from);discardIdleSession(into);
            return true;
        }
        catch(e){
            const message='合并未完成：'+e.message;
            btLog('客户资料',message);setStatus(message);
            if (document.getElementById('crm-recover')) alert(message);
            return false;
        }
    }
    // 同名但不是同一个人：点过“不是同一个人”就不再提示
    const CRM_NOT_SAME = 'bt:crm-not-same';
    let crmNotSame = {};
    chrome.storage.local.get(CRM_NOT_SAME).then(r => { if (r[CRM_NOT_SAME] && typeof r[CRM_NOT_SAME] === 'object') crmNotSame = { ...r[CRM_NOT_SAME], ...crmNotSame }; }).catch(() => {});
    const crmSitePrefix = key => String(key).split(':')[0] + ':';
    const crmNorm = v => str(v).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
    function crmSessionBusy(key) { const o = sessions.get(key); return !!(o && (o.dirty || o.saving || o.adding || o.recordWrites.size || o.newRecord || Object.keys(o.editing).length)); }
    // 新增跟进和行内编辑只在本页内存中。保存资料字段不会提交它们。
    function canDiscardSession(key) {
        if (!crmSessionBusy(key)) return true;
        const message='该客户还有未保存的草稿，请先保存或取消编辑，再重新操作。';
        setStatus(message);alert(message);return false;
    }
    function canRecoverInto(key) {
        if (getCurrentName()!==key) {
            alert('已切换联系人，请重新打开面板核对。');
            return false;
        }
        return canDiscardSession(key);
    }
    function discardIdleSession(key) {
        // 请求等待期间，用户可能已经开始新一轮编辑。
        if (!crmSessionBusy(key)) sessions.delete(key);
    }
    function crmPreview(c) { const r = c.records[0]; return r ? formatTime(r.time) + ' · ' + (r.content.length > 40 ? r.content.slice(0, 40) + '…' : r.content) : '没有跟进记录'; }
    async function showRecover(into) {
        const { overlay, box } = openOverlay('crm-recover', 540);
        make('h3', '找回记录', box).className = 'crm-dialog-title';
        make('div', '改了聊天名称、换了号码或编号（比如 Messenger 换成加密聊天）后，旧记录还在这里。合并到当前客户：当前已有的内容不变，旧资料里不一样的写进备注，跟进记录全部保留。', box).className = 'crm-small';
        const search = make('input', null, box); search.placeholder = '搜索名称、备注或跟进内容'; search.className = 'crm-recover-search';
        const list = make('div', null, box); list.className = 'crm-list';
        let trash = [];
        try { const r = await __btWrite({op:'crm-trash'}); __store[__k(KEY)] = r.value; trash = Array.isArray(r.trash) ? r.trash : []; } catch (e) { btLog('客户资料', '回收站读取失败：' + e.message); }
        const row = (title, meta, preview, action, fn) => {
            const item = make('div', null, list); item.className = 'crm-list-item';
            const info = make('div', null, item); info.className = 'crm-li-info';
            make('div', title.length > 34 ? title.slice(0, 34) + '…' : title, info).className = 'crm-li-name';
            make('div', meta + ' · ' + preview, info).className = 'crm-li-meta';
            const b = make('button', action, item); b.type = 'button'; b.className = 'crm-btn small secondary';
            b.onclick = async () => { b.disabled = true; try { if (await fn()) { overlay.remove(); refresh(); } } finally { b.disabled = false; } };
        };
        const text = c => crmNorm([c.name, c.siteLabel, c.notes, c.phone, ...c.records.map(r => r.content)].join(' '));
        const paint = () => {
            list.textContent = '';
            const q = crmNorm(search.value), all = loadAll(), prefix = crmSitePrefix(into), here = crmShownName(into, getCurrentLabel());
            const others = Object.keys(all).filter(k => k !== into && k.startsWith(prefix) && isObj(all[k]))
                .map(key => ({ key, c: normalizeContact(all[key]) })).filter(x => !q || text(x.c).includes(q))
                .sort((a, b) => lastActivity(b.c) - lastActivity(a.c));
            const gone = trash.filter(e => isObj(e) && typeof e.key === 'string' && e.key.startsWith(prefix))
                .map(e => ({ e, c: normalizeContact(e.value) })).filter(x => !q || text(x.c).includes(q));
            make('div', '同一网站的其他客户（' + others.length + '）', list).className = 'crm-recover-head';
            for (const { key, c } of others.slice(0, 80)) row(crmListName(key, c), c.records.length + ' 条跟进', crmPreview(c), '合并到当前', async () => {
                if (!confirm('把 “' + crmListName(key, c) + '” 合并到当前客户 “' + here + '”？\n当前已有的内容不变；原资料会放进回收站，随时可以再找回。')) return false;
                return crmMerge(key, into, c);
            });
            make('div', '已删除 / 已合并（' + gone.length + '）', list).className = 'crm-recover-head';
            for (const { e, c } of gone.slice(0, 80)) row(crmListName(e.key, c), (e.reason === 'merged' ? '已合并' : '已删除') + ' ' + formatTime(e.at) + ' · ' + c.records.length + ' 条跟进', crmPreview(c), '恢复到当前', async () => {
                if (!confirm('把 “' + crmListName(e.key, c) + '” 恢复并合并到当前客户 “' + here + '”？')) return false;
                if (!canRecoverInto(into)) return false;
                try { const r = await __btWrite({op:'crm-restore',key:e.key,at:e.at,into}); __store[__k(KEY)] = r.value; discardIdleSession(into); return true; }
                catch (err) { alert('恢复未完成：' + err.message); return false; }
            });
            if (!others.length && !gone.length) make('div', q ? '没有找到' : '没有可以找回的记录', list).className = 'crm-empty';
        };
        search.addEventListener('input', paint);
        paint();
        const closeBtn = make('button', '关闭', box); closeBtn.type = 'button'; closeBtn.className = 'crm-btn secondary crm-block';
        closeBtn.onclick = () => overlay.remove();
    }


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
                if (await copyContact(cur, all[key])) {
                    overlay.remove();
                    alert('导入成功');
                    if (!collapsed) refresh();
                }
            });

            const delBtn = make('button', '删除', btns);
            delBtn.className = 'crm-btn small danger';
            delBtn.addEventListener('click', async e => {
                e.stopPropagation();
                if (!confirm(`确认删除 "${name}" 的所有数据？\n删除后可以在客户面板的「找回记录」里恢复。`)) return;
                if (!await deleteContact(key, c)) return;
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
