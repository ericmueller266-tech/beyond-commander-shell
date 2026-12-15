const fs = require('node:fs');
const path = require('node:path');
const [mode, directory] = process.argv.slice(2);
function edit(file, transform) {
    const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(file, transform(source));
}
function trimReview(s){
 return s.replace(",['review','译文核对']",'').replaceAll('术语库、译文核对、','术语库、').replaceAll('；草稿可从译文核对窗口进入修订','')
 .replace(/if\(active==='review'\)return renderReview\(\);/g,'').replace(/^ function renderReview\(\)[\s\S]*?(?=^ function close\()/m,'');
}
if (mode === 'signal') {
 const signal = path.join(directory, 'public') + path.sep;
 require('./signal-media-clip.cjs')(directory);
 require('./signal-chat-split.cjs')(directory);
 require('./signal-ui-fixes.cjs')(directory);
 require('./reply-clock.cjs')(directory,true);

 require('./prepare-bubbles.cjs').web(directory);
 edit(path.join(directory,'test/workspace-media29.test.mjs'), source => source.replace(
   'productivity:{open:x=>calls.push(x)}',
   "toast:x=>calls.push(x),productivity:{open:()=>assert.fail('review panel must stay closed')}"
 ));
edit(signal+'translation-productivity.js',trimReview);
edit(signal+'translation-workbench-ui.js',trimReview);
edit(signal+'workspace-tools.js',s=>s.replace(" button('核对原文与译文',tools,()=>productivity.open('review'));",'').replace("if(needsReview()||cfg.productivity.autoReview)productivity.open('review');",'').replace("productivity.open('review');return true;","toast('译文未通过发送检查，请检查输入框',true);return true;").replace('请核对原文和译文，确认后可继续发送','译文为空，请重新翻译'));
 require('./signal-review-relax.cjs')(directory);
 require('./compact-channels.cjs').signal(signal);
 require('./draft-shortcut.cjs').signal(signal+'workspace-tools.js');
 require('./shared-replies.cjs')(directory,true);
 require('./signal-login-wording.cjs')(directory);   // 要在上面把核对面板换成提示之后
 edit(signal+'translation-workbench.js',s=>s.replace("['en', '英语'], ['ja', '日语']", "['en', '英语'], ['zh-CN', '中文（须翻译核对）'], ['ja', '日语']"));
 edit(signal+'workspace-tools.js',s=>{
   if(!s.includes('const chineseAllowed=()=>cfg.blockChinese===false;')||!s.includes('const problem=chineseProblem(out);if(problem)')) throw Error('Signal draft guard changed');
   return s.replace('const chineseAllowed=()=>cfg.blockChinese===false;',`const chineseAllowed=()=>cfg.lang==='zh-CN'
    ? cfg.draft!=='off' && !!confirmed && isSameDraft(confirmed,snap()) && currentReview()?.language==='zh-CN'
    : cfg.blockChinese===false;`)
    .replace("text:s.text,to:cfg.lang,lane:'draft',context:draftContext","text:s.text,to:cfg.lang,lane:'draft',force:cfg.lang==='zh-CN',context:draftContext")
    .replace('const problem=chineseProblem(out);if(problem)',"const problem=chineseProblem(out);if(problem&&cfg.lang!=='zh-CN')")
    .replace("cfg.lang!=='ja'&&chineseProblem(out)","cfg.lang!=='ja'&&cfg.lang!=='zh-CN'&&chineseProblem(out)")
    .replace('请核对输入框中的英文','请核对输入框中的译文')
    .replace("if(chineseAllowed()||cfg.draft==='off'||state.editing)return false;",`if(cfg.lang==='zh-CN'&&!chineseAllowed()){
      if(cfg.draft==='off'||state.editing)draftStatus.textContent='请先开启输入翻译并核对中文正文，未发送';
      else translateDraft();
      return true;
    }
    if(chineseAllowed()||cfg.draft==='off'||state.editing)return false;`);
 });
} else if (mode === 'app') {
 const ui = path.join(directory, 'ui') + path.sep;
 const web = path.join(directory, 'patch/contentscript') + path.sep;
edit(web+'wbx-translate.js',s=>trimReview(s).replace("if(needsReview()||cfg.productivity.autoReview)productivity?.open('review');",'').replaceAll("if (needsReview()) return productivity?.open('review');","if (needsReview()) return notify('译文为空，请重新翻译');").replace('请先核对原文和译文，再决定是否发送','译文为空，请重新翻译'));
edit(ui+'app.js',s=>{
 const row='else if (!starting) api.openWs(w.key);';
 const tile="else if (w.state !== 'starting' && w.key) api.openWs(w.key);";
 if(!s.includes(row)||!s.includes(tile))throw Error('Desktop workspace launch hooks changed');
 return s.replace(row,"else if (!starting || w.type === 'signalDesktop') api.openWs(w.key);")
   .replace(tile,"else if ((w.state !== 'starting' || w.type === 'signalDesktop') && w.key) api.openWs(w.key);");
});
edit(ui+'theme.js',s=>s.replace('w >= 200 && w <= 440','w >= 150 && w <= 480'));
edit(ui+'app.js',s=>s.replace("  document.body.classList.toggle('rail', on);", "  if (!auto) store.set('cmd:rail', !!on);\n  document.body.classList.toggle('rail', on);").replace("else if (lastType === 'adsui' && railAuto) setRail(false)", "else if (lastType === 'adsui' && railAuto) setRail(store.get('cmd:rail', false))").replace("  const h = $('sideResize');","  setRail(store.get('cmd:rail', false));\n  const h = $('sideResize');").replace("  document.title = name;", "  document.title = name;\n  api.syncCommanderName?.(name);").replace('显示在这台电脑的左上角、启动页和锁屏页。','应用到指挥舱、桌面快捷方式、任务栏和托盘。'));
require('./prepare-badge-color.cjs')(ui);
require('./remove-security-ui.cjs')(ui);
require('./prepare-ai-scan.cjs')(ui);
require('./prepare-engine-chips.cjs')(ui);
require('./prepare-ai-keys.cjs')(ui);
edit(ui+'app.css',s=>s.includes('#releaseBanner')?s:s+`
.release-actions,#releaseBanner{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#releaseBanner{padding:15px 19px;border:1px solid var(--line);border-radius:18px;background:linear-gradient(115deg,color-mix(in srgb,var(--primary) 8%,var(--surface)),var(--surface));box-shadow:0 6px 22px #17375d0b}
#releaseBanner .release-info{display:grid;gap:3px;flex:1 1 200px}
#releaseBanner b{font-size:15px;color:var(--ink)}
#releaseBanner small{color:var(--ink-2);font-size:12px}
#releaseBanner .release-icon{font-size:23px;display:grid;place-items:center;width:40px;height:40px;color:var(--primary);background:var(--surface);border:1px solid var(--line);border-radius:13px;margin-right:4px}
`);
edit(ui+'app.js',s=>{
  if(s.includes('function releaseSettingsRow('))return s;
  const anchor="el('h4', { text: '版本' }),";
  if(s.split(anchor).length!==2)throw Error('Version section changed');
  return s.replace(anchor,anchor+' releaseSettingsRow(),')+'\n'+fs.readFileSync(path.join(__dirname,'assets/release-check.js'),'utf8');
});
require('./prepare-chrome-shortcut.cjs')(ui);
require('./prepare-release-window.cjs')(ui);
require('./prepare-shortcut-icon.cjs')(ui);
require('./prepare-notice-text.cjs')(ui);
require('./prepare-ads-settings.cjs')(ui);
require('./prepare-hy-upgrade.cjs')(ui);
require('./signal-wall-steady.cjs')(ui);
// 顶栏扩展按钮已删除（用户要求）：要用扩展时点「显示原生顶栏」，在浏览器自己的拼图里操作
require('./prepare-video-wallpaper.cjs')(ui);
require('./prepare-settings-layout.cjs')(ui);
require('./modal-toast.cjs')(ui);

require('./global-channel.cjs')(ui);
require('./prepare-pet-actions.cjs')(ui);
require('./translator-single-instance.cjs')(path.join(directory, 'patch'));
require('./translator-perf.cjs')(path.join(directory, 'patch'));
require('./wa-typing-perf.cjs')(path.join(directory, 'patch'));
require('./input-lock-login.cjs')(path.join(directory, 'patch'));
require('./send-guard-relax.cjs')(path.join(directory, 'patch'));
require('./structure-export-ids.cjs')(path.join(directory, 'patch'));
require('./prepare-home-icons.cjs')(directory);
require('./prepare-green-mode.cjs')(directory);
require('./signal-tab-row.cjs')(directory);
require('./prepare-nav-clock.cjs')(directory);
require('./prepare-signal-entry.cjs')(path.join(directory, 'patch'));
require('./wa-bare-ids.cjs')(path.join(directory, 'patch'));
require('./translation-selectable.cjs')(path.join(directory, 'patch'));
require('./translation-keep-bottom.cjs')(path.join(directory, 'patch'));
require('./composer-less-cover.cjs')(path.join(directory, 'patch'));
require('./prepare-listen.cjs')(path.join(directory, 'patch'));
require('./drop-page-transcription.cjs')(path.join(directory, 'patch'));
require('./media-drawer-clip.cjs')(path.join(directory, 'patch'));
require('./translation-dialogue.cjs')(path.join(directory, 'patch'));
require('./compact-channels.cjs').web(web+'wbx-translate.js');
require('./local-translate-accuracy.cjs')(path.join(directory, 'patch'));
require('./cantonese.cjs')(path.join(directory, 'patch'));
require('./crm-no-loss.cjs')(path.join(directory, 'patch'));
require('./settings-merge.cjs')(path.join(directory, 'patch'));
require('./crm-city-info.cjs')(path.join(directory, 'patch'));
require('./patch-notice-style.cjs')(path.join(directory, 'patch'));
require('./prepare-experience.cjs')(directory);
require('./draft-shortcut.cjs').web(web+'wbx-translate.js');
require('./comfort.cjs')(ui,web+'wbx-translate.js');
require('./group-translate.cjs')(path.join(directory, 'patch'));
require('./japanese-send.cjs')(path.join(directory, 'patch'));
require('./input-lock-search.cjs')(path.join(directory, 'patch'));
require('./rail-layout.cjs')(path.join(directory, 'patch'));
require('./live-translate-settings.cjs')(path.join(directory, 'patch'));
require('./draft-hint-dismiss.cjs')(path.join(directory, 'patch'));

require('./signal-desktop-ui.cjs')(ui);
require('./shared-replies.cjs')(directory,false);
require('./whatsapp-repair.cjs')(ui);
require('./shared-wall.cjs')(ui);
require('./pet-models.cjs')(ui);
require('./reply-clock.cjs')(path.join(directory,'patch'),false);
} else throw Error('Expected app or signal');
