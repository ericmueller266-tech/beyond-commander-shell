    // BT_CANTONESE_V1：发送语言是粤语时，刚翻好、写进输入框后一个字没改的粤语译文可以发（别的带汉字的照样拦）
    // BT_JAPANESE_SEND_V1
    const hanTarget = () => cfg.lang === 'yue' || cfg.lang === 'ja';
    const hanOk = text => cfg.lang === 'zh-CN' || cfg.lang === 'yue' || (cfg.lang === 'ja' && /[\u3040-\u30ff]/.test(String(text || '')));
    function yueDraftOk(text) { return hanTarget() && !!translated?.verified && valid(translated) && !!lastTranslated && clean(text) === lastTranslated; }
    const leakBlocked = text => leaksChinese(text) && !yueDraftOk(text);
    document.addEventListener('bt-verify-translated-han', e => { const el = composerAdapter.editorAt(e.target); if (el && yueDraftOk(value(el))) e.preventDefault(); }, true);
    function syncChinesePolicy() {
        try {
            paintHanChip?.();
        } catch {}
    }
    let paintHanChip = null;
    // 手动放行只适用于点发送并确认的这一条中文草稿，回车仍走翻译。
    // 每个站点独立保存选择，网页脚本不能改写。
    const HAN_KEY = 'bt:hanMode:v1';

    // The inline composer uses the target language, never a stored override.
    const manualHanMode=!btSite.requiresInline;
    let hanConfirm=false, hanPending=false, hanRevision=0;
    function applyHan(value){
        hanConfirm=!!value?.[location.host];
        paintHanChip?.();
    }
    if(manualHanMode){
        chrome.storage.onChanged.addListener((c,area)=>{
            if(area!=='local'||!c[HAN_KEY])return;
            hanRevision++;
            if(!hanPending)applyHan(c[HAN_KEY].newValue);
        });
        const initialHanRevision=hanRevision;
        chrome.storage.local.get(HAN_KEY,r=>{
            if(initialHanRevision===hanRevision&&!hanPending)applyHan(r?.[HAN_KEY]);
        });
    }
    async function toggleHan(event){
        if(!manualHanMode||!event.isTrusted||hanPending)return;
        const requested=!hanConfirm;
        hanPending=true;hanRevision++;
        try{
            hanConfirm=false;paintHanChip?.();
            const values=await chrome.storage.local.get(HAN_KEY);
            const all={...(values[HAN_KEY]||{})};
            if(requested)all[location.host]=true;else delete all[location.host];
            await chrome.storage.local.set({[HAN_KEY]:all});
            const revision=hanRevision;
            const saved=(await chrome.storage.local.get(HAN_KEY))[HAN_KEY];
            if(revision!==hanRevision||!!saved?.[location.host]!==requested)throw Error('changed');
            applyHan(saved);
            notify(hanConfirm?'已切换为“放中文”：回车仍先翻译。点击发送并确认后才发中文原文。':'已恢复“拦中文”：含中文的消息发不出去，回车会先翻译。');
        }catch{
            hanConfirm=false;paintHanChip?.();
            notify('未能确认切换结果，本页继续拦截中文。请重新检查设置。');
        }finally{hanPending=false;paintHanChip?.();}
    }
    let manualDraft = null;

    function manualMatches(button) {
        return manualDraft && manualDraft.button===button && strictGuardReady() &&
            valid(manualDraft.snapshot) && buttonFor(manualDraft.snapshot.el)===button;
    }
    document.addEventListener('bt-verify-manual-intent', e => {
        if (manualMatches(e.target)) e.preventDefault();
    },true);
    function strictGuardReady() {
        return !document.dispatchEvent(new Event('bt-strict-send-guard-ready', { cancelable: true }));
    }
    const guardUnavailable = '发送保护尚未就绪，已锁住发送。请重新加载补丁和聊天页。';
    function needsReview() {
        const r=currentReview();
        return !!r && !r.checked && (r.warnings || (r.warnings=translationChecks(r.original,r.translated,r.language))).length>0;
    }
