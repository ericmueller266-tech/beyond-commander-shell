function installRailMenu({rail,ui,make,button,railButton,storage,notify,syncAll}){
    const sources=Object.fromEntries(Array.from(rail.querySelectorAll('[data-bt-action]'),b=>[b.dataset.btAction,b]));
    const primary=['translate','googleTranslate','replies','crm','listen','replyClock','phoneShot'];
    // 宿主小窗跨面板共享。独立浏览器里没有宿主，只打开官网，不读取当前会话。
    let popup;
    function toggleGoogle(event){
        if(!event.isTrusted||event.defaultPrevented)return;
        const runtime=globalThis.__btRuntime;
        if(runtime?.host){
            runtime.host('googleTranslate',{},4000).catch(()=>notify('谷歌翻译小窗暂时不可用，请重试。'));
            return;
        }
        if(popup&&!popup.closed){popup.close();return;}
        popup=window.open('https://translate.google.com/?hl=zh-CN&sl=auto&tl=en&op=translate','_blank','popup,width=412,height=480');
        if(!popup){notify('请允许浏览器弹出谷歌翻译小窗。');return;}
        popup.opener=null;
        sources.googleTranslate.setAttribute('aria-pressed','true');
        const opened=popup;
        const timer=setInterval(()=>{
            if(opened===popup&&!opened.closed&&rail.isConnected)return;
            clearInterval(timer);
            if(opened===popup)sources.googleTranslate.setAttribute('aria-pressed','false');
        },500);
    }
    sources.googleTranslate?.addEventListener('click',toggleGoogle);
    sources.googleTranslate?.setAttribute('aria-pressed',String(document.documentElement.hasAttribute('data-bt-google-open')));
    const ids=[...primary,'history','media','tools','settings','appearance','adblock','collapse'].filter(id=>sources[id]);
    const storeKey='bt:rail:pins:v1';
    let pins=new Set(),changed=false;
    const panel=make('div',null,ui);
    panel.id='bt-more-tools';panel.hidden=true;panel.dataset.trOwned='1';
    panel.setAttribute('role','group');panel.setAttribute('aria-label','更多工具');
    panel.style.cssText='position:fixed;z-index:2147483020;right:calc(var(--bt-rail-w,60px) + 10px);top:86px;max-height:calc(100vh - 110px);overflow:auto;width:min(230px,calc(100vw - 85px));padding:10px;box-sizing:border-box;border-radius:16px;border:1px solid var(--b-line);background:var(--b-surface);box-shadow:0 8px 36px #13244030;pointer-events:auto';
    const more=railButton('more','更多','toolbox',()=>show(panel.hidden),'更多工具与固定入口');

    sources.listen?.after(more);
    if(sources.phoneShot)more.before(sources.phoneShot);
    more.querySelector('svg')?.remove();
    const dots=make('strong','•••',more);more.prepend(dots);dots.style.cssText='letter-spacing:2px;font-size:15px;line-height:20px';
    function show(open){panel.hidden=!open;panel.style.setProperty('display',open?'block':'none','important');more.setAttribute('aria-expanded',String(open));}
    const flyout=panel.cloneNode(false);
    flyout.id='bt-rail-menu';ui.append(flyout);
    function closeMenu(){flyout.hidden=true;flyout.style.setProperty('display','none','important');}
    function menu(title,source){
        show(false);flyout.replaceChildren();flyout.setAttribute('aria-label',title);
        flyout.hidden=false;flyout.style.setProperty('display','block','important');
        const top=source.getBoundingClientRect().top;
        flyout.style.top=Math.max(8,Math.min(innerHeight-170,top||86))+'px';
    }
    closeMenu();
    const toggles=new Map();
    const pinned=id=>primary.includes(id)?!pins.has('!'+id):pins.has(id);
    let saving=Promise.resolve();
    function setPin(id,on){
        changed=true;
        const key=primary.includes(id)?'!'+id:id;
        if(on!==primary.includes(id))pins.add(key);else pins.delete(key);
        closeMenu();paint();
        const value=[...pins];
        saving=saving.then(()=>storage.local.set({[storeKey]:value})).catch(()=>notify('本次固定生效，未能保存到本机'));
    }
    function paint(){
        for(const id of ids){
            if(pinned(id))sources[id].style.removeProperty('display');else sources[id].style.setProperty('display','none','important');
            const pin=toggles.get(id);
            pin.parentElement.style.setProperty('display',pinned(id)?'none':'flex','important');
        }
        if(ids.every(pinned)){show(false);more.style.setProperty('display','none','important');}
        else more.style.removeProperty('display');
    }
    for(const id of ids){
        const source=sources[id],label=source.querySelector('.bt-rail-label')?.textContent||source.getAttribute('aria-label')||source.title;
        const row=make('div',null,panel);row.style.cssText='display:flex;align-items:center;gap:6px;padding:3px 0';
        const action=button(label,row,event=>{
            show(false);
            if(id==='googleTranslate')toggleGoogle(event);
            else (source.querySelector(':scope > summary')||source).click();
        });
        if(id==='googleTranslate')action.dataset.btGoogleShortcut='1';
        action.title=source.title;action.style.cssText='flex:1;text-align:left;padding-inline:10px;min-height:32px';
        const pin=button('固定',row,()=>setPin(id,true));
        source.addEventListener('contextmenu',event=>{
            if(!pinned(id))return;
            event.preventDefault();event.stopImmediatePropagation();
            menu(label,source);
            const unpin=button('取消固定',flyout,()=>setPin(id,false));
            unpin.style.cssText='width:100%;text-align:left;min-height:32px;padding-inline:10px';
        },true);
        pin.setAttribute('aria-label','固定'+label);pin.style.cssText='font-size:12px;min-width:68px;color:var(--b-accent-text)';
        toggles.set(id,pin);
        if(id==='adblock'){
            const syncState=()=>{
                const state=source.querySelector('.bt-rail-label')?.textContent||label;
                action.textContent=state;action.title=source.title;pin.setAttribute('aria-label','固定'+state);
            };
            new MutationObserver(syncState).observe(source,{subtree:true,childList:true,characterData:true});
            syncState();
        }
    }
    paint();show(false);
    storage.local.get([storeKey]).then(data=>{
        if(!changed&&Array.isArray(data?.[storeKey])){pins=new Set(data[storeKey]);paint();}
    }).catch(()=>{});
    document.addEventListener('pointerdown',ev=>{
        if(!flyout.hidden&&!ev.composedPath().includes(flyout))closeMenu();
        if(!panel.hidden&&!ev.composedPath().includes(panel)&&!ev.composedPath().includes(more))show(false);
    },true);
    window.addEventListener('blur',()=>{
        if(!panel.hidden)show(false);
        if(!flyout.hidden)closeMenu();
    });

    // BT_RAIL_LAYOUT_V1
    (()=>{
        const layoutKey='bt:rail:layout:v1';
        let layout={order:[],size:'normal'};
        const spacer=rail.querySelector('.bt-rail-spacer');
        const top=()=>[...rail.children].filter(n=>n.dataset?.btAction&&spacer&&(n.compareDocumentPosition(spacer)&Node.DOCUMENT_POSITION_FOLLOWING));
        const defaults=top().map(n=>n.dataset.btAction).filter(id=>id!=='more');
        function apply(){
            const want=[...layout.order.filter(id=>defaults.includes(id)),...defaults.filter(id=>!layout.order.includes(id))];
            for(const id of want){const n=rail.querySelector(':scope > [data-bt-action="'+id+'"]');if(n&&spacer)rail.insertBefore(n,spacer);}
            if(spacer)rail.insertBefore(more,spacer);
            rail.dataset.btSize=['compact','normal','roomy'].includes(layout.size)?layout.size:'normal';
        }
        const style=make('style',null,ui);style.textContent='#bt-rail[data-bt-size=compact] .bt-rail-btn{height:32px!important;font-size:10px!important}#bt-rail[data-bt-size=compact] .bt-rail-btn svg{width:16px;height:16px}#bt-rail[data-bt-size=roomy] .bt-rail-btn{height:50px!important;font-size:12px!important}#bt-rail[data-bt-size=roomy] .bt-rail-btn svg{width:22px;height:22px}';
        function store(value,all){
            layout=value;apply();
            const save=storage.local.set({[layoutKey]:value}).catch(()=>notify('本次布局生效，未能保存到本机'));
            if(all)save.then(()=>syncAll({layout:value,pins:[...pins]})).then(r=>notify(r?.envs?'已用到 '+r.envs+' 个浏览器。':'已保存。')).catch(()=>notify('没能同步到其他浏览器，请稍后再试'));
        }
        function editor(){
            menu('编辑侧栏布局',more);
            const list=make('div',null,flyout);
            const order=()=>{const cur=top().map(n=>n.dataset.btAction).filter(id=>id!=='more'&&defaults.includes(id));return cur;};
            function paintList(){
                list.replaceChildren();
                const cur=order();
                cur.forEach((id,i)=>{
                    const src=sources[id]||rail.querySelector(':scope > [data-bt-action="'+id+'"]');
                    const label=src?.querySelector('.bt-rail-label')?.textContent||src?.getAttribute('aria-label')||id;
                    const row=make('div',null,list);row.style.cssText='display:flex;align-items:center;gap:4px;padding:2px 0';
                    const name=make('span',label,row);name.style.cssText='flex:1;font-size:13px';
                    const up=button('↑',row,()=>{const o=order();[o[i-1],o[i]]=[o[i],o[i-1]];store({...layout,order:o});paintList();});up.disabled=i===0;up.setAttribute('aria-label','上移'+label);
                    const down=button('↓',row,()=>{const o=order();[o[i+1],o[i]]=[o[i],o[i+1]];store({...layout,order:o});paintList();});down.disabled=i===cur.length-1;down.setAttribute('aria-label','下移'+label);
                    if(toggles.has(id)){const box=make('input',null,row);box.type='checkbox';box.checked=pinned(id);box.title='显示在侧栏（不勾就收进「更多」）';box.setAttribute('aria-label','显示'+label);box.addEventListener('change',()=>{setPin(id,box.checked);editor();});}
                });
            }
            paintList();
            const sizeRow=make('label',null,flyout);sizeRow.style.cssText='display:flex;align-items:center;gap:6px;margin-top:8px;font-size:13px';
            make('span','按钮大小',sizeRow);
            const size=make('select',null,sizeRow);for(const [v,t] of [['compact','紧凑'],['normal','标准'],['roomy','宽松']]){const o=make('option',t,size);o.value=v;}
            size.value=layout.size||'normal';size.addEventListener('change',()=>store({...layout,size:size.value}));
            const actions=make('div',null,flyout);actions.style.cssText='display:flex;gap:6px;margin-top:10px;flex-wrap:wrap';
            button('恢复默认',actions,()=>{for(const id of ids)if(toggles.has(id))setPin(id,primary.includes(id));store({order:[],size:'normal'});editor();});
            if(syncAll)button('用到所有浏览器',actions,()=>store(layout,true));
        }
        const row=make('div',null,panel);row.style.cssText='border-top:1px solid var(--b-line);margin-top:6px;padding-top:6px';
        const edit=button('编辑侧栏布局…',row,()=>editor());edit.style.cssText='width:100%;text-align:left;min-height:32px;padding-inline:10px';
        storage.local.get([layoutKey]).then(d=>{const v=d?.[layoutKey];if(v&&typeof v==='object'){layout={order:Array.isArray(v.order)?v.order.filter(x=>typeof x==='string'):[],size:v.size||'normal'};apply();}}).catch(()=>{});
        if(storage.onChanged?.addListener)listenStorage(storage.onChanged,[layoutKey,storeKey],ch=>{
            const l=ch?.[layoutKey]?.newValue;if(l&&typeof l==='object'){layout={order:Array.isArray(l.order)?l.order:[],size:l.size||'normal'};apply();}
            const p=ch?.[storeKey]?.newValue;if(Array.isArray(p)){pins=new Set(p);paint();}
        });
        apply();
    })();
    document.addEventListener('keydown',ev=>{if(!flyout.hidden&&ev.key==='Escape'){closeMenu();ev.stopImmediatePropagation();return;}if(!panel.hidden&&ev.key==='Escape'){show(false);more.focus();}},true);
    return {menu,flyout,closeMenu};
}
