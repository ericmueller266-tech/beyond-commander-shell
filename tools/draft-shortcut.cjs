const fs=require('node:fs'),path=require('node:path');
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
    const paint=()=>{record.textContent='快捷键　'+current();hint.textContent='点击上方按钮修改。只翻译，不自动发送。';};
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
function web(file){
    let s=fs.readFileSync(file,'utf8');
    if(s.includes('function draftChord('))return;
    function edit(a,b){if(s.split(a).length!==2)throw Error('Missing shortcut anchor '+a);s=s.replace(a,()=>b);}
    edit("['quick', 'direct', 'strict'].includes(cfg.sendMode)","['quick', 'direct', 'strict','shortcut'].includes(cfg.sendMode)");
    edit("const SEND_MODES = [",draftChord+'\n'+setupShortcut+"\n    const SEND_MODES = [\n        ['shortcut','快捷键翻译，点击发送','快捷键只写入译文。回车不发送，请核对后点发送按钮。','快捷键翻译'],");
    edit("barMode.addEventListener('change', paintModeHelp); paintModeHelp();",`barMode.addEventListener('change', paintModeHelp); paintModeHelp();
        const shortcutUI=setupShortcut(bar,()=>cfg.translateShortcut||'F8',v=>{cfg.translateShortcut=v;save();});
        function paintShortcut(){shortcutUI.style.display=cfg.sendMode==='shortcut'?'flex':'none';}
        barMode.addEventListener('change',paintShortcut);paintShortcut();`);
    edit("cfg.sendMode = v; save(); cancelConfirm(); syncBar();","if(cfg.sendMode!==v)invalidate();cfg.sendMode = v; save(); cancelConfirm(); syncBar();");
    edit("function translateBlockedDraft(target) {",`function translateBlockedDraft(target) {
        if(cfg.sendMode==='shortcut')return notify('未发送，请按 '+(cfg.translateShortcut||'F8')+' 翻译');`);
    edit("if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {",`if(cfg.sendMode==='shortcut'&&!own(e.target)&&!waContactControl(e.target)){
            const matched=draftChord(e)===(cfg.translateShortcut||'F8');
            if((matched||e.key==='Enter')&&composerAdapter.editorAt(e.target)){
                if(e.isComposing||e.keyCode===229||composing){e.stopImmediatePropagation();return;}
                if(e.key==='Enter'&&e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey){e.stopImmediatePropagation();return;}
                stop(e);
                if(e.repeat||!e.isTrusted)return;
                const field=sync(e.target);
                if(!field||!(e.target===field||field.contains(e.target)))return;
                if(!matched)return notify('快捷键模式：请按 '+(cfg.translateShortcut||'F8')+' 翻译，核对后点击发送');
                if(cfg.draft==='off')return notify('请先选择输入翻译通道');
                if(!strictGuardReady())return notify(guardUnavailable);
                return void translateDraft(field,false);
            }
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {`);
    edit("if (e.key === 'Enter' && !own(e.target) && leakBlocked(value(composerAdapter.editorAt(e.target)))) {",`if(cfg.sendMode==='shortcut' && e.key==='Enter'&&!own(e.target)&&composerAdapter.editorAt(e.target)){e.stopImmediatePropagation();return;}
        if (e.key === 'Enter' && !own(e.target) && leakBlocked(value(composerAdapter.editorAt(e.target)))) {`);
    edit("else notify((cfg.sendMode === 'strict' ?", "else notify((cfg.sendMode==='shortcut'?'已翻译，请核对后点击发送':cfg.sendMode === 'strict' ?");
    edit("if (needsTranslation(text)) return void translateDraft(el, cfg.sendMode === 'direct');","if (needsTranslation(text)) {if(cfg.sendMode==='shortcut')return notify('请先按 '+(cfg.translateShortcut||'F8')+' 翻译');return void translateDraft(el, cfg.sendMode === 'direct');}");
    edit("停止打字约半秒就在输入框上方显示译文；按 Enter 时直接使用，几乎不用等。","停止输入约半秒后预览译文，按当前设置的翻译键使用。");
    edit("cfg.sendMode === 'direct' ? '译文预览 · Enter 发送'","cfg.sendMode==='shortcut'?'译文预览 · '+(cfg.translateShortcut||'F8')+' 使用':cfg.sendMode === 'direct' ? '译文预览 · Enter 发送'");
    edit("这次预览不像正常译文，按 Enter 会重新翻译","这次预览不像正常译文，请按翻译键重试");
    edit("（按 Enter 仍会正常翻译）","（可按翻译键重试）");
    edit("点击上方按钮修改。只翻译，不自动发送。","点击上方按钮，更换快捷键。");

    fs.writeFileSync(file,s);
}
function signalWidget(input,bar,select,translate,feedback,blocked){
    const storageKey='cmd:draftShortcut:v1';
    let enabled=false,chord='F8';
    try{
        const stored=JSON.parse(localStorage.getItem(storageKey)||'{}');
        enabled=stored.enabled===true;
        if(/^(F[24789]|(?:Ctrl\+)?Alt\+(?:Shift\+)?[A-Z0-9])$/.test(stored.chord))chord=stored.chord;
    }catch{}
    const record=setupShortcut(bar,()=>chord,v=>{chord=v;remember();});
    const mode=select('回车',bar,[['default','默认方式'],['shortcut','快捷键翻译，点击发送']],enabled?'shortcut':'default',v=>{
        enabled=v==='shortcut';remember();paint();
        feedback(enabled?'回车不发送。请按 '+chord+' 翻译，核对后点击发送。':'已恢复默认回车方式');
    });
    if(mode?.parentElement?.parentElement===bar)mode.parentElement.after(record);
    function paint(){record.style.display=enabled?'flex':'none';}
    function remember(){
        try{localStorage.setItem(storageKey,JSON.stringify({enabled,chord}));}
        catch{feedback('快捷键仅本次生效，设置没有保存');}
    }
    paint();
    input.addEventListener('keydown',e=>{
        if(!enabled||e.isComposing||e.keyCode===229)return;
        const enter=e.key==='Enter'||e.code==='NumpadEnter';
        if(enter&&e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey)return;
        if(!enter&&draftChord(e)!==chord)return;
        if(blocked('ime')){e.stopImmediatePropagation();return;}
        e.preventDefault();e.stopImmediatePropagation();
        if(e.repeat||!e.isTrusted)return;
        if(enter){feedback('快捷键模式：按 '+chord+' 翻译，核对后点击发送');return;}
        if(!blocked('draft'))translate();
    },true);
    return ()=>enabled;
}
function signal(file){
    const source=fs.readFileSync(file,'utf8');
    const anchor="button('翻译偏好',bar,";
    if(!source.includes(anchor)||!source.includes('async function translateDraft()'))throw Error('Signal draft shortcut anchor missing');
    const init=[draftChord,setupShortcut,signalWidget].join('\n')+`
 const shortcutEnabled=signalWidget(input,bar,select,()=>translateDraft(),message=>{draftStatus.textContent=message;},stage=>{
   if(stage==='ime')return composing||Date.now()<imeUntil;
   if(cfg.draft==='off'){draftStatus.textContent='请先选择输入翻译通道';return true;}
   return busy||state.editing||productivity.isOpen();
 });
 `;
    const result=source.replace(anchor,()=>init+anchor)
        .replace("'翻译完成，请核对译文；Enter 发送，Shift+Enter 换行'","(shortcutEnabled()?'已翻译，请核对后点击发送':'翻译完成，请核对译文；Enter 发送，Shift+Enter 换行')")
        .replace('草稿已保留，稍后再按 Enter','草稿已保留，稍后再试')
        .replace('可再按 Enter 重试或更换通道','可重试或更换通道');
    fs.writeFileSync(file,result);
}
module.exports={web,signal,draftChord,setupShortcut,signalWidget};
