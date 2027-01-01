// Build-time transformations for the pinned Signal web bridge.
const {replace,section}=require('./signal-source-edit.cjs');

function editingGesture(e) {
    if (e.type==='beforeinput') return e.inputType==='insertLineBreak' || e.inputType==='insertCompositionText';
    if (!e.type.startsWith('key')) return false;
    return e.isComposing || e.keyCode===229 || (e.key==='Enter'||e.code==='Enter'||e.code==='NumpadEnter') &&
        e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
}
const plainDraftSource = require('node:fs').readFileSync(require('node:path').join(__dirname,'../frontend/core/plain-draft.js'),'utf8');
const {addresses,entityDifference}=require('./translation-entities.cjs');
exports.signalWeb = require('./signal-web-send.cjs');
exports.signalReview = source => replace(source,
    "typeof draft.text !== 'string' || !chineseProblem(draft.text)",
    "typeof draft.text !== 'string' || !(draft.language==='zh-CN' || (draft.language==='ja' && /[ぁ-ヿ]/u.test(draft.text))) || !chineseProblem(draft.text)");


// The patch embeds these function bodies in the page closure in dependency order.
const {signalValueMatches,signalEdits,trackPlain,bindSignalPress}=require('./signal-draft-evidence.cjs');
const signalInputGate=require('./signal-input-gate.cjs');

exports.signalTools=source=>{
    const swap=(from,to)=>{source=replace(source,from,to);};
    swap('installWorkspaceTools({state,api,toast,reloadThread})','installWorkspaceTools({state,api,toast,reloadThread,sendPressed})');
    swap("enabled=v==='shortcut';remember();paint();","enabled=v==='shortcut';configRev++;confirmed=null;remember();paint();");
    swap('return ()=>enabled;','return Object.assign(()=>enabled,{chord:()=>chord,restoreMode});');
    swap('let draftRequest=0;','let draftRequest=0;let applyingDraft=false;');
    swap('if(!s.text.trim())return;busy=true;', 'if(!s.text.trim()||plainDraft(s.text)!==null)return;confirmed=null;busy=true;');
    swap("lane:'draft',force:cfg.lang==='zh-CN'","lane:'draft',force:true");
    swap('writeDraft(out);undo=',String.raw`
        applyingDraft=true;
        try{writeDraft(out);}finally{applyingDraft=false;}
        const safe=signalScope(state,input);
        if(input.value!==out||!signalValueMatches(input)||!canWrite(out))return;
        await Promise.resolve();
        if(ticket!==draftRequest||!safe()||rev!==configRev||composing||input.value!==out||!signalValueMatches(input)||document.hidden){
            draftStatus.textContent='输入框或引用已变化，未发送';return;
        }
        undo=`);
    swap('function cacheDescriptor(',plainDraftSource+'\n'+addresses+'\n'+entityDifference+'\nfunction cacheDescriptor(');
    swap('confirmed={id:s.id,text:out,epoch};','confirmed={id:s.id,text:out,epoch,safe,rev,original:s.text};');
    swap("if(cfg.reverse!=='off'){const translated=snap();", "const difference=entityDifference(s.text,out);if(difference){draftStatus.textContent=difference;toast(difference,true);} if(cfg.reverse!=='off'){const translated=snap();");
    swap("draftStatus.textContent='中文回翻：'+back","draftStatus.textContent=(difference?difference+'\\n':'')+'中文回翻：'+back");
    swap("cfg.draft!=='off' && !!confirmed && isSameDraft(confirmed,snap())","cfg.draft!=='off' && sending.verified()");
    source=section(source,' function beforeSend(){if(productivity.isOpen())',' let replyGeneration=0;',
        protectCaption+'\n'+editingGesture+'\n'+signalValueMatches+'\n'+signalEdits+'\n'+trackPlain+'\n'+bindSignalPress+'\n'+signalInputGate+'\n const sending=signalInputGate();');
    swap('return {beforeSend,reviewGuard,chineseAllowed,manualReady:()=>chineseAllowed()',
        'return {protectCaption,restoredDraft:sending.restoredDraft,watchAttachments:sending.watchAttachments,beforeSend:sending.beforeSend,authorize:sending.authorize,reviewGuard,chineseAllowed,reviewLanguage:()=>chineseAllowed()?cfg.lang:null,manualReady:()=>sending.manualReady()&&chineseAllowed()');
    return source;
};
const protectCaption=require('./signal-caption.cjs');

exports.signalPicker=source=>{
    const swap=(from,to)=>{source=replace(source,from,to);};
    swap("captionText='', choose, onClose","captionText='', choose, onClose, protectCaption");
    swap('const doSend = async format => {','const approve=draft?null:protectCaption?.(caption,[sendBtn,videoBtn]);\n    const doSend = async (format,event) => {\n      if(!draft&&!approve?.(event))return;');
    for(const format of ['gif','video'])swap("() => doSend('"+format+"')","e => doSend('"+format+"',e)");
    return source;
};
