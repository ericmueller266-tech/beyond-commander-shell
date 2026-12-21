(()=>{if(window!==top||location.protocol!=='file:'||!location.pathname.endsWith('/background.html'))return;
if(globalThis.__sdGate)return;
let closed=false,wake=null;const queue=[{op:'hello',data:{url:location.href,green:true}}];
globalThis.__sdGate={green:true,field:":is(.CompositionArea,[data-testid=\"CompositionInput\"]) .ql-editor",
 ready:()=>!closed,approved:()=>false,
 thread(){const a=document.querySelectorAll('.module-conversation-list__item--contact-or-conversation--is-selected[data-id]');const id=a.length===1&&a[0].dataset.id;return id?'signal:'+id:'';},
 label(){return document.querySelector('.module-ConversationHeader__header__info__title')?.textContent?.trim()||'';},
 beat(){return !closed;},
 stop(){closed=true;wake?.();}};
globalThis.__btPump=()=>closed?Promise.resolve([]):queue.length?Promise.resolve(queue.splice(0)):new Promise(ok=>{const t=setTimeout(()=>{wake=null;ok([]);},25000);wake=()=>{clearTimeout(t);wake=null;ok(queue.splice(0));};});
globalThis.__btReply=()=>{};globalThis.__btEvent=()=>{};
})();