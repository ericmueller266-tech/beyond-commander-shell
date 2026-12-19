const fs=require('node:fs'),path=require('node:path');
function compactProviders(providers,profiles,custom) {
    const free=['google',providers.some(([id])=>id==='edge')?'edge':'local','hymt'];
    return [...providers,...custom].filter(([id])=>free.includes(id)||!!String(profiles?.[id]?.key||'').trim()||
      (id.startsWith('custom:')&&profiles?.[id]?.authMode==='none'&&profiles[id].baseUrl&&profiles[id].model))
      .map(([id,label])=>[id,free.includes(id)?label:String(profiles[id]?.name||'').trim()||label]);
}
function smallRail(){
    const sources=Object.fromEntries(Array.from(rail.querySelectorAll('[data-bt-action]'),b=>[b.dataset.btAction,b]));
    const primary=['translate','replies','crm','listen'];
    const ids=[...primary,'history','media','tools','settings','appearance','han','adblock','collapse'].filter(id=>sources[id]);
    const storeKey='bt:rail:pins:v1';
    let pins=new Set(),changed=false;
    const panel=make('div',null,ui);
    panel.id='bt-more-tools';panel.hidden=true;panel.dataset.trOwned='1';
    panel.setAttribute('role','group');panel.setAttribute('aria-label','更多工具');
    panel.style.cssText='position:fixed;z-index:2147483020;right:calc(var(--bt-rail-w,60px) + 10px);top:86px;max-height:calc(100vh - 110px);overflow:auto;width:min(230px,calc(100vw - 85px));padding:10px;box-sizing:border-box;border-radius:16px;border:1px solid var(--b-line);background:var(--b-surface);box-shadow:0 8px 36px #13244030;pointer-events:auto';
    const more=railButton('more','更多','toolbox',()=>show(panel.hidden),'更多工具与固定入口');
    delete railBtns.more;
    railBtns.listen.after(more);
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
        saving=saving.then(()=>chrome.storage.local.set({[storeKey]:value})).catch(()=>notify('本次固定生效，未能保存到本机'));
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
        const action=button(label,row,event=>{show(false);if(id==='han')toggleHan(event);else source.click();});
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
        if(id==='han'||id==='adblock'){
            const syncState=()=>{
                const state=source.querySelector('.bt-rail-label')?.textContent||label;
                action.textContent=state;action.title=source.title;pin.setAttribute('aria-label','固定'+state);
            };
            new MutationObserver(syncState).observe(source,{subtree:true,childList:true,characterData:true});
            syncState();
        }
    }
    paint();show(false);
    chrome.storage.local.get([storeKey]).then(data=>{
        if(!changed&&Array.isArray(data?.[storeKey])){pins=new Set(data[storeKey]);paint();}
    }).catch(()=>{});
    document.addEventListener('pointerdown',ev=>{
        if(!flyout.hidden&&!ev.composedPath().includes(flyout))closeMenu();
        if(!panel.hidden&&!ev.composedPath().includes(panel)&&!ev.composedPath().includes(more))show(false);
    },true);
    window.addEventListener('blur',()=>{show(false);closeMenu();});
    document.addEventListener('keydown',ev=>{if(!flyout.hidden&&ev.key==='Escape'){closeMenu();ev.stopImmediatePropagation();return;}if(!panel.hidden&&ev.key==='Escape'){show(false);more.focus();}},true);
}
function web(file){
    let s=fs.readFileSync(file,'utf8');
    if(s.includes('function compactProviders('))return;
    function change(a,b){
        const next=s.replace(a,()=>b);
        if(next===s)throw Error('Missing web anchor '+a);
        s=next;
    }
    change('function fillLaneOptions(sel, offLabel) {',compactProviders+'\n'+smallRail+'\n    function fillLaneOptions(sel, offLabel) {');
    change(/\.\.\.PROVIDERS,\s*\.\.\.customProviderOptions\(cfg\.profiles\)/g,'...compactProviders(PROVIDERS,cfg.profiles,customProviderOptions(cfg.profiles))');
    change("const sig = want.map(([v]) => v).join('|');","const sig = JSON.stringify(want);");
    change('        // ---- dock ----','        smallRail();\n        // ---- dock ----');
    change('if (r && r.sel.value !== cfg[w]) r.sel.value = cfg[w];',"if(r){const chosen=Array.from(r.sel.options).some(o=>o.value===cfg[w])?cfg[w]:'off';if(r.sel.value!==chosen)r.sel.value=chosen;}");
    change(/sel\.value\s*=\s*cfg\[which\];/g,"sel.value=Array.from(sel.options).some(o=>o.value===cfg[which])?cfg[which]:'off';");
    fs.writeFileSync(file,removeLibrary(preferences(s,false)));
}
module.exports={web,compactProviders};

module.exports.signal=function signal(dir){
    const file=path.join(dir,'workspace-tools.js');
    let s=fs.readFileSync(file,'utf8');
    if(s.includes('function compactProviders('))return;
    const anchor='const laneSelects={};const providerValues=';
    if(!s.includes(anchor)||!s.includes('...PROVIDERS,...customProviderOptions(cfg.profiles)'))throw Error('Signal channel choices changed');
    s=s.replace(anchor,()=>compactProviders+'\n '+anchor)
       .replace('...PROVIDERS,...customProviderOptions(cfg.profiles)','...compactProviders(PROVIDERS,cfg.profiles,customProviderOptions(cfg.profiles))')
       .replace('node.value=cfg[lane];',"node.value=providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:'off';")
       .replace('select(label,bar,providerValues(),cfg[lane],','select(label,bar,providerValues(),providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:"off",')
       .replace('find(isCustomProvider)||PROVIDERS.find','find(isCustomProvider)||customProviderOptions(cfg.profiles)[0]?.[0]||PROVIDERS.find');
    s=s.replace("cfg={...cfg,...next,workbench:nextWB};if(!saveCfg())","cfg={...cfg,...next,workbench:rememberChat(nextWB,environmentScope(),chatKey(),next)};if(!saveCfg())");
    fs.writeFileSync(file,preferences(s,true));
    const libraryFile=path.join(dir,'translation-workbench-ui.js');
    fs.writeFileSync(libraryFile,removeLibrary(fs.readFileSync(libraryFile,'utf8')));
    const workbench=path.join(dir,'translation-workbench.js');
    const src=fs.readFileSync(workbench,'utf8');
    const result=src.replace('const next={...workbench,defaultsByScope:{...workbench.defaultsByScope,[scope]:normalizeChatPreferences(prefs)},chats:', 'const next={...workbench,chats:');
    if(result!==src)fs.writeFileSync(workbench,result);
};
function channelSummary(cfg){
    return [['draft','草稿'],['bubble','气泡'],['reverse','回译']].map(([lane,label])=>{
        const profile=cfg.profiles?.[cfg[lane]];
        if(!profile||cfg[lane]==='off')return '';
        const key=String(profile.key||'').trim();
        const model=String(profile.model||'').trim();
        const mask=key?'••••'+(key.length>4?' '+key.slice(-4):''):'';
        const detail=[key&&model.includes(key)?'':model,mask].filter(Boolean).join(' · ');
        return detail?label+'：'+detail:'';
    }).filter(Boolean).join('　');
}
module.exports.channelSummary=channelSummary;
function preferences(source,signal){
    const begin=source.indexOf("function openSettings(initial)");
    const first=source.indexOf("保存一次，下次直接选择。",begin);
    const last=source.indexOf('const ctxLabel',first);
    const end=source.indexOf(signal?'function snap()':"settings.append(footer);",last);
    if(begin<0||first<0||last<0||end<0)throw Error('Cannot find translation settings boundaries');
    const before=source.slice(begin,source.lastIndexOf('\n',first)+1);
    const body=source.slice(last,end);
    const save=`
        ${signal?'el':'make'}('p','通道和密钥请在指挥舱首页「AI 密钥」管理。',settings);
        ${channelSummary}
        const summary=${signal?'el':'make'}('p','',settings);
        settings.refreshChannelSummary=()=>{summary.textContent=channelSummary(cfg);summary.hidden=!summary.textContent;};
        settings.refreshChannelSummary();
        async function saveCurrent(close=false){
            try{
                const prompts=Object.fromEntries(Object.entries(promptFields).map(([lane,node])=>{
                    const value=validatePrompt(node.value);tonePrompt(value,cfg.tone);return [lane,value];
                }));
                const old=cfg;
                cfg={...cfg,prompts,context:Math.max(0,Math.min(8,Number(ctx.value)||0))};
                if(!await saveCfg()){cfg=old;return false;}
                ${signal?'if(close)settings.hidden=true;refreshSessionControls();':'if(close){settings.remove();settings=null;}syncBar();scheduleReverse();scheduleScan();'}
                return true;
            }catch(e){${signal?'toast(e.message,true)':'notify(e.message)'};return false;}
        }
        `;
    const next=(before+save+body)
        .replaceAll('密钥与翻译设置','翻译偏好')
        .replace(/key\.value\s*=\s*'';/g,'')
        .replace(/\bpaint\(\);/g,'')
        .replace(/ *\/\/ UI 5:[^\n]+\n/,'')
        .replace(/ *remove\.classList\.add\([^\n]+\n/,'');
    if(/key-card|saveKeyRecord|\bkey\.value|\bremoveChannel\b|\bsharedLibrary\.put/.test(next))throw Error('Key controls left in translation preferences');
    return (source.slice(0,begin)+next+source.slice(end))
       .replace("button('密钥与设置',bar","button('翻译偏好',bar")
       .replace("railButton('settings', 'API', 'key', () => openSettings(), '翻译服务商、密钥与提示词')",
          "railButton('settings', '偏好', 'adjust', () => openSettings(), '翻译偏好、提示词与缓存')")
       .replace("type: ['M4 7V5h16v2'", "adjust: ['M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10','M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0'], type: ['M4 7V5h16v2'")
       .replace(signal?'function refreshSessionControls(){':'function syncBar() {',match=>match+'settings?.refreshChannelSummary?.();')
       .replace('settings?.refreshCommanderOptions?.(affected);','');
}
function removeLibrary(s){
    const result=s.replace(/tabs:\s*\[chat,\s*library,\s*memory\]/,'tabs:[chat,memory]');
    if(result===s)throw Error('Unexpected workbench tabs');
    return result;
}
module.exports.preferences=preferences;
