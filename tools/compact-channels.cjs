const fs=require('node:fs'),path=require('node:path');
function compactProviders(providers,profiles,custom) {
    const free=['google',providers.some(([id])=>id==='edge')?'edge':'local','hymt'];
    return [...providers,...custom].filter(([id])=>free.includes(id)||!!String(profiles?.[id]?.key||'').trim()||
      (id.startsWith('custom:')&&profiles?.[id]?.authMode==='none'&&profiles[id].baseUrl&&profiles[id].model))
      .map(([id,label])=>[id,free.includes(id)?label:String(profiles[id]?.name||'').trim()||label]);
}
module.exports={compactProviders};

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
    fs.writeFileSync(file,preferences(s));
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
function preferences(source){
    const begin=source.indexOf("function openSettings(initial)");
    const first=source.indexOf("保存一次，下次直接选择。",begin);
    const last=source.indexOf('const ctxLabel',first);
    const end=source.indexOf('function snap()',last);
    if(begin<0||first<0||last<0||end<0)throw Error('Cannot find translation settings boundaries');
    const before=source.slice(begin,source.lastIndexOf('\n',first)+1);
    const body=source.slice(last,end);
    const save=`
        el('p','通道和密钥请在指挥舱首页「AI 密钥」管理。',settings);
        ${channelSummary}
        const summary=el('p','',settings);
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
                ${'if(close)settings.hidden=true;refreshSessionControls();'}
                return true;
            }catch(e){${'toast(e.message,true)'};return false;}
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
       .replace('function refreshSessionControls(){',match=>match+'settings?.refreshChannelSummary?.();')
       .replace('settings?.refreshCommanderOptions?.(affected);','');
}
function removeLibrary(s){
    const result=s.replace(/tabs:\s*\[chat,\s*library,\s*memory\]/,'tabs:[chat,memory]');
    if(result===s)throw Error('Unexpected workbench tabs');
    return result;
}
module.exports.preferences=preferences;
