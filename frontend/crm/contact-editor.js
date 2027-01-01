    let refreshVersion=0, activeRecordEditor=null;
    async function refresh() {
        const version=++refreshVersion;
        stopTimer();
        const body = document.getElementById('wa-crm-body');
        if (!body) return;
        if (session && !await saveSession(session)) { /* keep the failed draft in sessions */ }
        if(version!==refreshVersion)return;

        const displayName = getCurrentName();
        activeRecordEditor=null;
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
            editing: {}, recordWrites: new Map(), newRecord: drafts.get(displayName) || '', recordRevision: 0
        };
        for(const key of sessions.keys())if(key!==displayName)discardIdleSession(key);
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

// #include crm/contact/fields.js

// #include crm/contact/timezone.js

// #include crm/contact/profile.js
        cbtn('找回记录', async () => { if (await saveSession(s)) showRecover(s.key); });

        // —— 跟进记录 ——
        make('h3', '跟进记录', secLog).className = 'crm-h3';
        const composer = make('div', null, secLog); composer.className = 'crm-composer';
        const draftBox = make('textarea', null, composer);
        draftBox.placeholder = '填写本次跟进内容…';
        draftBox.value = s.newRecord || '';
        draftBox.addEventListener('compositionstart', () => { s.recordRevision++; });
        draftBox.addEventListener('input', () => {
            s.recordRevision++;
            s.newRecord = draftBox.value;
            if (draftBox.value) drafts.set(s.key, draftBox.value); else drafts.delete(s.key);
            reportStatus();
        });
        const addBtn = make('button', '添加记录', composer);
        addBtn.type = 'button'; addBtn.className = 'crm-btn';
        // Reopening the panel replaces both controls. Keep a single live view,
        // never a reference to a detached editor in each contact's session.
        activeRecordEditor={session:s,draftBox,addBtn,renderRecords,updateRecordControls};
        addBtn.disabled=!!s.adding;
        addBtn.addEventListener('click', async () => {
            if(s.adding || activeRecordEditor?.addBtn!==addBtn)return;
            const content = draftBox.value.trim();
            if (!content) return;
            const rec = { time: Date.now(), content, id: newId() };
            const revision=s.recordRevision;
            s.adding=addBtn.disabled=true;
            try {
                const updated = await mutateContact(s.key, ct => { ct.records.unshift(rec); },s.base);
                if (!updated) return;
                rememberRecord(s,updated,rec.id);
                const view=activeRecordEditor?.session===s ? activeRecordEditor : null;
                // A newly typed draft can have the same text as the submitted one.
                if(s.recordRevision===revision && sessions.get(s.key)===s){
                    s.newRecord = ''; drafts.delete(s.key);
                    if(view)view.draftBox.value='';
                }
                if(view?.addBtn===addBtn)filter.value='';
                view?.renderRecords();
                reportStatus();
            } finally {
                s.adding=addBtn.disabled=false;
                if(activeRecordEditor?.session===s)activeRecordEditor.addBtn.disabled=false;
            }
        });

// #include crm/contact/filter.js
// #include crm/contact/records.js
        renderRecords();

// #include crm/contact/backup.js

        reportStatus();
        startTimer();
    }
