// A parked caption can carry a DOM reference. Retain only editable drafts
// under the old key, never the old editor or a pending send permission.
function createComposerDrafts(){
    const drafts=new Map();
    function rememberChat(saved){
        if(!saved?.key)return;
        drafts.delete(saved.key);
        if(!saved.draft.value && !saved.held?.value)return;
        drafts.set(saved.key,{draft:saved.draft,held:saved.held});
        if(drafts.size>100)drafts.delete(drafts.keys().next().value);
    }
    return {
        rememberChat,
        get:key=>drafts.get(key),
        delete:key=>drafts.delete(key),
        clear:()=>drafts.clear(),
        get size(){return drafts.size;}
    };
}
