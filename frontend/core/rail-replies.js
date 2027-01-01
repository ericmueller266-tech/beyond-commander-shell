function drawReplyList({pane,focus,make,button,btIcon,replyRows,insertReply,manage,allowSend,replyTarget,state}) {
    if (!pane) return;
    pane.replaceChildren();
    const top = make('div', null, pane); top.className = 'bt-reply-top';
    const search = make('input', null, top);
    search.type = 'search'; search.placeholder = '搜索回复：标题、内容或分组'; search.value = state.replyQuery; search.setAttribute('aria-label', '搜索快捷回复');
    const add = button('', top, manage);
    add.className = 'bt-icon-btn'; add.title = '新建、编辑、置顶、导入导出回复'; add.setAttribute('aria-label', '管理快捷回复'); btIcon('plus', add);
    const list = make('div', null, pane); list.className = 'bt-reply-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', '快捷回复');
    const tip = make('p', null, pane); tip.className = 'bt-pane-tip'; tip.style.marginTop = '12px';
    let all = replyRows();pane.refreshSharedList=()=>{all=replyRows();paint();};
    let rows = [];
    const paint = () => {
        const q = state.replyQuery.trim().toLowerCase();
        rows = all.map((r, i) => ({ r, i })).filter(({ r }) => !q || (r.title + '\n' + r.body + '\n' + r.group).toLowerCase().includes(q));
        state.replySel = Math.max(0, Math.min(state.replySel, rows.length - 1));
        list.replaceChildren();
        if (!all.length) {
            const em = make('div', null, list); em.className = 'bt-empty';
            make('b', '还没有快捷回复', em);
            make('span', '点右上角“＋”新建；也可以先在输入框写好，再用“用当前草稿新建”。', em);
        } else if (!rows.length) make('div', '没有匹配的回复', list).className = 'bt-empty';
        rows.forEach(({ r, i }, k) => {
            const item = make('div', null, list);
            item.className = 'bt-reply'; item.setAttribute('role', 'option'); item.setAttribute('aria-selected', String(k === state.replySel));
            item.title = '点击填入输入框';
            const h = make('div', null, item); h.className = 'bt-reply-head';
            make('b', (r.pinned ? '★ ' : '') + r.title, h);
            if (r.group) make('small', r.group, h);
            make('p', r.body, item);
            const acts = make('div', null, item); acts.className = 'bt-reply-acts';
            button('填入', acts, ev => { ev.stopPropagation(); insertReply(r.body, false); });
            if (allowSend) {
                // The dock and its buttons survive a chat switch. Consume only
                // the pointer or keyboard gesture that began on this button.
                let pressed;
                const send=button('填入并发送',acts,ev=>{
                    ev.stopPropagation();
                    const start=pressed;
                    pressed=null;
                    if(!ev.isTrusted || !start || (ev.detail ? start.pointer!==ev.pointerId : start.pointer!=null))return;
                    insertReply(r.body,true,start.target);
                });
                send.className='bt-primary';
                send.addEventListener('pointerdown',ev=>{
                    pressed=ev.isTrusted && ev.button===0 ? {pointer:ev.pointerId,target:replyTarget()} : null;
                });
                send.addEventListener('pointercancel',()=>{pressed=null;});
                send.addEventListener('keydown',ev=>{
                    if(!ev.isTrusted || (ev.key!==' ' && ev.key!=='Enter'))return;
                    if(ev.repeat || ev.isComposing || ev.keyCode===229){ev.preventDefault();return;}
                    pressed={target:replyTarget()};
                });
            }
            item.addEventListener('click', () => insertReply(r.body, false));
            item.addEventListener('mouseenter', () => { if (state.replySel !== k) { state.replySel = k; for (const [j, n] of [...list.children].entries()) n.setAttribute('aria-selected', String(j === k)); } });
        });
        tip.textContent = all.length ? '点一下填入输入框；搜索框里可用 ↑↓ 选择、Enter 填入' : '';
    };
    paint();
    search.addEventListener('input', () => { state.replyQuery = search.value; state.replySel = 0; paint(); });
    search.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault(); state.replySel += e.key === 'ArrowDown' ? 1 : -1; paint();
            list.children[state.replySel]?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && !e.isComposing && rows[state.replySel]) {
            e.preventDefault(); insertReply(rows[state.replySel].r.body, false);
        }
    });
    // Finish focusing while opening the pane. A later task can steal input from the composer.
    if (focus) { search.focus(); search.select(); }
}
