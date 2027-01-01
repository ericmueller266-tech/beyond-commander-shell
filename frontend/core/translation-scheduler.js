    function finish(task, error, out) {
        if(task.version!==configRev)error=Error("已取消");
        if (task.done) return;
        task.done = true;
        if (!error && task.restore) {
            try { out=task.restore(out, task.customPrompt !== 'reply'); } catch(e) { error=e; }
            task.text=task.original;
        }
        recordDelivery(task,error);
        clearTimeout(task.timer);
        if (task.started) { sched.active--; if (task.background) sched.background--; }
        else sched.queue.remove(task);
        if (tasks.get(task.key) === task) tasks.delete(task.key);
        if (error) {
            if (error.message !== '已取消') btLog('翻译失败', '[' + task.which + ' / ' + task.provider + '] ' + error.message);
            if (error.message === '已取消') { if(task.version===configRev)metrics.delete(task.which + ':' + task.provider); }
            else {
                failStep(task, '最后一步', error.message);
                failRecord(task, '失败');
                metric(task.which, task.provider, /超时|timeout/i.test(error.message) ? 'timeout' : 'failed', { why: (task.trail || []).join('\n') });
            }
        } else {
            // 选的通道没成、靠后备通道翻出来的：也记一条（不然你以为“腾讯混元”在工作，其实每次都绕了一圈）
            if (task.trail?.length) failRecord(task, '所选通道没成，用户同意后改用后备通道成功');
            metric(task.which, task.provider, 'done', { ms: performance.now() - (task.t0 || performance.now()), why: task.trail?.length ? '所选通道没成，这次是后备通道翻的：\n' + task.trail.join('\n') : '' });
            if (task.generation===cacheGeneration&&task.version===configRev&&!task.lostContext&&!task.trail?.length&&!(task.which==='bubble'&&task.to==='zh-CN'&&out===task.text)&&typeof out==='string'&&out.trim()) cache.set(task.cacheKey, out);

        }
        for (const c of task.clients) error ? c.reject(error) : c.resolve(out);
        task.clients.clear();
        drain();
    }
    // 预留一个前台名额，混元的本地推理队列仍然串行。
    function drain() {
        while(sched.active<sched.limit){
            const task=sched.queue.next(sched.background<sched.backgroundLimit);
            if(!task)return;
            if(task.done)continue;
            const bg=task.priority>=2;
            task.background = bg; task.started = true; sched.active++; if (bg) sched.background++;
            task.t0 = performance.now();
            metric(task.which, task.provider, 'running', { start: task.t0 });
            // 提示词等准备步骤可能在发起请求前同步失败。让 finish 统一释放名额，
            // 避免连续失败时从 drain 递归进入下一轮调度。
            try { startRequest(task); }
            catch (error) { queueMicrotask(() => finish(task, error instanceof Error ? error : Error('翻译请求准备失败'))); }
        }
    }
