function railLogo() {
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 512 512');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');
    for (const [tag,attrs] of [
        ['rect',{x:20,y:20,width:472,height:472,rx:114,fill:'#f4f8ff'}],
        ['path',{d:'M98 295c88-126 203-127 315-12v55C294 220 192 235 98 338Z',fill:'#69a9ff'}],
        ['path',{d:'M117 362c70-132 167-211 265-202 17 2 29 9 32 17 8 18-7 44-31 64-12-18-37-20-65-9-66 26-127 79-201 130Z',fill:'#2378e5'}],
        ['path',{d:'M102 298c57-25 111-28 158-8',fill:'none',stroke:'#a7cfff','stroke-width':8,'stroke-linecap':'round',opacity:.75}],
    ]) {
        const child=document.createElementNS(ns,tag);
        for(const [key,value] of Object.entries(attrs))child.setAttribute(key,String(value));
        svg.append(child);
    }
    return svg;
}

// Both sizes reflect the same chat override. Never show a previous chat's
// language on the landing page or while the next thread is unresolved.
function paintRailLanguage(node, id, languages, compact=false) {
    if (!node || node.dataset.language === (id || '')) return;
    node.dataset.language=id || '';
    if (!id) {
        node.replaceChildren(railLogo());
        node.title='出海指挥舱';
        if(!compact)node.setAttribute('aria-label','出海指挥舱，打开翻译设置');
        return;
    }
    const name = languages.find(([value]) => value === id)?.[1] || id;
    node.title = '发送语言 · '+name;
    if (compact) {
        node.textContent=name[0];
        return;
    }
    const code = document.createElement('strong');
    const label = document.createElement('span');
    const short = name.split('（')[0];
    code.textContent = id.split('-')[0].toUpperCase();
    label.textContent = short.length > 4 ? short.slice(0,3)+'\n'+short.slice(3) : short;
    node.replaceChildren(code,label);
    node.setAttribute('aria-label','当前发送语言为'+name+'，打开翻译设置');
}
