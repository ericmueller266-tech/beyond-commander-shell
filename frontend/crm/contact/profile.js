        // —— 备注 ——
        const noteLabel = make('label', '联系人备注', secProfile), note = make('textarea', null, noteLabel);
        note.value = s.contact.notes || '';
        note.addEventListener('input', () => { s.contact.notes = note.value; touchField(s, 'notes'); });
        // Leaving the profile can precede destruction of the tab. Send the edit
        // while this document can still receive the acknowledgement.
        secProfile.addEventListener('focusout',e=>{
            if(s.dirty && !s.saving && !secProfile.contains(e.relatedTarget))void saveSession(s);
        });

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
            if (s.adding || s.recordWrites.size) return setStatus('跟进记录正在保存，请稍后重新载入');
            if ((s.dirty || s.newRecord || Object.keys(s.editing).length) && !confirm('当前草稿可能尚未保存。建议先导出。确定放弃当前草稿，读取最新资料？')) return;
            cancelSave(s);
            s.dirty = false; s.dirtyFields.clear();
            drafts.delete(s.key);sessions.delete(s.key);
            refresh();
        });
        cbtn('导入到当前联系人', () => importContactFile(s, body));
