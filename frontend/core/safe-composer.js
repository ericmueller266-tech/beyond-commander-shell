function attachmentPaste(files){
    const data=new DataTransfer();
    for(const file of files)data.items.add(file);
    return new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});
}
function createSafeComposer(parent) {
    const ui=buildSafeComposer(parent);
    const {host,field,status,send,tray,bar}=ui;
    const key=__k('inline-composer:'+location.origin);
    const events=new AbortController();
    let open=true,selected=false,temporary=false,watching,area,frame,oldHeight,ourHeight;
    let generation=0,busy=false,ime=false,until=0,url=location.href,settings=configRev;
    let returnFocus=false;
    let job,timer,original=null,imported,notice='',error=false,offered=false;
    let initialTranslation='',edited=false;
    let nativeOnly=false,hasDraft=false,preview='',previewWarn=false,previewScope;
    let typingKey='',lastPulse=0,idleTimer,failedWrite;
    function pauseTyping(){
        clearTimeout(idleTimer);
        const key=typingKey;
        typingKey='';
        if(key)void messageRules.pulse(key,false,'composer');
    }
    function publishTyping(){
        if(!messageRules.pulse || !messageRules.threadKey || !field.value.trim() || document.hidden ||
            busy || nativeOnly || !editor || host.hidden)return pauseTyping();
        const key=messageRules.threadKey(editor);
        if(typingKey!==key)pauseTyping();
        if(!key)return;
        const now=performance.now();
        if(!typingKey || now-lastPulse>=3000){
            typingKey=key;lastPulse=now;
            void messageRules.pulse(key,true,'composer');
        }
        clearTimeout(idleTimer);
        idleTimer=setTimeout(pauseTyping,5000);
    }
    const stop=()=>{
        clearTimeout(timer);
        const old=job;
        job=null;
        old?.cancel();
    };
    function say(text,danger=false){
        notice=text;error=danger;layout();
    }
    function reset(){
        generation++;
        pauseTyping();failedWrite=null;
        stop();
        imported=original=null;
        initialTranslation='';edited=false;
        field.value=preview=notice='';
        picker=null;ime=offered=temporary=returnFocus=false;
        url=location.href;
        layout();
    }
    function restoreHeight(){
        if(ourHeight && watching?.style.minHeight===ourHeight)watching.style.minHeight=oldHeight;
        ourHeight=null;
    }
    function read(el){
        const raw=readSendEditor(el,'raw'),text=readSendEditor(el,'visible');
        const known=raw!=null && text!=null;
        return {known,text,raw,occupied:!known || !!(clean(raw) || clean(text)),adopted:known && imported && imported.el===el &&
            clean(imported.text)===clean(text) && clean(imported.raw)===clean(raw)};
    }
    function accepts(el){
        if(!el || !open || temporary || el!==editor || !btSite.inlineComposer(el))return false;
        const d=read(el);
        return !d.occupied || d.adopted;
    }
    function insert(el,text,andSend=false){
        if(!accepts(el))return false;
        if(busy || ime || original!==null)throw Error('请先处理安全框里的译文或输入');
        stop();preview='';
        field.value=appendPhrase(field.value,text);
        say('');field.focus();
        if(andSend){
            if(leaksChinese(field.value))void translate(false,true);
            else action();
        }
        return true;
    }
    function refresh(){
        if(url!==location.href)reset();
        if(settings!==configRev){
            settings=configRev;stop();preview='';
            if(original!==null){field.value=original;original=null;say('设置改变，请重新翻译');}
        }
    }
    function layout(){if(!frame)frame=requestAnimationFrame(draw);}
    const observer=new ResizeObserver(layout);
    const mutations=new MutationObserver(layout);
    const listen=(target,type,fn)=>target?.addEventListener(type,fn,{capture:true,signal:events.signal});
    for(const type of ['resize','scroll','input','transitionend','focusin'])listen(window,type,layout);
    listen(window.visualViewport,'resize',layout);
    listen(window.visualViewport,'scroll',layout);
    listen(window,'pagehide',pauseTyping);
    listen(document,'visibilitychange',()=>{
        if(document.hidden){pauseTyping();stop();generation++;preview='';notice='';}
        layout();
    });
    function draw(){
        frame=0;
        if(!host.isConnected){dispose();return;}
        refresh();
        const el=editor,parts=el && btSite.inlineComposer(el);
        if(!parts || !visible(el) || !composerAdapter.active() || document.hidden ||
            composerAdapter.hasPreview(parts.footer) || modalBlocks(el,false,true) && !messageRules.picking?.(el)){
            pauseTyping();host.hidden=true;restoreHeight();return;
        }
        if(watching!==el || area!==parts.footer){
            restoreHeight();observer.disconnect();mutations.disconnect();
            watching=el;area=parts.footer;
            for(const n of new Set([el,el.parentElement,area,parts.pane]))if(n)observer.observe(n);
            mutations.observe(area,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['class','hidden','aria-label','data-icon']});
            for(const node of [parts.pane,document.documentElement])mutations.observe(node,{attributes:true,attributeFilter:['style','class']});
        }
        // Match the opaque surface behind the editable, even if the toolbar uses another theme.
        let bg;
        for(let n=el;n;n=n.parentElement){
            const color=getComputedStyle(n).backgroundColor;
            if(color.startsWith('rgb(')){bg=color;break;}
        }
        const style=getComputedStyle(el);
        bg ||= style.colorScheme==='dark'?'rgb(36, 38, 38)':'rgb(255, 255, 255)';
        const [r0,g,b0]=bg.match(/\d+/g).map(Number);
        const dark=(r0*299+g*587+b0*114)<145000;
        host.style.setProperty('--composer-bg',bg);
        host.style.setProperty('--composer-fg',dark?'#f7f8f8':'#111b21');
        host.style.setProperty('--composer-font',style.fontFamily);
        host.style.setProperty('--accent',dark?'#5bc993':'#087456');
        host.style.setProperty('--warning',dark?'#ffb4a8':'#ae2920');
        host.hidden=false;
        const d=read(el);
        if(!busy && open && !temporary && picker)adoptEmoji(el,d);
        hasDraft=d.occupied && !d.adopted && !busy;
        nativeOnly=!open || temporary || hasDraft;
        if(nativeOnly)pauseTyping();
        if(failedWrite && (failedWrite.el!==el || failedWrite.text!==d.text || !hasDraft)){
            failedWrite=null;notice='';
        }
        bar.hidden=nativeOnly;
        // The site may focus its empty composer after opening a conversation.
        // Do not steal focus from a picker, caption or programmatic write.
        if(!nativeOnly && !busy && !writing && !composing && !picker &&
            document.activeElement===el && parts.mic && visible(parts.mic) &&
            !messageRules.picking?.(el) && !modalBlocks(el))field.focus({preventScroll:true});
        if(returnFocus && !nativeOnly && !busy){
            returnFocus=false;
            if(document.activeElement===el || document.activeElement===document.body)field.focus({preventScroll:true});
        }
        const reviewMode=original!==null;
        const lang=LANGS.find(([id])=>id===cfg.lang)?.[1] || cfg.lang;
        const label=reviewMode?'核对 · '+lang:'';
        ui.label.hidden=!reviewMode;
        ui.toggle.ariaLabel=(label || '安全输入')+'，切回原生框';
        if(ui.label.textContent!==label)ui.label.textContent=label;
        ui.toggle.title=reviewMode?'Ctrl+Z 逐步撤销，退到初始译文后再按一次恢复原文。点击切回原生框':'中文只在安全框翻译，点击切回网页原生输入';
        const action=reviewMode?'确认发送':leaksChinese(field.value)?'翻译':'发送';
        send.title=send.ariaLabel=action;
        send.hidden=busy || nativeOnly || !field.value.trim();
        send.disabled=ui.toggle.disabled=field.readOnly=busy;
        ui.bring.hidden=!open && !offered || !hasDraft || !d.known || !d.text;
        ui.native.hidden=!hasDraft || !open || temporary;
        ui.restore.hidden=open && !temporary;
        ui.back.hidden=nativeOnly || !reviewMode || busy || !notice;
        const message=failedWrite ? notice : hasDraft && open && !temporary ? (d.known?'网页已有草稿，尚未覆盖':'读不到可靠正文，请核对原生框') :
            nativeOnly ? (temporary?'临时使用原生框':'') : notice || preview;
        if(status.textContent!==message)status.textContent=message;
        status.hidden=!message;status.dataset.error=String(error && (!nativeOnly || !!failedWrite));
        tray.hidden=!message && ui.restore.hidden && ui.bring.hidden && ui.back.hidden;
        let r=el.getBoundingClientRect();
        if(r.width<130 || r.height<12){host.hidden=true;restoreHeight();return;}
        const control=parts.mic && visible(parts.mic) ? parts.mic : composerAdapter.buttonFor(el);
        const b=control?.getBoundingClientRect();
        const external=!!b && b.left>=r.right-1 && b.width>=24 && b.height>=24 && b.width<=72 && b.height<=72;
        send.classList.toggle('external',external);
        host.style.width=r.width+'px';
        if(!nativeOnly){
            field.style.height='21px';
            const lines=Math.min(147,Math.max(21,field.scrollHeight));
            field.style.height=lines+'px';
            if(lines>21){
                if(!ourHeight)oldHeight=el.style.minHeight;
                const height=lines+10+'px';
                if(ourHeight!==height){el.style.minHeight=ourHeight=height;}
            }else restoreHeight();
        }else restoreHeight();
        r=el.getBoundingClientRect();
        Object.assign(host.style,{left:r.left+'px',top:r.top+'px',height:r.height+'px',width:r.width+'px'});
        if(external){
            const box=control.getBoundingClientRect();
            Object.assign(send.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
        }else send.removeAttribute('style');
        if(!tray.hidden){
            const a=area.getBoundingClientRect();
            const top=Math.min(a.top,strip && !strip.hidden && strip.getBoundingClientRect().top>0?strip.getBoundingClientRect().top:innerHeight);
            Object.assign(tray.style,{maxWidth:Math.min(innerWidth-16,Math.max(250,r.width))+'px',
                right:Math.max(8,innerWidth-r.right)+'px',top:top>tray.offsetHeight+8?'auto':a.bottom+4+'px',
                bottom:top>tray.offsetHeight+8?innerHeight-top+4+'px':'auto'});
        }
    }
    function select(value,temp=false){
        if(busy)return;
        pauseTyping();failedWrite=null;notice='';
        selected=true;stop();temporary=temp;offered=false;
        if(!temp){
            open=value;
            chrome.storage.local.set({[key]:open}).catch(()=>notify('模式未能保存'));
        }
        layout();
        if(value)requestAnimationFrame(()=>{if(!nativeOnly)field.focus();});
        else editor?.focus();
    }
    chrome.storage.local.get([key]).then(data=>{
        if(!selected && !field.value && data[key]===false)open=false;
        layout();
    }).catch(layout);
    ui.toggle.onclick=ui.native.onclick=e=>{if(e.isTrusted)select(false);};
    ui.restore.onclick=e=>{if(e.isTrusted)select(true);};
    ui.bring.onclick=e=>{
        const el=sync();
        if(!e.isTrusted || !el || busy)return;
        changed();const s=snapshot(el,true);
        if(!s.text || s.raw==null || !valid(s))return notify('无法读取草稿，请核对原生框');
        if(field.value && !window.confirm('要用网页草稿替换安全框里的文字吗？'))return;
        if(!valid(s))return;
        imported=s;original=null;preview='';field.value=s.text;
        select(true);say('发送时才替换网页草稿');
    };
    function back(){
        if(busy || original===null)return;
        initialTranslation='';edited=false;
        field.value=original;original=null;preview='';say('');field.focus();
    }
    ui.back.onclick=e=>{if(e.isTrusted)back();};
    function reviewOutput(output,warning,autoSend){
        original=field.value;
        field.value=output;preview='';
        initialTranslation=field.value;edited=false;
        say(warning?'通道或上下文有变化，请仔细核对译文':'',warning);
        if(autoSend && !warning && !entityDifference(original,output) && !translationChecks(original,output,cfg.lang).length)
            void deliver();
    }
    async function translate(background,direct=false){
        const el=sync(),text=field.value.trim();
        if(!el || !open || temporary || busy || ime || document.hidden || !text || original!==null)return;
        if(background && (!previewAllowed() || text.length>3000 || !leaksChinese(text)))return;
        if(cfg.draft==='off')return say('请先开启输入翻译',true);
        if(text.length>12000)return say('原文过长，请分段翻译',true);
        if(!background && preview && valid(previewScope))return reviewOutput(preview,previewWarn,direct);
        if(el!==editor || !open || field.value.trim()!==text)return;
        preview='';
        if(job){if(!background){job.requested=true;job.direct=direct;job.promote?.();}return;}
        clearTimeout(timer);
        const start=generation,rev=configRev,link=location.href,scope=snapshot(el,true);
        scope.safe=watchComposer(el,true);
        if(!background)say('正在翻译…');
        let current;
        try{
            current=job=request(text,cfg.lang,'draft',false,usesContext(cfg.draft)?getRecentContext(el,cfg.translationContext):[],null,{manual:!background});
            const output=await current.promise;
            if(sync()!==el || job!==current || generation!==start || rev!==configRev || link!==location.href)return;
            if(!valid(scope))return say('输入区或引用已变化，请重新翻译',true);
            if(!output?.trim() || isRefusal(output,text) || isAIProvider(cfg.draft) && looksLikeAnswer(output,text) || cfg.guardOutput!==false &&
                /(?:^|\n)\s*(?:system prompt|developer message|translation instructions|original text to translate|系统提示词|翻译指令)\s*[:：]/i.test(output))throw Error();
            if(leaksChinese(output))return say('译文含中文或中文标点，未写入。请重试或切回原生模式核对',true);
            previewWarn=!!(current.usedFallback || current.lostContext);
            if(background && !current.requested){previewScope=scope;preview=output;say('');}
            else reviewOutput(output,previewWarn,direct || current.direct);
        }catch{if(current===job)say('翻译失败，请重试或切换通道',true);}
        finally{if(current===job)job=null;layout();}
    }
    function action(shortcut=false){
        refresh();
        if(ime || busy || Date.now()<until || !field.value.trim() || nativeOnly)return;
        if(original!==null || !leaksChinese(field.value))return void deliver();
        if(cfg.sendMode==='shortcut' && !shortcut)return say('请先按 '+(cfg.translateShortcut||'F8')+' 翻译');
        void translate(false,cfg.sendMode==='direct');
    }
    send.onclick=e=>{if(e.isTrusted && e.detail<=1)action();};
    field.oncompositionstart=()=>{ime=true;stop();};
    field.oncompositionend=()=>{ime=false;until=Date.now()+100;};
    field.oninput=e=>{
        if(e.isTrusted){
            if(editor && url===location.href && stamp(editor)===context)publishTyping();
            else pauseTyping();
        }
        // Keep browser undo grouping for typing, paste and IME. Typing the
        // original translation again by hand is itself an undoable edit.
        if(original!==null)edited=!(e.inputType==='historyUndo' && field.value===initialTranslation);
        stop();preview='';say('');
        if(original===null && previewAllowed())timer=setTimeout(()=>translate(true),450);
    };
    field.onkeydown=e=>{
        if(!e.isTrusted || ime || e.isComposing || e.keyCode===229)return;
        if(e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase()==='z' &&
            original!==null && !edited && field.value===initialTranslation){
            e.preventDefault();
            if(!e.repeat)back();
            return;
        }
        if(e.key==='@' && !busy && editor && !read(editor).occupied &&
            (!field.value || /\s$/.test(field.value.slice(0,field.selectionStart)))){
            e.preventDefault();select(false,true);
            if(document.activeElement===editor)document.execCommand('insertText',false,'@');
            return;
        }
        const shortcut=cfg.sendMode==='shortcut' && draftChord(e)===(cfg.translateShortcut||'F8');
        if(shortcut || e.key==='Enter' && !e.shiftKey){
            e.preventDefault();
            if(!e.repeat && (shortcut || !e.altKey && !e.ctrlKey && !e.metaKey))action(shortcut);
        }
    };

    field.onpaste=e=>{
        const files=Array.from(e.clipboardData?.files || []);
        if(!files.length)return;
        e.preventDefault();
        const el=sync();
        if(!e.isTrusted || !el || busy || read(el).occupied || !btSite.inlineComposer(el))
            return say('请先处理网页草稿，再用附件按钮添加文件',true);
        stop();
        // Never forward the clipboard's text/plain or text/html alongside files.
        const paste=attachmentPaste(files);
        el.focus();
        if(el!==sync() || document.activeElement!==el || read(el).occupied)return;
        if(el.dispatchEvent(paste))say('如未出现附件预览，请使用网页附件按钮');
        if(document.activeElement===el && !read(el).occupied)field.focus();
    };
    let picker;
    listen(document,'pointerdown',e=>{
        if(!busy && open && !nativeOnly && e.isTrusted && editor && messageRules.picking?.(editor)){
            picker={el:editor,mark:stamp(editor),before:read(editor).text,position:field.selectionStart,until:performance.now()+1500};
        }else picker=null;
    });
    // Keep the original emoji in the site model until a verified replacement.
    // Only adopt a contiguous insertion from an actual picker interaction.
    function adoptEmoji(el,d){
        if(!picker || picker.el!==el || picker.mark!==stamp(el) || performance.now()>picker.until ||
            !d.known || !d.text || picker.before==null || !emojiOnlyEdit(picker.before,d.text))return;
        const {before,position}=picker;
        let i=0;
        while(i<before.length && before[i]===d.text[i])i++;
        const insert=d.text.slice(i,i+d.text.length-before.length);
        if(!insert || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(insert) ||
            before.slice(0,i)+insert+before.slice(i)!==d.text || leaksChinese(insert))return;
        picker=null;stop();preview='';
        field.focus({preventScroll:true});
        field.setSelectionRange(position,position);
        if(ui.root.activeElement!==field || !document.execCommand('insertText',false,insert))return;
        changed();imported={el,text:d.text,raw:d.raw,rev:editRev};
        say('');field.focus();
    }
    async function inspect(s){
        const tag=crypto.randomUUID();
        const el=s.el;
        el.setAttribute('data-bt-read',tag);
        try{
            const decision=await globalThis.__btRuntime.host('verifyDraft',{tag,text:s.text,language:cfg.lang,stage:'inspect',requireModel:!!btSite.requireModel},2200);
            return decision==='match' && el.getAttribute('data-bt-read')===tag;
        }finally{if(el.getAttribute('data-bt-read')===tag)el.removeAttribute('data-bt-read');}
    }
    async function deliver(){
        const el=sync();
        refresh();
        if(!el || !open || busy || temporary || ime || host.hidden || !btSite.inlineComposer(el))return;
        const text=clean(field.value),source=original ?? field.value;
        if(!text || leaksChinese(text) || text.length>12000)return say('含中文或文字过长，请修改后发送',true);
        if(writing || outgoing || composing || gate.verifying() || !strictGuardReady() || offline())
            return say('输入框或连接尚未就绪，请稍后重试',true);
        const d=read(el);
        if(d.occupied && !d.adopted)return say('请先处理网页草稿',true);
        const s=snapshot(el,true),start=generation,seq=gate.revision();
        s.safe=watchComposer(el,true);
        const current=()=>sync()===el && start===generation && s.url===location.href && s.config===configRev &&
            s.epoch===epoch && s.mark===stamp(el) && s.safe() && s.safe.body(true,true) &&
            !composing && !document.hidden && gate.revision()===seq && !!btSite.inlineComposer(el);
        const unchanged=()=>current() && visible(el) && readSendEditor(el,'visible')===s.text &&
            readSendEditor(el,'raw')===s.raw;
        if(!unchanged())return say('请先核对原生框和附件',true);
        if(cfg.sendMode==='strict' && !window.confirm('确认发送以下内容？\n\n'+text))return;
        busy=true;
        let attempted=false;
        stop();
        say('正在核对草稿…');
        try{
            const decision=await globalThis.__btRuntime.host('checkDraft',{text,language:cfg.lang},3500);
            if((decision!=='ok' && !(decision==='review' && cfg.lang==='zh-CN' && !leaksChinese(text))) ||
                !unchanged() || !await inspect(s) || !unchanged() || writing || outgoing || gate.verifying())throw Error();
            writing=true;
            cancelConfirm();cancelReverse();translated=review=null;
            try{
                el.focus();
                if(!unchanged() || !await forceSetText(el,text,true) || !current())throw Error();
                writeTarget=text;
                if(!await gate.verify(el,text,cfg.lang) || !current() || readSendEditor(el,'visible')!==text)throw Error();
                observed=value(el);
                editRev++;
                translated={...snapshot(el,true),safe:s.safe,verified:true,original:source,safeWriteCurrent:current,nativePlain:true,plainOnly:true};
                if(cfg.sendMode==='strict')pending=translated;
            }finally{writing=false;writeTarget=null;}
            // Let the actual button through only during the verified dispatch.
            send.hidden=true;
            if(!current())throw Error();
            attempted=true;
            if(!await gate.sendSafe(el,translated))throw Error();
            if(start===generation){reset();returnFocus=true;}
        }catch{
            if(start===generation){
                imported=null;
                pauseTyping();cancelReverse();
                if(read(el).text===text)failedWrite={el,text};
                say(attempted ? (error && notice || '请先核对聊天记录，确认没有发出再重试。') :
                    failedWrite?'译文已填入，正文核验未通过，未发送。':'未发送，译文已保留，请核对网页草稿。',true);
            }
        }finally{
            cancelConfirm();busy=false;layout();
            if(editor===el && !read(el).occupied && document.activeElement===el)field.focus();
        }
    }
    function dispose(){
        reset();events.abort();observer.disconnect();mutations.disconnect();
        restoreHeight();cancelAnimationFrame(frame);host.remove();
    }
    layout();
    return {layout,switchChat:reset,dispose,insert,accepts,
        suppressReverse(el){return !!el && (busy || failedWrite?.el===el && failedWrite.text===value(el));},
        gateNotice(el,reason){
            if(!el || host.hidden || !(busy || failedWrite?.el===el && failedWrite.text===value(el)))return false;
            say(reason,true);return true;
        },
        sentNative(el,text){
            if(!busy && failedWrite?.el===el && failedWrite.text===text)reset();
        },
        ownsDraft(el){
        return open && !temporary && !nativeOnly && !host.hidden && el===editor &&
            (busy || !!imported && read(el).adopted);
    },offer(el){
        if(el===editor){offered=true;layout();}
    }};
}
