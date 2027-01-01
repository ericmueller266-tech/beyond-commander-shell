    function back(){
        if(busy || original===null)return;
        initialTranslation='';edited=false;recoveredEdit=null;
        cancelReverse();field.value=original;original=reviewAttachment=null;preview='';say('');field.focus();
    }
    ui.back.onclick=e=>{if(e.isTrusted)back();};
    // An attachment watcher captures the site's input row. Park the review
    // under a weak editor key so a detached row cannot survive in draft history
    // or authorize its replacement, even in the same conversation.
    function captureAttachmentReview(){
        const check=btSite.watchCaption?.(editor);
        return check ? new WeakMap([[editor,check]]) : null;
    }
    function reviewOutput(output,warning,autoSend){
        press=null;
        reviewAttachment=captureAttachmentReview();
        // Keep the first source for Ctrl+Z across repeated edits and translations.
        original??=field.value;
        field.value=output;preview='';
        initialTranslation=field.value;edited=false;recoveredEdit=null;
        // The reviewed text, language and confirmation must agree even if a
        // fresh click arrives before the next layout.
        refreshShield();
        if(!busy && !host.hidden && !nativeActions)refreshSend();
        scheduleReverse();
        say(warning?'通道或上下文有变化，请仔细核对译文':'',warning);
        if(autoSend && !warning && !entityDifference(original,output) && !translationChecks(original,output,cfg.lang).length)
            void deliver();
    }
    // Convert punctuation only. NFKC on the whole body would change names,
    // identifiers, measurements and other user-supplied characters.
    function outgoingText(text){
        if(cfg.lang==='zh-CN' || hanTarget())return text;
        const symbols={'。':'.','、':',','【':'[','】':']','《':'<','》':'>','「':'"','」':'"','『':'"','』':'"','〈':'<','〉':'>'};
        return text.replace(/[！-／：-＠［-｀｛-～。、【】《》「」『』〈〉]/gu,
            ch=>symbols[ch] ?? String.fromCharCode(ch.charCodeAt(0)-0xfee0));
    }
    function needsTranslation(text){
        text=outgoingText(text);
        return cfg.lang==='zh-CN' ? /\p{Letter}/u.test(text) && !/\p{Script=Han}/u.test(text) : leaksChinese(text);
    }
    function needsRetranslation(){
        return original!==null && field.value!==initialTranslation && cfg.lang!=='zh-CN' && leaksChinese(outgoingText(field.value));
    }
    function targetMatches(text){
        if(cfg.lang==='zh-CN')return /\p{Script=Han}/u.test(text) || !/\p{Letter}/u.test(text);
        if(leaksChinese(text) && !hanOk(text))return false;
        if(!/\p{Letter}/u.test(text))return true;
        if(cfg.lang==='en')return /\p{Script=Latin}/u.test(text);
        if(cfg.lang==='ja')return /[ぁ-ヿ]/u.test(text);
        if(cfg.lang==='yue')return /\p{Script=Han}/u.test(text);
        return true;
    }
    function captureWebDraft(el){
        // The page may silently restore a draft before notifying us. Record
        // that revision now, so only later changes invalidate this snapshot.
        changed();
        return snapshot(el,true,watchComposer(el,true));
    }
    async function translate(background,direct=false,retry=false){
        const el=sync(),text=field.value.trim();
        const revision=original!==null;
        if(!el || busy || ime || document.hidden || !text || (revision && (background || !needsRetranslation())))return;
        if(background && (!previewAllowed() || text.length>3000 || !needsTranslation(text) || btSite.pickerCovers?.(el)))return;
        if(cfg.draft==='off')return say('请先开启输入翻译',true);
        if(text.length>12000)return say('原文过长，请分段翻译',true);
        if(!revision && !background && preview && valid(previewScope))return reviewOutput(preview,previewWarn,direct);
        if(el!==editor || field.value.trim()!==text)return;
        preview='';
        if(job){if(!background){job.requested=true;job.direct=direct;job.promote?.();}return;}
        clearTimeout(timer);
        const start=generation,rev=configRev,link=location.href,scope=captureWebDraft(el);
        if(!background)say('正在翻译…');
        let current;
        // Switching language can reject a request before the next layout clears it.
        const stillCurrent=()=>sync()===el && job===current && generation===start && rev===configRev && link===location.href;
        try{
            current=job=request(text,cfg.lang,'draft',retry,usesContext(cfg.draft)?getRecentContext(el,cfg.translationContext):[],null,{manual:!background});
            const result=await current.promise;
            if(!stillCurrent())return;
            // A modal picker owns focus and hides the composer. Never apply
            // or dispatch a delayed translation through that temporary state.
            if(btSite.pickerCovers?.(el)){
                if(!background || current.requested)say('');
                return;
            }
            if(!valid(scope))return say('输入区或引用已变化，请重新翻译',true);
            const output=outgoingText(result || '');
            if(!output?.trim() || isRefusal(output,text) || isAIProvider(cfg.draft) && looksLikeAnswer(output,text) || cfg.guardOutput!==false &&
                /(?:^|\n)\s*(?:system prompt|developer message|translation instructions|original text to translate|系统提示词|翻译指令)\s*[:：]/i.test(output))throw Error();
            if(!targetMatches(output) || echoedHan(text,output)){
                if(retry)return say(leaksChinese(output) && !hanTarget() && cfg.lang!=='zh-CN' ?
                    '重译后仍有中文，未写入网页，也未发送。请换个说法或直接输入外文。' :
                    '重译后仍不符合目标语言，未写入网页，也未发送。请检查原文或更换通道。',true);
                job=null;
                return translate(background && !current.requested,direct || current.direct,true);
            }
            previewWarn=!!(current.usedFallback || current.lostContext);
            if(background && !current.requested){previewScope=scope;preview=output;say('');}
            else reviewOutput(output,previewWarn,!revision && (direct || current.direct));
        }catch{if(stillCurrent())say('翻译失败，请重试或切换通道',true);}
        finally{if(current===job)job=null;layout();}
    }
    function action(shortcut=false){
        const start=generation;
        sync();
        if(start!==generation || url!==location.href)return;
        if(refresh())return;
        if(ime || Date.now()<until || !requireReady(editor))return;
        if(editSession?.complete)return;
        if(editSession && !editSession.current())return say('编辑对象已变化，请关闭后重新编辑。',true);
        if(busy){
            if(!flight)return say('正在结束上一条操作，请稍后重试。');
            if(flight.caption)return say('配文发送中，下一条请回到聊天后发送。');
            if(flight.typed){
                flight.next={shortcut,value:field.value};
                say('上一条发送后继续处理。');
            }
            return;
        }
        if(picker && editor===picker.el)adoptEmoji(editor,read(editor));
        if(cleanup){
            cleanup.send={shortcut,value:field.value};
            return;
        }
        const empty=!field.value.trim();
        const parts=btSite.inlineComposer(editor);
        if(!parts.caption && !parts.editing && (empty || needsRetranslation() ||
            original===null && needsTranslation(field.value)) && read(editor).occupied)
            return void clearBeforeReview(editor,shortcut);
        if(empty && parts.staged && !shortcut){
            const el=editor,start=generation,mark=stamp(el);
            const current=()=>start===generation && !ime && !busy && !field.value && ready(el) &&
                mark===stamp(el) && !read(el).occupied;
            return gate.sendImages(el,current,focusHandoff(el,current));
        }
        if(empty)return;
        if(original!==null && reviewAttachment && !reviewAttachment.get(editor)?.()){
            // Reverting to the source would silently discard manual corrections.
            // Bind the changed media for a new explicit confirmation only.
            if(hasCorrection(field.value,edited,initialTranslation))reviewAttachment=captureAttachmentReview();
            else back();
            say('附件已变化，请重新核对配文。',true);return;
        }
        if(needsRetranslation())return void translate(false);
        if(original!==null || !needsTranslation(field.value))return void deliver();
        if(cfg.sendMode==='shortcut' && !shortcut)return say('请先按 '+(cfg.translateShortcut||'F8')+' 翻译');
        void translate(false,cfg.sendMode==='direct');
    }
