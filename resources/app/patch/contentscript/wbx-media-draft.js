(() => {
    'use strict';
    let dialog, sequence=0;
    const request = async (action, values={}) => {
        const result = await chrome.runtime.sendMessage({channel:'bt-media-draft-v1',action,...values});
        if (!result?.ok) throw Error(result?.error || '媒体服务未连接');
        return result.value;
    };
    function button(text,fn,parent) {
        const item=document.createElement('button'); item.type='button'; item.textContent=text;
        item.addEventListener('click',fn); parent.append(item); return item;
    }
    globalThis.openBeyondMediaDraft = function({current,editor}) {
        if (!editor || !current()) return;
        if (dialog?.isConnected) { dialog.close(); dialog.remove(); }
        const modal=document.createElement('dialog'); dialog=modal; modal.dataset.trOwned='1';
        const root=document.createElement('div');modal.append(root);
        const body=root.attachShadow({mode:'closed'}), style=document.createElement('style');
        style.textContent=':host{font:14px system-ui;color:#20252d}button,input{font:inherit;padding:7px 10px;margin:3px}section{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;max-height:45vh;overflow:auto}section button{overflow:hidden}img{width:100%;height:65px;object-fit:cover}video{display:block;max-width:100%;max-height:38vh}p{margin:.5em}';
        body.append(style);modal.style.cssText='width:min(540px,90vw);max-height:80vh;border:1px solid #ccc;border-radius:12px;padding:15px';
        const title=document.createElement('strong');title.textContent='18禁媒体'; body.append(title);
        button('关闭',()=>modal.close(),body);
        const search=document.createElement('input');search.placeholder='搜索关键词';body.append(search);
        const status=document.createElement('p'),grid=document.createElement('section'),preview=document.createElement('div');
        const urls=[];
        function asFile(x) {
            const data=Uint8Array.from(atob(x.base64),c=>c.charCodeAt(0));
            return new File([data],x.fileName,{type:x.contentType});
        }
        const urlOf=file=>{const u=URL.createObjectURL(file);urls.push(u);return u;};
        async function prepare(item,format,ticket,cached) {
            if (!current()||ticket!==sequence) return;
            const file=cached || asFile(await request('file',{id:item.id,format}));
            if (!current()||ticket!==sequence||!modal.open) return;
            // These chat composers expose a file picker that stages attachments for review.
            // Restrict it to the current compose area and reject ambiguous/profile inputs.
            const compose=editor.closest('form,footer,[data-testid*="composer"]');
            const nativeDraftHosts=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com'];
            const inputs=compose&&nativeDraftHosts.includes(location.hostname) ?
                [...compose.querySelectorAll('input[type="file"]:not([disabled])')].filter(input=>{
                    const accept=input.accept.toLowerCase().split(',').map(s=>s.trim());
                    return !input.hasAttribute('capture') && (accept.includes(file.type)||accept.includes(file.type.split('/')[0]+'/*'));
                }) : [];
            if(inputs.length===1 && current()){
                const transfer=new DataTransfer();transfer.items.add(file);
                inputs[0].files=transfer.files;
                inputs[0].dispatchEvent(new Event('change',{bubbles:true}));
                modal.close();return;
            }
            // Keep an actual File in a user-controlled attachment draft. A site may send
            // immediately on synthetic paste/drop/change. Only the user hands it to the site.
            preview.replaceChildren();grid.replaceChildren();search.disabled=true;
            status.textContent='附件草稿已就绪。拖到当前聊天的附件区，或保存后用网页的附件按钮添加。';
            const draft=document.createElement('a');draft.href=urlOf(file);draft.download=file.name;
            draft.textContent=file.name; draft.draggable=true;
            draft.addEventListener('dragstart',e=>{if(!current()){e.preventDefault();return;}e.dataTransfer.items.add(file);});
            preview.append(draft);
            // Non-modal draft allows dropping into the native composer without dispatching a send event.
            modal.close();modal.dataset.draft='1';modal.show();
            modal.style.cssText+=';position:fixed;inset:auto 18px 70px auto;max-width:310px;z-index:2147483647';
        }
        async function select(item) {
            const ticket=++sequence;preview.replaceChildren();status.textContent='正在加载预览…';
            const file=asFile(await request('file',{id:item.id,format:'video'}));
            if (!current()||ticket!==sequence||!modal.open) return;
            const player=document.createElement('video');player.controls=true;player.src=urlOf(file);preview.append(player);
            status.textContent='预览后选择要加入草稿的格式';
            for(const [format,label] of [['gif','作为 GIF 加入草稿'],['video','作为视频加入草稿']]){
                button(label,()=>prepare(item,format,ticket,format==='video'?file:null).catch(showError),preview);
            }
        }
        function showError(err){if(modal.open)status.textContent=err.message;}
        async function list() {
            const ticket=++sequence;grid.replaceChildren();preview.replaceChildren();status.textContent='正在搜索…';
            const result=await request('search',{query:search.value.trim()});
            if(ticket!==sequence||!current()||!modal.open)return;
            const items=result.results||[];status.textContent=items.length?'选择一条预览':'没有匹配结果';
            for(const item of items) {
                const pick=button(item.title||item.id,()=>select(item).catch(showError),grid);
                if(item.previewKind==='image' && /^https:\/\//.test(item.preview?.url||'')){
                    const img=document.createElement('img'); img.referrerPolicy='no-referrer';img.alt='';img.loading='lazy';img.src=item.preview.url;pick.prepend(img);
                }
            }
        }
        button('搜索',()=>list().catch(showError),body);body.append(status,grid,preview);
        search.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();list().catch(showError);}});
        modal.addEventListener('close',()=>{if(modal.open)return;++sequence;urls.forEach(URL.revokeObjectURL);modal.remove();});
        document.body.append(modal);modal.showModal();list().catch(showError);
    };
})();
