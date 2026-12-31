    function loadAll() {
        // 存储事件整表替换。时区与摘要只读快照，编辑器用 normalizeContact 单独复制目标客户。
        const raw = __store[__k(KEY)];
        return isObj(raw) ? raw : {};
    }

    async function writeAll(all, mode, backup) {
        try {const r=await __btWrite({op:'crm-import',mode,data:all,backup});__store[__k(KEY)]=r.value;return true;}
        catch(e){alert('保存失败，资料未确认写入：'+e.message);return false;}
    }
    // 复制客户与资料包合并遵循同一规则，整条记录交给后台去重，不能把空字段当作清除指令。
    async function copyContact(key, source) {
        if (!isObj(source)) { alert('客户资料无效，请重新选择'); return false; }
        const contact={...source};
        if (crmLabelCache.key===key && crmLabelCache.label) contact.siteLabel=crmLabelCache.label;
        if (!await writeAll({[key]:contact},'merge')) return false;
        if (!crmSessionBusy(key)) sessions.delete(key);
        return true;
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
    // 用户确认的是列表绘制时那一版。后台会对照实时资料检查这份快照。
    async function deleteContact(key, base) {
        if (!canDiscardSession(key)) return false;
        try {
            const r=await __btWrite({op:'crm-delete',key,base});
            __store[__k(KEY)]=r.value;
            if (!crmSessionBusy(key)) {
                sessions.delete(key);
                if (session?.key===key) session=null;
            }
            return true;
        } catch(e) {
            const message='删除未完成：'+e.message;
            setStatus(message);btLog('客户资料',message);alert(message);return false;
        }
    }
