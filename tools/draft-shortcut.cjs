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
function signalWidget(input,bar,select,translate,feedback,blocked){
    const storageKey='cmd:draftShortcut:v1';
    let enabled=false,chord='F8';
    try{
        const stored=JSON.parse(localStorage.getItem(storageKey)||'{}');
        enabled=stored.enabled===true;
        if(/^(F[24789]|(?:Ctrl\+)?Alt\+(?:Shift\+)?[A-Z0-9])$/.test(stored.chord))chord=stored.chord;
    }catch{}
    const legacy=enabled;
    function restoreMode(){
        const key=typeof chatKey==='function' && chatKey();
        const saved=key && cfg.chatSendModes?.[key];
        const fallback=typeof cfg==='object' && cfg.defaultSendMode;
        enabled=saved ? saved==='shortcut' : fallback ? fallback==='shortcut' : legacy;
        mode.value=enabled?'shortcut':'default';
        paint();
    }
    const record=setupShortcut(bar,()=>chord,v=>{chord=v;remember();});
    const mode=select('回车',bar,[['default','默认方式'],['shortcut','快捷键翻译，回车发送']],enabled?'shortcut':'default',v=>{
        enabled=v==='shortcut';remember();paint();
        const key=typeof chatKey==='function' && chatKey();
        if(key){(cfg.chatSendModes??={})[key]=enabled?'shortcut':'quick';saveCfg(true);}
        feedback(enabled?'按 '+chord+' 翻译，核对后按回车或点击发送；未翻译的中文按回车不发送。':'已恢复默认回车方式');
    });
    if(mode?.parentElement?.parentElement===bar)mode.parentElement.after(record);
    function paint(){record.style.display=enabled?'flex':'none';}
    function remember(){
        try{localStorage.setItem(storageKey,JSON.stringify({enabled:typeof chatKey==='function'?legacy:enabled,chord}));}
        catch{feedback('快捷键仅本次生效，设置没有保存');}
    }
    restoreMode();
    input.addEventListener('keydown',e=>{
        if(!enabled||e.isComposing||e.keyCode===229)return;
        // Enter belongs to signalInputGate, including IME and Shift+Enter.
        if(draftChord(e)!==chord)return;
        if(blocked('ime')){e.stopImmediatePropagation();return;}
        e.preventDefault();e.stopImmediatePropagation();
        if(e.repeat||!e.isTrusted)return;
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
   return busy||state.threadLoading||state.sending||productivity.isOpen();
 });
 `;
    const result=source.replace(anchor,()=>init+anchor)
        .replace("'翻译完成，请核对译文；Enter 发送，Shift+Enter 换行'","(shortcutEnabled()?'已翻译，再按 Enter 或点击发送':'翻译完成，请核对译文；Enter 发送，Shift+Enter 换行')")
        .replace('草稿已保留，稍后再按 Enter','草稿已保留，稍后再试')
        .replace('可再按 Enter 重试或更换通道','可重试或更换通道');
    fs.writeFileSync(file,result);
}
module.exports={signal,draftChord,setupShortcut,signalWidget};
