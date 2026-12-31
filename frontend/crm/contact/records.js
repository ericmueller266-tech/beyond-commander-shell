        function renderRecords() {
            list.textContent = '';
            entries.length = 0;
            filter.hidden = !s.contact.records.length;
            if (filter.hidden) filter.value = '';
            if (!s.contact.records.length) make('p', '暂无跟进记录', list).className = 'crm-empty';
            for (const r of [...s.contact.records].sort((a, b) => b.time - a.time)) {
                const card = make('div', null, list);
                card.className = 'crm-rec2';
                const date = new Date(r.time), stamp = date.toLocaleString('zh-CN');
                const day = [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
                entries.push({card, text:crmNorm([r.content, stamp, day].join(' ')), conflict:r.id.startsWith('sync-conflict:')});
                make('small', stamp + (r.editedAt ? ' · 已编辑 ' + formatTime(r.editedAt) : ''), card);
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
                                    if (session !== s || !await saveSession(s) || session !== s || !canRecoverInto(s.key)) return;
                                    const saved = await mutateContact(s.key,ct=>{
                                        if (field) ct[conflict.field]=v;
                                        else {
                                            const prior=ct.records.find(e=>e.id===conflict.field);
                                            ct.records=ct.records.filter(e=>e.id!==conflict.field);
                                            if (v!==null) ct.records.push({id:conflict.field,time:prior?.time||r.time,editedAt:Date.now(),content:v});
                                        }
                                        ct.records=ct.records.filter(e=>e.id!==r.id);
                                    },s.base);
                                    if(saved){discardIdleSession(s.key);if(session===s)refresh();}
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
                        if (updated) { if (!Object.hasOwn(s.editing,r.id) || str(s.editing[r.id]).trim() === v) delete s.editing[r.id]; rememberRecord(s,updated,r.id); renderRecords(); reportStatus(); }
                    });
                    mk('取消', content, () => { delete s.editing[r.id]; renderRecords(); reportStatus(); });
                };
                mk('编辑', card, editRecord);
                mk('删除', card, async () => {
                    if (!confirm('删除这条跟进记录？')) return;
                    const updated = await mutateContact(s.key, ct => { ct.records = ct.records.filter(y => y.id !== r.id); },s.base);
                    if (updated) { delete s.editing[r.id]; rememberRecord(s,updated,r.id); renderRecords(); reportStatus(); }
                });
                if (Object.hasOwn(s.editing, r.id)) editRecord();
            }
            filterRecords();
        }
