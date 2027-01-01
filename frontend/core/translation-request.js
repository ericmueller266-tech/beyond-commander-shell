    function request(text, to, laneName = 'bubble', force = false, contextMessages = [], customPrompt = null, opts = {}) {
        const which = laneName === 'draft' ? 'draft' : laneName === 'reverse' ? 'reverse' : 'bubble';
        const provider = opts.provider || cfg[which];
        if(!force&&customPrompt!=='reply'){const manual=correctionFor(cfg.workbench,{scope:webChatKey(),lane:which,to,source:text,variant:webVariant(which,text,to,contextMessages)});if(manual){metric(which,provider,'memory');return{promise:Promise.resolve(manual.text),cancel(){}};}}
        function instructionHash(text){
 let a=2166136261,b=0x9e3779b9;
 for(let i=0;i<text.length;i++){
  const c=text.charCodeAt(i);
  a=Math.imul(a^c,16777619);
  b=Math.imul(b^c,0x85ebca6b);
 }
 return (a>>>0).toString(36)+'-'+(b>>>0).toString(36);
}
        const instruction=webInstruction(which,text,to,customPrompt==='reply'?'reply':'translate');
        const safe=isolate(text,contextMessages,instruction);
        if(customPrompt!=='reply' && safe.skip)return {promise:Promise.resolve(text),cancel(){}};
        const cacheKey = JSON.stringify([configRev,cacheEpoch,provider,isAIProvider(provider)?[webChatKey(),instructionHash(instruction),opts.author||'']:null, which, to, text, contextMessages, customPrompt ? 'reply' : '', opts.provider || '', opts.strict ? 'strict' : '', opts.lastFromMe ? 'me' : '']);
        if (force) cache.delete(cacheKey);
        if (!force && cache.has(cacheKey)) {
            metric(which, provider, 'cache');
            return { promise: Promise.resolve(cache.get(cacheKey)), cancel() {} };
        }
        const taskKey = (opts.manual?'manual:':force?'refresh:':'normal:') + laneName + ':' + cacheGeneration + ':' + cacheKey;
        let task = tasks.get(taskKey);
        if (!task) {
            task = {
                key: taskKey, cacheKey, generation:cacheGeneration, version: configRev, manual: opts.manual===true || (force && laneName==='bubble'), text, to, laneName, which, provider,
                priority: translationPriority(laneName, force, opts.interactive),
                clients: new Set(), started: false, done: false, transport: null, timer: null, options: null, t0: 0,
                contextMessages, customPrompt, lastFromMe: !!opts.lastFromMe, instruction, strict: !!opts.strict,
                author: opts.author || (which === 'bubble' ? '' : 'me')
            };
            try { task.options = opts.provider ? null : getProfile(which); } catch (e) { return { promise: Promise.reject(e), cancel() {} }; }
            Object.assign(task,{text:safe.text,contextMessages:safe.context,instruction:safe.instruction,restore:safe.restore,original:text});
            tasks.set(taskKey, task);
            sched.queue.add(task);
            metric(which, provider, 'queued');
        }
        let client;
        const promise = new Promise((resolve, reject) => { client = { resolve, reject }; task.clients.add(client); });
        drain();
        return {
            promise,
            get started() { return task.started; },
            promote() {
                if (sched.queue.promote(task)) drain();
                else if (task.started && !task.done && task.priority >= 2) {
                    task.priority = 1;
                    sortHyQueue();
                }
            },
            get usedFallback(){return !!task.trail?.length;},
            get lostContext() { return task.lostContext === true; },
            cancel() {
                if (!task.clients.delete(client)) return;
                client.reject(Error('已取消'));
                if (!task.clients.size && !task.done) {
                    const transport = task.transport;
                    finish(task, Error('已取消'));
                    try { transport?.abort(); } catch {}
                }
            }
        };
    }
