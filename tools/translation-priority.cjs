'use strict';
// Priority is independent of the explicit retry flag used for 429 handling.
function waitingTranslations(){
    const foreground=[],history=[];
    function add(task){ (task.priority<2?foreground:history).push(task); }
    function remove(task){
        const list=task.priority<2?foreground:history;
        const i=list.indexOf(task);
        if(i<0)return false;
        list.splice(i,1);
        return true;
    }
    function promote(task){
        if(task.priority<2||!remove(task))return false;
        task.priority=1;
        add(task);
        return true;
    }
    function next(backgroundAllowed){
        return foreground.shift() || (backgroundAllowed ? history.shift() : undefined);
    }
    return {add,remove,promote,next};
}
function replace(s,from,to){
    if(s.split(from).length!==2)throw Error('Scheduler anchor changed: '+from);
    return s.replace(from,()=>to);
}
exports.waitingTranslations=waitingTranslations;
exports.web=s=>{
    const swap=(a,b)=>{s=replace(s,a,b);};
    swap('const sched = { limit: 2, backgroundLimit: 1, active: 0, background: 0, queue: [] };',waitingTranslations+'\nconst sched = { limit: 2, backgroundLimit: 1, active: 0, background: 0, queue: waitingTranslations() };');
    swap("priority: laneName === 'draft' ? 0 : customPrompt === 'reply' ? 1 : 2,","priority: laneName==='bubble' && !force && !opts.interactive ? 2 : 1,");
    swap('sched.queue.push(task);\n            sched.queue.sort((a, b) => a.priority - b.priority);','sched.queue.add(task);');
    swap('get started() { return task.started; },',`get started() { return task.started; },
            promote() { if(sched.queue.promote(task)) drain(); },`);
    swap('else { const i = sched.queue.indexOf(task); if (i >= 0) sched.queue.splice(i, 1); }','else sched.queue.remove(task);');
    const a=s.indexOf('for (let i = 0; i < sched.queue.length;)'),b=s.indexOf('task.started = true;',a);
    if(a<0||b<a)throw Error('Missing translation drain');
    s=s.slice(0,a)+`while(sched.active<sched.limit){
            const task=sched.queue.next(sched.background<sched.backgroundLimit);
            if(!task)return;
            if(task.done)continue;
            const bg=task.priority>=2;
            `+s.slice(b);
    swap("if (t.laneName === 'draft') hyQ.wait.unshift(item); else hyQ.wait.push(item);","hyQ.wait.push(item); hyQ.wait.sort((a,b)=>a.t.priority-b.t.priority);");
    swap('get started(){return activeJob?.started;}', 'promote(){activeJob?.promote?.();},get started(){return activeJob?.started;}');
    swap('record.job = { cancel()',`row.addEventListener('pointerenter',()=>mine.job.promote(),{once:true});
        record.job = { cancel()`);
    swap("force,contextMessages,null,{author:incoming?", "force,contextMessages,null,{interactive:row.matches(':hover'),author:incoming?");
    return s;
};
exports.signal=s=>{
    s=replace(s,'export class TranslationScheduler',waitingTranslations+'\nexport class TranslationScheduler');
    const start=s.indexOf('this.queue=[];'),end=s.indexOf('export function validateCacheBackup');
    if(start<0||end<start)throw Error('Signal scheduler changed');
    return s.slice(0,start)+`this.queue=waitingTranslations();}
 enqueue({priority=2,valid=()=>true,run,onStart=()=>{},row}){
   return new Promise((resolve,reject)=>{
     const task={priority,valid,run,onStart,resolve,reject,row};
     task.promote=()=>{if(this.queue.promote(task))this.drain();};
     if(priority>=2)row?.addEventListener('pointerenter',task.promote,{once:true});
     this.queue.add(task);
     this.drain();
   });
 }
 drain(){
   while(this.active<this.limit){
     const t=this.queue.next(this.background<this.backgroundLimit);
     if(!t)return;
     t.row?.removeEventListener('pointerenter',t.promote);
     if(!t.valid()){t.reject(Error('聊天或草稿已变化，已取消排队请求'));continue;}
     const bg=t.priority>=2;
     this.active++;if(bg)this.background++;
     Promise.resolve().then(()=>{
       if(!t.valid())throw Error('聊天或草稿已变化，未发送请求');
       t.onStart();return t.run(!bg);
     }).then(t.resolve,t.reject).finally(()=>{this.active--;if(bg)this.background--;this.drain();});
   }
 }
}
`+s.slice(end);
};
exports.workspace=s=>{
    s=replace(s,"mode='translate',context=[],onFallback","mode='translate',context=[],onFallback,row");
    s=replace(s,"lane:'bubble',force,context:bubbleContext","lane:'bubble',force,row,context:bubbleContext");
    s=replace(s,"priority:lane==='draft'?0:mode==='reply'?1:2","row,priority:lane==='bubble'&&!force&&mode!=='reply'&&!row?.matches(':hover')?2:1");
    s=replace(s,"run:async()=>{const started=performance.now();try{const res=await api('/api/translate'","run:async interactive=>{const started=performance.now();try{const res=await api('/api/translate'");
    return replace(s,'text,to,mode,context,prompt,manual:', 'text,to,mode,context,prompt,interactive,manual:');
};
