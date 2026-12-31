'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Secondary tools share one modal. Translation controls remain docked.
function translationPanels(fold, bar, el, library) {
  installSignalRail(fold,bar,el,library);
  const dialog=el('dialog',undefined,document.body);
  dialog.id='signalTranslationPanel';
  dialog.dataset.trOwned='1';
  const settings=el('section',undefined,dialog);
  settings.id='ct-settings';
  settings.className='workspace-config';
  const appearance=el('section',undefined,dialog);
  appearance.className='workspace-appearance';
  settings.hidden=appearance.hidden=true;
  const labels={settings:'翻译偏好',appearance:'气泡外观',replies:'翻译工具箱'};
  let closeReplies;
  function close(name){
    if(name && dialog.dataset.panel!==name)return;
    const replies=dialog.dataset.panel==='replies';
    delete dialog.dataset.panel;
    settings.hidden=appearance.hidden=true;
    if(replies){closeReplies?.(false);document.querySelector('#bt-dock .bt-reply-pane')?.refreshSharedList?.();}
    if(dialog.open)dialog.close();
  }
  function show(name, dismiss){
    if(dialog.dataset.panel==='replies' && name!=='replies')closeReplies(false);
    closeReplies=dismiss;
    dialog.dataset.panel=name;
    dialog.setAttribute('aria-label',labels[name]);
    settings.hidden=name!=='settings';
    appearance.hidden=name!=='appearance';
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
  }
  fold.addEventListener('toggle',()=>{if(!fold.open)close();});
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape' && !e.isComposing){e.preventDefault();e.stopPropagation();close();}
  });
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom)close();
  });
  return {dialog,settings,appearance,show,close};
}

// Run after the channel and shortcut transforms, which also edit these controls.
module.exports = function preparePanels(pub,edit){
  const icons=fs.readFileSync(path.join(__dirname,'../frontend/core/rail-icons.js'),'utf8')
    .replace(/ *phoneShot:\[phoneShotIconPath\(\)\],/,'')
    .replace(/\/\/ #target desktop[\s\S]*?\/\/ #endtarget/,'');
  const shared=name=>fs.readFileSync(path.join(__dirname,'../frontend/core',name),'utf8');
  const workspace=fs.readFileSync(path.join(pub,'workspace-tools.js'),'utf8');
  const insert=workspace.match(/insertPhrase:(async\(text,context\)=>\{[^\n]+?\}),/);
  if(!insert)throw Error('Signal draft insertion changed');
  const rail=shared('rail-language.js')+'\n'+shared('rail-replies.js')+'\n'+shared('rail-channels.js')+'\n'+shared('rail-menu.js')+'\n'+fs.readFileSync(path.join(__dirname,'assets/signal-rail.js'),'utf8');
  // The media picker now lives in the rail. Keep the original four-column composer.
  const media=path.join(pub,'adult-gif.css');
  const css=fs.readFileSync(media,'utf8');
  fs.writeFileSync(media,css.replace(/\/\* Add exactly one tool slot[^]*?@media\(max-width:720px\)\s*\{[^]*?\n\}/,''));

  edit(path.join(pub,'workspace-tools.js'),[
    ["function paintEnvironment(){const scope=environmentScope();","function paintEnvironment(){paintSignalRailLanguage();const scope=environmentScope();"],
    ["function refreshCustomLanes(){",`function syncLaneDestination(pick){
   pick.title=laneDestination(pick.value);
   const dest=pick.parentElement.querySelector('.ct-dest');
   if(dest)dest.textContent=pick.title;
 }
 function refreshCustomLanes(){`],
    ["node.value=providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:'off';",
     "node.value=providerValues().some(([id])=>id===cfg[lane])?cfg[lane]:'off';syncLaneDestination(node);"],
    ["pick.title=laneDestination(v);","syncLaneDestination(pick);"],
    ["pick.title=laneDestination(cfg[lane]);","syncLaneDestination(laneSelects[lane]);"],
    ["document.querySelector('#app').prepend(top);","document.querySelector('.composer-safety').prepend(top);"],
    ["const bar=el('div',undefined,top);bar.className='workspace-bar';","const bar=el('div');bar.className='workspace-bar';"],
    ["const settings=el('section');settings.className='workspace-config';settings.hidden=true;bar.after(settings);",
      icons+"\nconst insertSignalReply="+insert[1]+";\n"+rail+"\n"+translationPanels.toString()+"\n const panels=translationPanels(top,bar,el,{context:()=>productContext(),open:id=>productivity.open(id),insert:insertSignalReply,focus:()=>input.focus(),rows:()=>[...(cfg.productivity?.phrases||[])].sort((a,b)=>Number(b.pinned)-Number(a.pinned))}),settings=panels.settings;"],
    [insert[0],'insertPhrase:insertSignalReply,'],
    ["createProductivityTools({parent:document.body,", "createProductivityTools({parent:panels.dialog,onOpen:close=>panels.show('replies',close),onClose:()=>panels.close('replies'),"],
    ["button('翻译偏好',bar,()=>{if(!settings.hidden)settings.hidden=true;else openSettings();});","button('翻译偏好',bar,()=>openSettings());"],
    ["top.open=true;settings.replaceChildren();settings.hidden=false;","settings.replaceChildren(); panels.show('settings');"],
    ["button('收起',heading,()=>{settings.hidden=true;});","button('关闭',heading,()=>panels.close('settings'));"],
    ["if(close)settings.hidden=true;refreshSessionControls();","if(close)panels.close('settings');refreshSessionControls();"],
    ["button('关闭',cacheTools,()=>{settings.hidden=true;});","button('关闭',cacheTools,()=>panels.close('settings'));"]
  ]);
  const tools=path.join(pub,'translation-productivity.js');
  const productivity=fs.readFileSync(tools,'utf8').replace(/\r\n/g,'\n');
  const previous=productivity.match(/const PRODUCTIVITY_CSS=`[^]*?`;/);
  if(!previous)throw Error('Signal library styles changed');
  const matcher=productivity.match(/^function prodContains\(text,term\)\{[^\r\n]+\}/m);
  if(!matcher)throw Error('Signal glossary matcher changed');
  edit(tools,[
    [matcher[0],shared('term-match.js').trimEnd()],
    [previous[0],'const PRODUCTIVITY_CSS='+JSON.stringify(shared('productivity.css'))+';'],
    ["createProductivityTools({parent=document.body,", "createProductivityTools({parent=document.body,onOpen,onClose,"],
    ["function close(restore=true){root.hidden=true;", "function close(restore=true){if(root.hidden)return;root.hidden=true;onClose?.();"],
    ["root.hidden=false;render();tabs[active].focus();","root.hidden=false;onOpen?.(close);render();tabs[active].focus();"],

  ]);
  edit(path.join(pub,'signal-ui-a.js'),[
    ["从页面最上方的横条，挪到输入框上方那一行，做成小标签；点开后在输入区上方弹出原来那排设置","在会话工具栏，点开后在右侧显示通道设置"],
    ["const row = document.querySelector('.composer .composer-safety');","const bar = document.getElementById('signalTranslationBar');"],
    ["if (!fold || !row) return false;\n    if (fold.parentElement !== row) row.prepend(fold);","if (!fold || !bar) return false;"],
    ["fold.querySelectorAll('label')","bar.querySelectorAll('label')"],
    ["fold.addEventListener('change', paint);","bar.addEventListener('change', paint);"],
    ["fold.open && !fold.contains(e.target)", "fold.open && !fold.contains(e.target) && !e.target.closest('#bt-rail,#bt-dock') && !document.querySelector('#signalTranslationPanel[open]')"],
    ["e.key === 'Escape' && fold.open", "e.key === 'Escape' && fold.open && !document.querySelector('#signalTranslationPanel[open]')"]
  ]);
  const theme=path.join(pub,'glass-theme.css');
  if(!fs.readFileSync(theme,'utf8').includes('#signalTranslationPanel'))
    fs.appendFileSync(theme,'\n'+shared('rail-language.css')+'\n'+shared('rail-replies.css')+'\n'+shared('rail-settings.css')+'\n'+shared('rail-panel.css').replaceAll('#ct-bar','#bt-dock #signalTranslationBar')+'\n'+fs.readFileSync(path.join(__dirname,'assets/signal-translation-panels.css'),'utf8').replace(/\r\n/g,'\n'));
};
