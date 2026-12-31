// Only requests sharing this local engine compete for its slot. A later
// completion of a cancelled request cannot release the next request's slot.
function createHymtQueue(){
    const hyQ = { busy: false, wait: [] };
    function sortHyQueue() { hyQ.wait.sort((a,b)=>a.t.priority-b.t.priority); }
    function hyRun(t, fn) {
        let released = false;
        const release = () => { if (released) return; released = true; hyQ.busy = false; while (hyQ.wait.length) { const next = hyQ.wait.shift(); if (!next.t.done) { next.go(); return; } } };
        const go = () => { hyQ.busy = true; if (t.done) return release(); fn(release); };
        if (!hyQ.busy) return go();
        const item = { t, go, at: Date.now() };
        hyQ.wait.push(item); sortHyQueue();
    }
    return {hyRun,sortHyQueue};
}
