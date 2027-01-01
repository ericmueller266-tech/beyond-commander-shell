    function insert(el,text,andSend=false){
        // A tool may have closed in this click, before the next paint.
        // Recompute ownership and visibility now, without bypassing ready().
        if(accepts(el)){
            const before=generation;
            cancelAnimationFrame(frame);
            scrollOnly=false;
            draw();
            if(before!==generation || !accepts(el))throw Error('聊天已变化，请重新打开工具');
        }
        if(btSite.requiresInline(el) && !requireReady(el))throw Error('安全框未接管，文字发送已暂停');
        if(!accepts(el))return false;
        if(busy || ime || original!==null)throw Error('请先处理安全框里的译文或输入');
        stop();preview='';
        field.value=appendPhrase(field.value,text);
        say('');field.focus();
        scheduleReverse();
        if(andSend){
            if(needsTranslation(field.value))void translate(false,true);
            else action();
        }
        return true;
    }
    function refresh(){
        if(settings!==configRev){
            // Assigning value during composition discards the candidate.
            // The committed text must be checked under the new settings.
            if(ime && original!==null)return true;
            settings=configRev;stop();preview='';
            if(original!==null){
                const keep=hasCorrection(field.value,edited,initialTranslation);
                if(!keep)field.value=original;
                original=reviewAttachment=recoveredEdit=null;initialTranslation='';edited=false;
                say(keep?'设置改变，已保留修改，请重新核对。':
                    needsTranslation(field.value)?'设置改变，请重新翻译':'已恢复原文，请核对后发送');
                // A gesture on the previous review cannot send its replacement.
                return true;
            }else if(!busy && !error)notice='';
        }
    }
