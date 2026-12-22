'use strict';
// Priority is independent of the explicit retry flag used for 429 handling.
function waitingTranslations(){
    const drafts=[],foreground=[],history=[];
    const queue=task=>task.priority===0?drafts:task.priority<2?foreground:history;
    function add(task){ queue(task).push(task); }
    function remove(task){
        const list=queue(task);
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
        return drafts.shift() || foreground.shift() || (backgroundAllowed ? history.shift() : undefined);
    }
    return {add,remove,promote,next};
}
function replace(s,from,to){
    if(s.split(from).length!==2)throw Error('Scheduler anchor changed: '+from);
    return s.replace(from,()=>to);
}
exports.waitingTranslations=waitingTranslations;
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
    s=replace(s,"mode='translate',context=[],onFallback","mode='translate',context=[],onFallback,row,captionValid");
    // Captions are neither the main input nor a message in the timeline.
    s=replace(s,"(lane!=='draft'||input.value===text)","(lane!=='draft'||(message==='caption'?captionValid?.():input.value===text))");
    s=replace(s,"(message==='draft'||message==='reverse'||state.messages.some", "((lane==='draft'&&message==='caption')||message==='draft'||message==='reverse'||state.messages.some");
    s=replace(s,"lane:'bubble',force,context:bubbleContext","lane:'bubble',force,row,context:bubbleContext");
    s=replace(s,"priority:lane==='draft'?0:mode==='reply'?1:2","row,priority:lane==='draft'?0:lane==='bubble'&&!force&&mode!=='reply'&&!row?.matches(':hover')?2:1");
    s=replace(s,"run:async()=>{const started=performance.now();try{const res=await api('/api/translate'","run:async interactive=>{const started=performance.now();try{const res=await api('/api/translate'");
    return replace(s,'text,to,mode,context,prompt,manual:', 'text,to,mode,context,prompt,interactive,manual:');
};
