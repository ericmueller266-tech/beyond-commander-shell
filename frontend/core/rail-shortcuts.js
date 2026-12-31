    function changeLane(which, value) {
        cfg[which] = value;
        saveCfg();
        // 选了第三方通道：明确告诉用户内容会发到哪里
        if (value !== 'off' && value !== 'hymt') notify('已选' + shortProvider((PROVIDERS.find(([id]) => id === value) || [])[1] || cfg.profiles?.[value]?.name || value) + '：' + laneDestination(value));
        if (which === 'bubble') { if (value === 'off') clearBubbles(); scheduleScan(); }
        if (which === 'reverse') { if (value === 'off') cancelReverse(); else scheduleReverse(); }
        if (which === 'draft') schedulePreview();
        if (needsProviderSetup(value)) openSettings(value);
        syncBar();
    }

    // ===== UI 5.9 layout: right icon rail + docked panel + composer strip =====
    // Modeled on the common chat-translator layout: tools live in a right sidebar that narrows the chat
    // page instead of covering it; the controls used per message sit right above the input box.
    const DOCK_TABS = { translate: '翻译设置', replies: '快捷回复', listen: '录音转写' };
    function draftChord(e){
    if(e.metaKey||e.isComposing||e.keyCode===229||e.getModifierState?.('AltGraph'))return '';
    if(!e.ctrlKey&&!e.altKey&&!e.shiftKey&&/^F[24789]$/.test(e.code))return e.code;
    // 不占用输入法、系统键或复制粘贴等文本编辑快捷键。
    if(!/^(Key[A-Z]|Digit[0-9])$/.test(e.code)||!e.altKey)return '';
    return (e.ctrlKey?'Ctrl+':'')+'Alt+'+(e.shiftKey?'Shift+':'')+e.code.slice(-1);
}
function setupShortcut(parent,current,update){
    const holder=document.createElement('div');
    holder.style.cssText='display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0 10px;grid-column:1/-1';
    const record=document.createElement('button'),hint=document.createElement('small');
    record.type='button';record.setAttribute('aria-label','设置翻译快捷键');
    hint.style.cssText='flex-basis:100%;font-size:12px;line-height:1.5;opacity:.8';
    const paint=()=>{record.textContent='快捷键　'+current();hint.textContent='点击上方按钮，更换快捷键。';};
    let listening=false;
    record.onclick=()=>{listening=true;record.focus();record.textContent='请按快捷键…';hint.textContent='F2 / F4 / F7 / F8 / F9 或 Alt + 字母、数字，可加 Ctrl 或 Shift。Esc 取消。';};
    record.onblur=()=>{listening=false;paint();};
    record.onkeydown=e=>{
        if(!listening||e.key==='Tab')return;
        e.stopImmediatePropagation();e.preventDefault();
        if(e.key==='Escape'){listening=false;paint();return;}
        if(e.repeat||['Control','Shift','Alt','Meta'].includes(e.key))return;
        const chord=draftChord(e);
        if(!chord){hint.textContent='请换一个组合，例如 Alt + T 或 F8。';return;}
        listening=false;update(chord);paint();
    };
    holder.append(record,hint);parent.append(holder);paint();return holder;
}
    const SEND_MODES = [
        ['shortcut','快捷键翻译，回车发送','按快捷键翻译，核对后按回车或点击发送；纯外语可直接按回车发送。未翻译的中文按回车不会发送。','快捷键翻译'],
        ['quick', '回车翻译，再回车发送', '含汉字时先翻译，核对后再按 Enter 发送。外语直接发送', '翻译后确认'],
        ['direct', '回车翻译并直接发送', '外语直接发送，含汉字时先翻译，译文异常时停下核对', '一键翻译发送'],
        ['strict', '发送前再确认一次', 'Enter 翻译；发送时需要再按一次 Enter 确认（最稳妥）', '二次确认'],
    ];
    const FREE_LANES = ['google', 'edge', 'hymt'];
