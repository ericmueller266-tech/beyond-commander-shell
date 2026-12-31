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
            const empty = make('div', CRM_SITE==='tn'?'未识别到这个 TextNow 对话的号码或会话编号。为避免同名串档，可在「查看所有客户」中查找旧记录。':CRM_SITE!=='wa'?'请先打开一个聊天':!document.querySelector('#main header')?'请先打开一个聊天':waNoId?'这个聊天没有读到客户编号。为避免同名串档，暂时无法自动关联资料。旧记录可在「查看所有客户」中查找。':'正在确认会话编号…', body);
            if (waNoId) {
                const label = waLabel();
                if (btWaDiagLogged !== label) { btWaDiagLogged = label; btLog('客户识别', '没读到 WhatsApp 客户编号\n' + waDiagnostics()); }
                const diag=make('button','复制识别诊断（发给客服）',body);diag.type='button';diag.className='crm-btn secondary crm-block';
                diag.onclick=async()=>{
                    const value=waDiagnostics(); diag.disabled=true;
                    let copied=false;
                    try { await GM_setClipboard(value); copied=true; } catch {}
                    if (!diag.isConnected) return;
                    waDiagText=value; waDiagCopied=copied; refresh();
                };
                if (waDiagText) { diag.textContent=waDiagCopied?'已复制，可以直接粘贴发给客服':'复制失败，可选中下方诊断文字手动复制'; const pre=make('pre',waDiagText,body);pre.style.cssText='white-space:pre-wrap;font-size:11px;max-height:220px;overflow:auto;margin-top:8px;user-select:text'; }
            }
            const view=make('button','查看所有客户',body);view.type='button';view.className='crm-btn crm-block';view.onclick=showContactList;
            const backup=make('button','导出全部客户备份',body);backup.type='button';backup.className='crm-btn secondary crm-block';backup.onclick=()=>exportData();
            empty.className = 'crm-empty crm-empty-lg';
            currentChat = waNoId ? '' : null; session = null;
            if (crmTitle) crmTitle.textContent = '跟进记录';
            setStatus('');
            return;
        }

        currentChat = displayName;
        // WhatsApp 同一个客户的旧编号（隐私编号 @lid）：已经知道对应这个手机号，旧记录自动并过来
        if (CRM_SITE==='wa' && /^wa:[0-9][0-9-]*@c\.us$/.test(displayName) && !crmSessionBusy(displayName)) {
            const phone=displayName.slice(3), all=loadAll();
            const olds=Object.keys(waAliases).filter(l=>waAliases[l]===phone&&isObj(all['wa:'+l])&&!crmSessionBusy('wa:'+l));
            let merged=0;
            for (const l of olds) {
                if (version!==refreshVersion) return;
                if (crmSessionBusy(displayName)) break;
                if (waAliases[l]!==phone || crmSessionBusy('wa:'+l)) continue;
                if (getCurrentName()!==displayName) return;
                if (await crmMerge('wa:'+l, displayName, normalizeContact(all['wa:'+l]))) merged++;
            }
            if (version!==refreshVersion) return;
            if (merged) btLog('客户资料','同一客户换了编号：自动合并旧记录 '+merged+' 份');
        }
        const displayLabel = crmShownName(displayName, getCurrentLabel());
        const s = session = sessions.get(displayName) || {
            key: displayName, base: normalizeContact(loadAll()[displayName]),
            contact: normalizeContact(loadAll()[displayName]),
            dirty: false, dirtyFields: new Set(),
            editing: {}, newRecord: drafts.get(displayName) || ''
        };
        for(const [key,old] of sessions)if(key!==displayName&&!old.dirty&&!old.saving&&!old.newRecord&&!Object.keys(old.editing).length)sessions.delete(key);
        sessions.set(displayName,s);
        if (CRM_SITE==='wa' && displayLabel && isObj(loadAll()[displayLabel])) {
            const old=make('button','关联旧版同名资料（需确认）',body);old.className='crm-btn small secondary';old.type='button';
            old.onclick=async()=>{if(!await saveSession(s))return;if(!confirm('请核对客户身份。将旧资料“'+displayLabel+'”合并到当前会话？旧资料会保留，不会按姓名自动关联。'))return;
              if(await copyContact(s.key,loadAll()[displayLabel]))refresh();};
        }
        {
            // 同网站有同名旧记录（改过名、Messenger 换成加密聊天、按名称建的档）：提示合并，要确认
            const live = crmLabelCache.key === displayName ? crmNorm(crmLabelCache.label) : '', all = loadAll(), prefix = crmSitePrefix(displayName);
            const cands = live.length < 2 ? [] : Object.keys(all).filter(k => k !== displayName && k !== displayLabel && k.startsWith(prefix) && isObj(all[k])
                && (k === 'wa:name:' + crmLabelCache.label || crmNorm(all[k].siteLabel) === live || crmNorm(all[k].name) === live)).slice(0, 3);
            for (const k of cands.filter(k => !crmNotSame[displayName + '|' + k])) {
                const c = normalizeContact(all[k]);
                const row = make('div', null, body); row.className = 'crm-same-row';
                const b = make('button', '发现同名旧记录（' + c.records.length + ' 条跟进）· 合并到这里', row); b.type = 'button'; b.className = 'crm-btn small secondary';
                b.title = crmPreview(c);
                b.onclick = async () => { if (!await saveSession(s)) return; if (!confirm('请先核对是不是同一个客户。\n把旧记录 “' + crmListName(k, c) + '” 合并到当前会话？\n当前已有的内容不变；原资料会放进回收站，随时可以再找回。')) return; if (await crmMerge(k, s.key, c)) refresh(); };
                const no = make('button', '不是同一个人', row); no.type = 'button'; no.className = 'crm-btn small secondary';
                no.onclick = () => { crmNotSame = { ...crmNotSame, [displayName + '|' + k]: 1 }; chrome.storage.local.set({ [CRM_NOT_SAME]: crmNotSame }).catch(() => {}); row.remove(); };
            }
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
        const cameraBox=make('div',null,secClock);let weatherQuery=0;
        const weatherBtn = make('button', '查询当地天气', weatherRow);
        weatherBtn.type = 'button'; weatherBtn.className = 'crm-btn small secondary';
        weatherBtn.addEventListener('click', () => {
            const city = str(s.contact.city).trim();
            if (!city) { weatherText.textContent = '请先填写城市'; return; }
            weatherText.textContent = '查询中…';
            const ticket=++weatherQuery;cameraBox.replaceChildren();
            fetchWeather(city, w => {
                if(ticket!==weatherQuery||session!==s||!weatherText.isConnected||str(s.contact.city).trim()!==city)return;
                if(w)cityViews(cameraBox,w.lat,w.lon);
                if (session !== s || !weatherText.isConnected) return;
                weatherText.textContent = w ? '😇 '+w.city+' · '+cityCondition(w.code)+' · '+w.temp+' °C' : '天气获取失败，请核对城市名称';
            });
        });
        make('small', '点击才查询，将城市名称发送给天气服务。请核对返回的地区。', secClock).className = 'crm-small';
        {
            const cityBox = make('div', null, secClock); cityBox.className = 'crm-city';
            const cityBtn = make('button', '当地动态：时间、预警、地震、新闻', secClock); cityBtn.type = 'button'; cityBtn.className = 'crm-btn small secondary crm-block';
            cityBtn.addEventListener('click', async () => {
                const city = str(s.contact.city).trim();
                if (!city) { cityBox.textContent = '请先在“城市”里填客户告诉你的城市'; return; }
                cityBtn.disabled = true; cityBox.textContent = '查询中…';
                let v = null;
                try { v = await crmCityInfo(city); } catch { }
                cityBtn.disabled = false;
                if (session !== s || !cityBox.isConnected) return;
                // The profile remains mounted when its city is edited during a lookup.
                if (str(s.contact.city).trim() !== city) {
                    cityBox.textContent = '城市已更改，请重新查询当地动态。';
                    return;
                }
                // 没选时区：按城市自动填上，当地时间马上显示
                if (v?.tz && !s.contact.timezone && validTz(v.tz)) {
                    s.contact.timezone = v.tz; touchField(s, 'timezone');
                    if (![...tz.options].some(o => o.value === v.tz)) make('option', v.tz, tz).value = v.tz;
                    tz.value = v.tz; clock();
                }
                crmRenderCity(cityBox, v, s.contact.timezone);
            });
        }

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
            if ((s.dirty || s.newRecord || Object.keys(s.editing).length) && !confirm('当前草稿可能尚未保存。建议先导出。确定放弃当前草稿，读取最新资料？')) return;
            cancelSave(s);
            s.dirty = false; s.dirtyFields.clear();
            drafts.delete(s.key);sessions.delete(s.key);
            refresh();
        });
        cbtn('导入到当前联系人', () => importContactFile(s, body));
        cbtn('找回记录', async () => { if (await saveSession(s)) showRecover(s.key); });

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
            rememberRecord(s,updated,rec.id);
            if(draftBox.value.trim()===content){draftBox.value = ''; s.newRecord = ''; drafts.delete(s.key);}
            filter.value = '';
            renderRecords(); reportStatus();
            } finally {addBtn.disabled=false;}
        });

        const filter = make('input', null, secLog);
        filter.type = 'search'; filter.className = 'crm-recover-search';
        filter.placeholder = '搜索本客户的跟进内容或日期';
        filter.setAttribute('aria-label', filter.placeholder);
        const count = make('div', null, secLog);
        count.className = 'crm-small'; count.setAttribute('role','status');
        const list = make('div', null, secLog); list.className = 'crm-timeline';
        // Hide cards in place. Rebuilding the editor during a search loses
        // selection and undo history, and could discard an unsaved edit.
        const entries = [];
        function filterRecords(){
            const words = crmNorm(filter.value).split(' ').filter(Boolean);
            let matches = 0;
            for(const {card, text, conflict} of entries){
                const match = words.every(word=>text.includes(word));
                if(match) matches++;
                card.hidden = !match && !conflict;
            }
            count.textContent = words.length ? (matches ? '找到 '+matches+' 条记录' : '没有匹配的记录') : '';
            count.style.display = words.length ? '' : 'none';
        }
        filter.addEventListener('input',filterRecords);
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
