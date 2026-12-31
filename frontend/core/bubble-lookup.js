    function getModel(prov) {
        return isCustomProvider(prov) ? normalizeCustomProfile(prov,cfg.profiles?.[prov]).model : normalizeModel(prov, cfg.profiles?.[prov]?.model || MODELS[prov] || '');
    }

    function channelSignature(which = 'bubble') {
        const prov = cfg[which];
        if(isCustomProvider(prov)){try{const p=normalizeCustomProfile(prov,cfg.profiles?.[prov]);return JSON.stringify([prov,p.model,...customCacheParts(p),...configSignatureParts(tonePrompt(getCustomPrompt(cfg.prompts,which),cfg.tone),p.apiFormat)]);}catch{return JSON.stringify([prov,'unconfigured']);}}
        return JSON.stringify([prov, URLS[prov] || '', (prov === 'google' || prov === 'edge' || prov === 'local' || prov === 'hymt' || prov === 'off') ? '' : getModel(prov), ...(isAIProvider(prov) ? configSignatureParts(tonePrompt(getCustomPrompt(cfg.prompts, which),cfg.tone), normalizeAPIFormat(prov, cfg.profiles?.[prov]?.apiFormat)) : [])]);
    }

    function getBubbleCacheKey(src, to,contextMessages=[],incoming) {
        const hints=isAIProvider(cfg.bubble)?webInstruction('bubble',src,to):'';
        return JSON.stringify([...(usesContext(cfg.bubble) ? ['context-v4',webChatKey(),incoming] : []), channelSignature('bubble'), to, src,...(hints?[promptSignature(hints)]:[]),...(contextMessages.length?[contextSignature(contextMessages)]:[])]);
    }

    function getCachedBubble(src, to,contextMessages=[],incoming) {
        const manual=correctionFor(cfg.workbench,{scope:webChatKey(),lane:'bubble',to,source:src,variant:webVariant('bubble',src,to,contextMessages)});if(manual)return manual.text;
        const item = bubbleCache[getBubbleCacheKey(src, to, contextMessages,incoming)];
        if (item && item.text && !TC.dialogueEcho(item.text,src)) {
            item.t = Date.now();
            return item.text;
        }
        return null;
    }

    function setCachedBubble(src, to, text,contextMessages=[],incoming) {
        const k=getBubbleCacheKey(src,to,contextMessages,incoming),entry={text,t:Date.now()};
        bubbleCache[k]=entry;dirtyCache.set(k,entry);
        saveBubbleCache();
    }
