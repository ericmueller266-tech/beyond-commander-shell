// Transferring ownership to a manual edit detaches the job before promotion.
// A late settlement or cancellation must never affect a subsequent preview.
function createPreviewJob(){
    let timer=null,job=null;
    function clear(){
        clearTimeout(timer);
        timer=null;
        if(job){const current=job;job=null;current.cancel();}
    }
    function schedule(run){
        timer=setTimeout(()=>{timer=null;run();},450);
    }
    function take(variant){
        if(!job?.matchesEdit?.(variant))return null;
        const selected=job;
        job=null;
        selected.promote?.();
        return selected;
    }
    return {
        clear,schedule,take,
        attach(next){job=next;},
        owns(candidate){return job===candidate;},
        release(candidate){if(job===candidate)job=null;}
    };
}
