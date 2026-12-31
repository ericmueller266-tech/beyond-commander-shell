    // Keep the rail active without allocating every settings control in every tab.
    function buildTranslationPane() {
        // ---- translate pane (keeps #ct-bar and barRefs for the existing lane logic) ----
        bar = make('div', null, dockPanes.translate);
        bar.id = 'ct-bar'; bar.dataset.trOwned = '1';
        const ws = make('div', null, bar); ws.className = 'bt-ws'; ws.title = '当前工作区（每个工作区的通道和语言单独记忆）';
        make('span', null, ws).className = 'bt-ws-dot'; make('span', '', ws).className = 'bt-ws-name';
        make('h4', '翻译通道', bar);
// #include core/rail-channels.js
        for (const [which, label, hint] of RAIL_CHANNELS) {
            const g = make('label', null, bar); g.className = 'ct-group'; g.title = label + '翻译：' + hint;
            make('span', label, g).className = 'ct-name';
            const sel = make('select', null, g); sel.setAttribute('aria-label', label + '翻译通道');
            for (const [v, tx] of [['off', '关闭'], ...compactProviders(PROVIDERS,cfg.profiles,customProviderOptions(cfg.profiles))]) { const o = make('option', isCustomProvider(v)?tx:shortProvider(tx), sel); o.value = v; o.title = tx; }
            sel.value=Array.from(sel.options).some(o=>o.value===cfg[which])?cfg[which]:'off';
            sel.addEventListener('change', () => changeLane(which, sel.value));
            const st = make('span', '', g); st.className = 'ct-st';
            make('small', hint, g).className = 'ct-help';
            const dest = make('small', laneDestination(cfg[which]), g); dest.className = 'ct-help ct-dest';
            barRefs[which] = { sel, st, dest };
        }
        make('h4', '发送', bar);
        const lg = make('label', null, bar); lg.className = 'ct-group';
        make('span', '语言', lg).className = 'ct-name';
        barLang = make('select', null, lg); barLang.setAttribute('aria-label', '发送语言');
        for (const [v, tx] of LANGS) make('option', tx, barLang).value = v;
        barLang.value = cfg.lang;
        barLang.addEventListener('change', () => setLang(barLang.value));
        make('span', '', lg);
        const toneGroup = make('label', null, bar); toneGroup.className = 'ct-group'; toneGroup.title = '语气：AI 通道翻译时使用的表达风格';
        make('span', '语气', toneGroup).className = 'ct-name';
        barTone = make('select', null, toneGroup); barTone.setAttribute('aria-label', '语气');
        for (const [id, title] of BT_TONES) make('option', title, barTone).value = id;
        barTone.value = cfg.tone || 'custom';
        barTone.onchange = () => { try { validateToneBudget(cfg.prompts, barTone.value); cfg.tone = barTone.value; saveCfg(); paintWebEnvironment(); } catch (e) { barTone.value = cfg.tone; notify(e.message); } };
        make('span', '', toneGroup);
        const mg = make('label', null, bar); mg.className = 'ct-group';
        make('span', '回车', mg).className = 'ct-name';
        const barMode = make('select', null, mg); barMode.setAttribute('aria-label', '回车发送方式');
        for (const [id, title, help] of SEND_MODES) { const o = make('option', title, barMode); o.value = id; o.title = help; }
        barMode.addEventListener('change', () => setSendMode(barMode.value));
        make('span', '', mg);
        const modeHelp = make('small', '', mg); modeHelp.className = 'ct-help';
        const shortcutUI=setupShortcut(bar,()=>cfg.translateShortcut||'F8',v=>{cfg.translateShortcut=v;save();});
        // 载入另一个会话的设置不会触发原生 change，说明和控件必须跟随实际发送模式。
        let shownMode;
        refreshSendMode = () => {
            if (barMode.value !== cfg.sendMode) barMode.value = cfg.sendMode;
            if (shownMode === cfg.sendMode) return;
            shownMode = cfg.sendMode;
            modeHelp.textContent = SEND_MODES.find(([id]) => id === shownMode)?.[2] || '';
            shortcutUI.style.display = shownMode === 'shortcut' ? 'flex' : 'none';
        };

        make('h4', '更顺手', bar);
        const check = (key, title, help, fallback, onChange) => {
            const l = make('label', null, bar); l.className = 'bt-check';
            const c = make('input', null, l); c.type = 'checkbox'; c.checked = fallback ? cfg[key] !== false : cfg[key] === true;
            const t = make('span', title, l); make('small', help, t);
            c.addEventListener('change', () => { cfg[key] = c.checked; save(); onChange?.(); });
        };
                const addressRow=make('label',null,bar);addressRow.className='ct-group';
        make('span','聊天称呼',addressRow).className='ct-name';
        addressField=make('input',null,addressRow);addressField.type='text';addressField.maxLength=32;
        addressField.placeholder='仅用于 AI 输入翻译';addressField.value=chatAddress();
        addressField.style.cssText='min-width:0;width:100%;border:1px solid var(--b-line,#ccd6e4);background:var(--b-bg,transparent);color:inherit;padding:6px;border-radius:8px;font:inherit';
        let editScope='';
        addressField.onfocus=()=>{editScope=webChatKey();};
        addressField.onchange=()=>{
            const key=webChatKey();
            if(!key||editScope!==key||!editor||context!==stamp(editor)){addressField.value=chatAddress();return notify('聊天已切换，未修改称呼。');}
            const name=addressField.value.trim().slice(0,32);
            cfg.chatAddresses=(Array.isArray(cfg.chatAddresses)?cfg.chatAddresses:[]).filter(x=>Array.isArray(x)&&x[0]!==key).slice(-99);
            if(name)cfg.chatAddresses.push([key,name]);
            saveCfg();
        };

        check('livePreview', '边打边翻译', '停止输入约半秒后预览译文，按当前设置的翻译键使用。', true, () => { clearPreview(); schedulePreview(); });
        check('groupTranslate', '群聊消息翻译', '关掉后，WhatsApp 群聊里的消息不自动翻译（私聊照常），省翻译额度。', true, () => { messageRules.invalidateGroup?.(); scan(); });
        make('h4', '版本与问题反馈', bar);
        const about = make('div', null, bar); about.className = 'bt-about';
        make('b', '出海指挥舱 翻译补丁 ' + BT_UI_VERSION, about);
        make('small', '遇到问题时点“导出错误日志”，把下载的文件发给客服。日志只在你点导出时才离开电脑，密钥会自动隐藏。', about);
        const aboutBtns = make('div', null, about); aboutBtns.className = 'bt-about-btns';
        button('导出错误日志', aboutBtns, () => btExportLog()).className = 'bt-primary';
        button('导出页面结构', aboutBtns, () => btExportStructure()).title = '消息翻译不工作、网站改版时用：只导出页面结构，不含聊天内容';
        button('导出翻译失败记录', aboutBtns, () => btExportFailures()).title = '翻译通道显示“失败”时用：每一步为什么没成，只有原因和字数，不含聊天内容';
        button('清空日志', aboutBtns, () => btClearLog());
        check('previewPaid', '付费 AI 通道也边打边翻译', '每次停顿都会请求一次，会多消耗额度；默认只对免费通道开启。', false, () => { clearPreview(); schedulePreview(); });
        syncBar();
        paintWebEnvironment();
    }
