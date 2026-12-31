    async function translateDraft(el, autoSend = false) {
        if(btSite.requiresInline?.(el))return;
        if (plainDraft(value(el)) !== null) return;
        if (draftTask.busy || editorWrites.busy) return notify('正在处理输入框，请稍候');
        if (navigator.onLine === false && cfg.draft !== 'hymt') return notify('网络已断开，暂时不能翻译和发送（内容还在输入框里）。请检查网络或代理，恢复后再按 Enter。');
        if (!value(el)) return notify('请先输入要翻译的文字');
        if (value(el).length > 12000) return notify('文字过长，请分段翻译');
        changed(); cancelConfirm(); cancelReverse();
        const sendRevision=gate.revision(); translated=null; const originalText = value(el);
        const s = snapshot(el);
        ensureUI();
        let job=null,writer=null,result,fallbackNote='',sendAfter=false;
        const currentChat = () => editor === el && visible(el) && s.safe() && epoch === s.epoch && configRev === s.config && stamp(el) === s.mark;
        try {
        const contextMessages = usesContext(cfg.draft)?getRecentContext(el,cfg.translationContext):[];
        const memoryVariant=webVariant('draft',s.text,cfg.lang,contextMessages);
        // A shortcut can arrive while a paid edit preview is running or already visible.
        // Transfer the same job, including its fallback flags, before clearing the strip.
        job = previewTask.take(memoryVariant);
        clearPreview();
        if (!job) job = request(s.text, cfg.lang, 'draft', true, contextMessages, null, {manual:true});
        draftTask.track(job);
        notify('正在翻译…');
            result = await job.promise;
            if (!draftTask.owns(job)) return;
            if (!valid(s)) { notify('草稿或会话状态变化，已停止写入'); return; }

            // 草稿严格重试时不再附带可能诱发回答的背景对话。
            const suspicious = r => typeof r === 'string' && (isRefusal(r, s.text) || looksLikeAnswer(r, s.text));
            if (isAIProvider(cfg.draft) && suspicious(result)) {
                notify('AI 没有按翻译回答，正在重试…');
                job = request(s.text, cfg.lang, 'draft', true, contextMessages, null, { strict: true }); draftTask.track(job);
                try { result = await job.promise; } catch { result = ''; }
                if (!draftTask.owns(job)) return;
                if (!valid(s)) { notify('草稿或会话状态变化，已停止写入'); return; }
                if (!result || suspicious(result)) {
                    // 不再悄悄改用微软：这个网页里用户同意过才用，否则问用户
                    if (!consent.edge) {
                        consentDraft = s;
                        askConsent({ from: 'ai', to: 'edge', why: 'AI 两次都没有按翻译回答' });
                        notify('AI 没有按翻译回答，没有写入输入框。可以再按 Enter 重试，或按提示改用微软翻译');
                        translated = null; draftHistory.forgetOriginal();
                        return;
                    }
                    notify('AI 仍未正常翻译，改用微软翻译…');
                    job = request(s.text, cfg.lang, 'draft', true, [], null, { provider: 'edge' }); draftTask.track(job);
                    result = await job.promise;
                    if (!draftTask.owns(job)) return;
                    if (!valid(s)) { notify('草稿或会话状态变化，已停止写入'); return; }
                    fallbackNote = '（AI 未正常翻译，本次使用微软翻译）';
                }
            }

            if (isRefusal(result, s.text)) {
                notify('该通道此次翻译敏感内容失败，请重试或更换通道');
                translated = null;
                draftHistory.forgetOriginal();
                return;
            }

            if(cfg.guardOutput!==false && /(?:^|\n)\s*(?:system prompt|developer message|translation instructions|original text to translate|系统提示词|翻译指令)\s*[:：]/i.test(result)){notify('疑似提示词回显，已保留原文。');return;}
            let decision;
            try {
                decision = await globalThis.__btRuntime.host('checkDraft',{text:result,language:cfg.lang},3500);
            } catch { return notify('指挥舱没有确认发送保护状态，原文已保留，未发送'); }
            if (gate.revision()!==sendRevision || !draftTask.owns(job) || !valid(s) || composing || document.hidden) return;
            if (decision !== 'ok' && decision !== 'review' || echoedHan(s.text,result) || !hanOk(result) && leaksChinese(result)) {
                notify('译文仍含中文（可能没翻译成功），已拦截、未写入；请重试或更换通道');
                translated = null;
                draftHistory.forgetOriginal();
                return;
            }

            writer = editorWrites.begin();
            el.focus();
            if (!currentChat() || composing || !valid(s) || typeof result!=='string' || !result.trim()) throw Error('会话或输入已变化');
            let ok = false, writeError = null;
            try { ok = await forceSetText(el, result); } catch (error) { writeError = error; }

            if (!draftTask.owns(job) || !currentChat() || composing || gate.revision()!==sendRevision) return;
            writer.target = result;
            if (writeError || !ok || !await gate.verify(el,result,cfg.lang))
                throw Error('无法确认编辑器真实草稿，已阻止发送');
            if (!draftTask.owns(job) || !currentChat() || composing || gate.revision()!==sendRevision || document.hidden ||
                readSendEditor(el,'visible')!==result) return;
            observed = value(el); editRev++; translated = {...snapshot(el),verified:true,original:originalText}; const difference=entityDifference(originalText,result);
            draftHistory.remember(originalText, clean(result));
            review={...snapshot(el),original:originalText,translated:value(el),back:'',memoryVariant,contextMessages,language:cfg.lang,provider:cfg.profiles[cfg.draft]?.name||PROVIDERS.find(([id])=>id===cfg.draft)?.[1]||cfg.draft};
            clearPreview();
            const reviewRequired=needsReview();
            if (!difference && !reviewRequired) gate.retainPlain(translated,result);
            if (reviewRequired) notify('译文为空，请重新翻译');
            else if (difference) notify(difference); else if (decision==='review' || cfg.lang==='zh-CN' || leaksChinese(result)) notify('请核对输入框中的译文，确认无误后再发送');
            else if (autoSend && !fallbackNote && !writeError && ok && !job.lostContext && !job.usedFallback && !document.hidden) sendAfter = true;
            else {
                notify((cfg.sendMode==='shortcut'?'已翻译，再按 Enter 或点击发送':cfg.sendMode === 'strict' ? '已替换，请核对输入框；按 Ctrl+Z 可撤销' : '已替换，再按 Enter 发送；Ctrl+Z 撤销') + fallbackNote);
            { // BT_DRAFT_HINT_DISMISS_V1
                const hint=toast?.textContent,box=el;
                const tick=()=>{if(!toast||toast.hidden||toast.textContent!==hint)return;if(!box.isConnected||!value(box).trim()){toast.hidden=true;clearTimeout(toastTimer);return;}setTimeout(tick,250);};
                setTimeout(tick,250);
            }
            }
            scheduleReverse();
        } catch (e) {
            if ((job && !draftTask.owns(job)) || gate.revision() !== sendRevision) return;
            if (e?.consent) consentDraft = s;
            if (currentChat()) {
                cancelConfirm();
                if (typeof result === 'string' && !isRefusal(result, s.text) && (hanOk(result) || !leaksChinese(result))) {
                    observed = value(el); editRev++; translated = null;
                    recoveryText.value = result; recovery.hidden = false;
                }

                if(String(e.message).includes('HTTP 429'))notify('翻译失败，原文保留：'+e.message);else notify('译文没有填进输入框：' + String(e.message || '').replace(/[。.]+$/, '') + '。再按一次 Enter 重试，或在右侧“翻译”里换一个通道。');
            }
            draftHistory.forgetOriginal();
        } finally {
            writer?.close();
            draftTask.finish(job);
        }
        // 一键模式：译文写入并稳定后立即发送（仍经过中文拦截和发送按钮校验）。
        if (sendAfter) {const approved=translated;setTimeout(() => { if (!document.hidden&&!composing&&!editorWrites.busy&&!draftTask.busy&&editor === el && approved&&translated===approved&&valid(approved)&&!leakBlocked(value(el))) act(el); }, 30);}
    }
