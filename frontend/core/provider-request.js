    function retryDeepL(task, response, restart) {
    if (task.done || task.gatewayRetried || task.options?.provider !== 'deepl' ||
        task.customPrompt === 'reply' || ![502,503,504].includes(response.status)) return false;
    const headers = response.responseHeaders || response.headers;
    const after = typeof headers === 'string'
        ? /^retry-after:[ \t]*([^\r\n]*)/im.exec(headers)?.[1]
        : headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'];
    let delay = 700;
    if (after != null) {
        const value = String(after).trim();
        delay = /^\d+$/.test(value) ? Number(value)*1000 : Date.parse(value)-Date.now();
        if (!Number.isFinite(delay) || delay > 2000) return false;
    }
    task.gatewayRetried = true;
    clearTimeout(task.timer);
    task.transport = null;
    task.timer = setTimeout(() => { if (!task.done) restart(task); }, Math.max(400, delay));
    return true;
}
    function startRequest(t) {
        if (t.done) return;
        if (t.version !== configRev) return queueMicrotask(() => finish(t, Error('已取消')));
        if (t.provider === 'local') t.provider = LOCAL_GONE[t.which] || 'edge';   // R46：万一哪里还存着“本地离线”
        if ((t.provider === 'edge' || t.provider === 'hymt') && t.customPrompt !== 'reply') {
            if (t.provider === 'hymt' && !t.hymtStarted) { t.hymtStarted = true; return startHymt(t); }
            // 混元没翻成：用户在这个网页里同意过才改用微软，否则问用户（不悄悄发到第三方）
            if (t.provider === 'hymt' && !consent.edge) return needConsent(t, 'hymt', 'edge', t.hymtWhy);
            if (!t.edgeStarted) { t.edgeStarted = true; return startEdge(t); }
            // 微软没翻成：同意过才改用谷歌
            if (!consent.google) return needConsent(t, 'edge', 'google', t.edgeWhy);
        }
        const p = t.options;
        // A missing profile is a valid path to Google for translation only.
        if (t.customPrompt === 'reply' && (!p || !isAIProvider(p.provider)))
            return finish(t, Error('智能回复请先选择 AI 消息翻译通道'));
        // Chat revisions cancel work, but the same upstream route still has to wait.
        const service=p?.custom?'custom:':p?.provider||'google';
        const route={provider:p?.custom?t.provider:service,url:p?.url,model:p?.model,key:p?.key};
        const manual=t.manual;
        t.manual=false; // Only the first attempt may bypass a hold.
        const limited=checkLimit(route,null,manual);
        if(limited)return queueMicrotask(()=>finish(t,Error('本次未发送，仍在等待重试。'+limitMessage(service,limited.kind,(limited.until-Date.now())/1000))));
        const hasContext = t.contextMessages && t.contextMessages.length > 0 && p && p.provider !== 'deepl';
        const isReply = t.customPrompt === 'reply';

        let userContent = '', systemContent = '';

        if (isReply) {
            systemContent = `你是用户的聊天参谋，替用户（标记为【我】）写下一句要发给聊天对象（标记为【对方】）的话。根据对话背景和选中的那条消息，给出 3 条风格不同的中文回复建议。

身份说明：对话记录里【我】是用户本人，【对方】是聊天对象。你写的每一条都是【我】要说的话，必须站在【我】的立场，绝不能替【对方】说话，也不要把【我】说过的内容当成对方说的。

要求：
- 像真人聊天：口语化、自然、有温度，不要客套，不要说教，不要复读对方原话。
- 三条风格各不相同：第 1 条温暖体贴；第 2 条轻松俏皮或带点幽默；第 3 条用提问接话，引导对方继续聊。
- 每条一到两句，简短。
- 严格只输出 3 行，每行一条回复；不要编号、引号、前缀或任何解释。`;
            const ctx = hasContext ? `最近的对话（按时间顺序，【我】=用户本人，【对方】=聊天对象）：\n${t.contextMessages.join('\n')}\n\n` : '';
            userContent = t.lastFromMe
                ? `${ctx}选中的消息是【我】刚发出的：\n${t.text}\n\n对方还没有回复。请以【我】的身份，给出 3 条接下来可以继续发的中文消息（补充、追问或换个话题），每行一条：`
                : `${ctx}选中的消息是【对方】发来的：\n${t.text}\n\n请以【我】的身份回复对方，输出 3 条中文回复建议，每行一条：`;
        } else if (p && p.provider !== 'deepl') {
            // 翻译提示词在翻译公共代码里：每家按自己的官方建议写（OpenAI / Claude / Gemini / Cohere / 通用），规则一致
            const prompt = TC.aiPrompt({ provider: p.provider, model: p.model, apiFormat: p.apiFormat, to: t.to, text: t.text,
                context: hasContext && !t.strict ? t.contextMessages : [], author: t.author || '', strict: t.strict });
            systemContent = prompt.system; userContent = prompt.user;
        }

        systemContent = composePrompt(systemContent, t.instruction || '', t.to);
        // 各家官方文档里的生成参数（低温度、关掉翻译用不上的思考等）；服务商拒绝时去掉这些参数重发一次（见 onload）
        const useExtras = !!p && !p.custom && !isReply && !t.noExtras && TC.paramsAllowed(p.provider, p.model);
        const extras = useExtras && p.provider !== 'deepl' ? TC.aiParams(p.provider, p.model, p.apiFormat) : { params: {}, keys: [] };
        let options, extraKeys = extras.keys;

        if(p?.custom){options=buildCustomRequest(p,systemContent,userContent);}
        else if (!p) {
            options = googleOptions(t);
        } else if (p.provider === 'deepl') {
            if (!DEEPL_LANG[t.to]) { finish(t, Error('DeepL 不支持' + ((LANGS.find(([c]) => c === t.to) || [])[1] || t.to) + '，请为该语言改用微软、谷歌或 AI 通道')); return; }
            // DeepL 官方参数：context 只用来理解、不翻译不计费；原文明确是中文时告诉它；prefer_quality_optimized 不可用时 DeepL 自己退回
            const d = TC.deeplBody(t.text, t.to, { context: t.contextMessages || [], from: TC.sourceHint(t.text) });
            const body = { ...d.base, target_lang: DEEPL_LANG[t.to] || d.base.target_lang, ...(useExtras ? d.params : {}) };
            extraKeys = useExtras ? d.keys : [];
            options = {
                method: 'POST',
                url: p.url,
                headers: { 'Authorization': 'DeepL-Auth-Key ' + p.key, 'Content-Type': 'application/json' },
                data: JSON.stringify(body)
            };
        } else if (p.provider === 'gemini') {
            options = {
                method: 'POST',
                url: p.url,
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key },
                data: JSON.stringify({
                    systemInstruction: { parts: [{ text: systemContent }] },
                    contents: [{ role: 'user', parts: [{ text: userContent }] }],
                    ...extras.params
                })
            };
        } else if (p.provider === 'anthropic') {
            options = {
                method: 'POST',
                url: p.url,
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': p.key,
                    'anthropic-version': '2023-06-01'
                },
                data: JSON.stringify({
                    model: p.model,
                    max_tokens: 4096,
                    system: systemContent,
                    messages: [{ role: 'user', content: userContent }],
                    ...extras.params
                })
            };
        } else if (p.provider === 'venice') {
            options={method:'POST',url:p.url,headers:{'Content-Type':'application/json',Authorization:'Bearer '+p.key},data:JSON.stringify({...veniceBody(p.model,systemContent,userContent),...extras.params})};
        } else if (p.provider === 'openai' && p.apiFormat === 'responses') {
            options = {method: 'POST', url: p.url, headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key}, data: JSON.stringify({model: p.model, instructions: systemContent, input: userContent, store: false, ...extras.params})};
        } else {
            options = {
                method: 'POST',
                url: p.url,
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.key },
                data: JSON.stringify({
                    model: p.model,
                    messages: [
                        { role: 'system', content: systemContent },
                        { role: 'user', content: userContent }
                    ],
                    ...extras.params
                })
            };
        }

        const timeout = () => { finish(t, Error('请求超时，请重试')); try { t.transport?.abort(); } catch {} };
        t.timer = setTimeout(timeout, 50000);
        try {
            t.transport = GM.xmlHttpRequest({
                ...options, timeout: 45000,
                onload(res) {
                    if (t.done) return;
                    // 新加的生成参数被这个模型拒绝：记住这个模型，不带这些参数重发一次（保证原来能用的通道不会因为参数用不了）
                    const state=checkLimit(route,res,manual);
                    if (res.status===429) {
                        if(t.version!==configRev)return finish(t,Error('已取消'));
                        return finish(t,Error(limitMessage(service,state.kind,(state.until-Date.now())/1000)));
                    }
                    if (retryDeepL(t, res, startRequest)) return;
                    if (extraKeys.length && !t.noExtras && TC.paramRejected(res.status, res.responseText)) {
                        TC.rememberRejected(p.provider, p.model);
                        btLog('翻译参数', '[' + p.provider + ' / ' + p.model + '] 不支持 ' + extraKeys.join('、') + '，已去掉重发');
                        t.noExtras = true; clearTimeout(t.timer); t.transport = null;
                        return startRequest(t);
                    }
                    if (res.status < 200 || res.status >= 300) {
                        const reason = p?.provider==='deepl' && ({401:'请检查 API 密钥',403:'请检查密钥及 Free / Pro 接口',429:'请求过多，请稍后重试',456:'翻译额度已用完'})[res.status];
                        if(reason)return finish(t, Error('DeepL '+res.status+' · '+reason));
                        finish(t, Error(res.status===402&&p?.provider==='venice'?'Venice AI 额度不足，请检查服务商余额':`HTTP ${res.status}${res.status === 429 ? '：请求过多或额度不足' : '：请检查接口、模型和密钥'}`));
                        return;
                    }
                    try {
                        const data = JSON.parse(res.responseText);
                        if (TC.incompleteOutput(data)) throw Error(p?.provider === 'venice'
                            ? 'Venice 模型输出未完成，请重试或更换模型，原文已保留' : '模型输出未完成，请重试或更换模型');
                        let out;
                        if(p?.custom){out=extractCustomText(data,p.apiFormat);}
                        else if (!p) {
                            out = data[0]?.map(row => row?.[0] || '').join('');
                        } else if (p.provider === 'deepl') {
                            out = data.translations?.[0]?.text;
                        } else if (p.provider === 'gemini') {
                            out = data.candidates?.[0]?.content?.parts?.filter(x => !x.thought).map(x => x.text || '').join('');
                        } else if (p.provider === 'anthropic') {
                            out = data.content?.filter(x => x.type === 'text').map(x => x.text || '').join('');
                        } else if (p.provider === 'venice') {
                            out = veniceText(data);
                        } else if (p.provider === 'cohere') {
                            out = data.message?.content?.filter(x => x.type === 'text').map(x => x.text).join('\n');
                        } else if (p.provider === 'openai' && p.apiFormat === 'responses') {
                            out = responseText(data);
                        } else {
                            out = data.choices?.[0]?.message?.content;
                        }
                        if (typeof out !== 'string' || !out.trim()) throw Error('翻译服务没有返回译文');
                        // 只清洗 AI 通道的输出（去掉思考过程、标签、多余的引号；原文本来有的保留）；谷歌 / DeepL 的结果原样使用
                        if (!isReply && p && p.provider !== 'deepl' && TC.dialogueEcho(out,t.text)) {
                            if (!hasContext || t.strict || t.lostContext) throw Error('译文混入其他对话，请刷新重试');
                            t.contextMessages=[];t.lostContext=true;
                            clearTimeout(t.timer);t.transport=null;
                            return startRequest(t);
                        }
                        out = (!isReply && p && p.provider !== 'deepl') ? TC.cleanOutput(out, t.text) : out.trim();
                        if (!out) throw Error('翻译服务没有返回译文');
                        noteChannel(t, p?.provider || 'google');
                        finish(t, null, out);
                    } catch (e) { finish(t, e); }
                },
                onerror: failure => finish(t, Error((["网络连接中断，请稍后重试。","代理连接失败，请检查该通道的代理设置。","翻译请求超时，请稍后重试。","翻译服务地址解析失败，请检查网络。","安全连接失败，请检查网络和系统时间。"].includes(failure?.error)?failure.error:null) || (p?.provider==='deepl'?'DeepL 连接失败，请检查网络和这条密钥的代理设置，再点 ↻ 重试':'连不上翻译服务（请检查网络或代理）'))),
                ontimeout: timeout,
                onabort: () => finish(t, Error('已取消'))
            });
        } catch (e) { finish(t, e); }
    }
