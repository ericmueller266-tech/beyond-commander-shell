let pullingShared;
function applyCommanderChoices(fields){
  if(!fields||!account||!settings.hidden)return;
  const stamp=configKey+':commander-applied:'+account;
  let seen={};
  try {
    const saved=JSON.parse(localStorage.getItem(stamp));
    if(saved&&typeof saved==='object'&&!Array.isArray(saved))seen=saved;
  } catch {}
  const patch={};
  const mode=fields.sendMode;
  const applyMode=mode?.revision && seen.sendMode!==mode.revision && ['shortcut','quick'].includes(mode.value);
  for(const field of ['draft','bubble','reverse','lang','tone','translationContext']){
    const entry=fields[field];
    if(!entry||!entry.revision||seen[field]===entry.revision)continue;
    const {value}=entry;
    if(normalizeChatPreferences({[field]:value})[field]!==value)continue;
    if(['draft','bubble','reverse'].includes(field)&&!['local','google','hymt'].includes(value)){
      if(cfg.workbench.pendingShared?.[value]||!cfg.profiles[value]?.key||
         !sharedLibrary.state.items.some(x=>x.id===value&&x.profile.key===cfg.profiles[value].key))continue;
    }
    patch[field]=value;seen[field]=entry.revision;
  }
  if(!Object.keys(patch).length && !applyMode)return;
  const old=cfg;
  cfg=structuredClone(cfg);
  if(applyMode){cfg.defaultSendMode=mode.value;seen.sendMode=mode.revision;}
  const wb=cfg.workbench;
  for(const item of [wb.defaults,...Object.values(wb.defaultsByScope||{})])
    if(item)Object.assign(item,patch);
  if(!chatKey())Object.assign(cfg,patch);
  if(!saveCfg(true)){cfg=old;return;}
  localStorage.setItem(stamp,JSON.stringify(seen));
  applySessionPreferences();refreshSessionControls();
}
async function pullShared(){
  if(pullingShared)return pullingShared;
  pullingShared=(async()=>{
    await sharedLibrary.pull();
    if(settings.hidden){
      for(const id of sharedLibrary.state.commanderProfiles||[]){
        if(cfg.workbench.pendingShared?.[id])dropPendingShared(id);
      }
      await mergeSharedLibrary();
      applyCommanderChoices(sharedLibrary.state.commanderChoices);
    }
  })().catch(()=>{}).finally(()=>{pullingShared=null;});
  return pullingShared;
}
window.addEventListener('focus',()=>{if(!document.hidden)void pullShared();});
