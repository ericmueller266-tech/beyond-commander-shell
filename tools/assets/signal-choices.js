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
  if(!Object.keys(patch).length)return;
  const old=cfg;
  cfg=structuredClone(cfg);
  const wb=cfg.workbench;
  for(const item of [cfg,wb.defaults,...Object.values(wb.defaultsByScope||{}),...Object.values(wb.chats||{})])
    if(item)Object.assign(item,patch);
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
