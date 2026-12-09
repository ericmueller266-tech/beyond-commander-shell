const fs = require('node:fs');
const path = require('node:path');

// 「自定义桌面快捷方式图标」：不再弹 Windows 老式小窗口，直接在设置面板里换（预览 + 选图片 + 恢复默认）。
// 换图标由指挥舱在后台调 ShortcutAppearance.ps1 -Apply / -Reset 完成（见 Core.S_Maint.cs shortcutIcon）。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/prepare-shortcut-icon.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function prepareShortcutIcon(ui) {
  edit(path.join(ui, 'personalize.js'), [
    ["btn('自定义桌面快捷方式图标',()=>shortcutTool(feedback))", "shortcutIconRow(feedback)"],
    ["  function wallpaperRow(){",
     `  function shortcutIconRow(feedback){
    const prev=el('img',{class:'sc-icon-prev',alt:'',src:'brand-light.png'}), note=el('small',{class:'sc-icon-note',text:'用在桌面快捷方式和任务栏上。'});
    const picker=el('input',{type:'file',hidden:true,accept:'.ico,.png,.jpg,.jpeg,.bmp,image/png,image/jpeg,image/bmp,image/x-icon'});
    const say=(t,warn)=>{note.textContent=t;note.classList.toggle('warn',!!warn);};
    const show=r=>{prev.src=r?.icon||'brand-light.png';};
    let busy=false;
    async function run(o,done){
      if(busy)return;busy=true;row.classList.add('busy');say('正在更新图标…');
      try{show(await window.bt.shortcutIcon(o));say(done);}catch(e){say(e?.message||'图标没能更新，请稍后再试。',true);}finally{busy=false;row.classList.remove('busy');}
    }
    picker.onchange=()=>{
      const file=picker.files[0];picker.value='';if(!file)return;
      if(file.size>8e6){say('图片太大了（最大 8 MB）。',true);return;}
      const r=new FileReader();r.onload=()=>run({op:'set',data:String(r.result),name:file.name},'已换成新图标：桌面快捷方式和任务栏都更新了。');r.onerror=()=>say('图片读不出来，请换一张。',true);r.readAsDataURL(file);
    };
    window.bt.shortcutIcon?.({op:'get'}).then(show,()=>{});
    const row=el('div',{class:'sc-icon-row'},el('span',{class:'sc-icon-tile'},prev),el('div',{class:'sc-icon-main'},el('b',{text:'桌面快捷方式图标'}),note),
      el('span',{class:'sc-icon-actions'},btn('选择图片或 ICO',()=>picker.click()),btn('恢复默认图标',()=>run({op:'reset'},'已恢复默认图标。'))));
    return row;
  }
  function wallpaperRow(){`],
  ]);
  const css = path.join(ui, 'app.css');
  if (!fs.readFileSync(css, 'utf8').includes('.sc-icon-row')) fs.appendFileSync(css, `
/* 设置面板：桌面快捷方式图标（和其他设置行同一套样式） */
.sc-icon-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 14px; padding: 12px 14px; margin: 4px 0; border: 1px solid var(--line); border-radius: 14px; background: color-mix(in srgb, var(--panel, #fff) 70%, transparent); }
.sc-icon-row.busy { opacity: .7; pointer-events: none; }
.sc-icon-tile { width: 48px; height: 48px; border-radius: 12px; display: grid; place-items: center; background: var(--panel, #fff); box-shadow: 0 1px 4px rgba(15, 23, 42, .12); }
.sc-icon-prev { width: 36px; height: 36px; object-fit: contain; }
.sc-icon-main { display: grid; gap: 2px; min-width: 0; }
.sc-icon-main b { font-weight: 600; }
.sc-icon-note { color: var(--muted, #8a94a6); font-size: 12px; }
.sc-icon-note.warn { color: var(--amber, #c2410c); }
.sc-icon-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
@media (max-width: 560px) { .sc-icon-row { grid-template-columns: auto minmax(0, 1fr); } .sc-icon-actions { grid-column: 1 / -1; justify-content: flex-start; } }
`);
};
