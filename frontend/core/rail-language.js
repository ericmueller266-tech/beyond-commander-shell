// Show the effective send target for this chat, including per-chat overrides.
function paintRailLanguage(node, id, languages) {
    if (!node || node.dataset.language === id) return;
    const name = languages.find(([value]) => value === id)?.[1] || id || '未设置';
    const code = document.createElement('strong');
    const label = document.createElement('span');
    const short = name.split('（')[0];
    code.textContent = id ? id.split('-')[0].toUpperCase() : '—';
    label.textContent = short.length > 4 ? short.slice(0,3)+'\n'+short.slice(3) : short;
    node.replaceChildren(code,label);
    node.dataset.language = id || '';
    node.title = '发送语言 · '+name;
    node.setAttribute('aria-label','当前发送语言为'+name+'，打开翻译设置');
}
