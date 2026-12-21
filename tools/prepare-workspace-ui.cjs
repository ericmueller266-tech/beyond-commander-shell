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
 const opener=require('./translation-opener.cjs');
 edit(path.join(directory,'src/translation-service.js'),opener.signalService);
 edit(path.join(directory,'src/translation-service.js'),require('./translation-entities.cjs').signal);
 edit(signal+'ui-errors.js',opener.uiErrors);
 edit(signal+'workspace-tools.js',s=>{
   const status="draftStatus.textContent='翻译失败，原文保留：'+e.message;";
   if(s.split(status).length!==2)throw Error('draft translation error changed');
   const {limitMessage,draftFailure}=require('./translation-limits.cjs');
   return "import {uiError as draftError} from './ui-errors.js';\n"+limitMessage+'\n'+draftFailure+'\n'+s
     .replace("const s=snap(),rev=configRev;if(!s.text.trim())","const s=snap(),rev=configRev,requestedProvider=cfg.draft;if(!s.text.trim())")
     .replace("}catch(e){if(isSameDraft(s,snap())){"+status,"}catch(e){if(isSameDraft(s,snap())&&rev===configRev&&requestedProvider===cfg.draft){"+status)
     .replace("toast('服务商返回 429，请稍后重试；程序没有锁定通道',true);","if(valid()&&lane==='draft')toast('当前通道请求受限，请稍后重试',true);")
     .replace(status,"draftStatus.textContent=draftFailure(requestedProvider,e,draftError);");
 });
 require('./signal-media-clip.cjs')(directory);
 require('./signal-chat-split.cjs')(directory);
 require('./signal-ui-fixes.cjs')(directory);
 require('./reply-clock.cjs')(directory,true);
 edit(signal+'app.js',require('./send-safety.cjs').signalWeb);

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
 require('./europe-languages.cjs')(edit,signal,true);
 edit(signal+'workspace-tools.js',s=>{
   const anchor='async function pullShared(){try{await sharedLibrary.pull();if(settings.hidden)await mergeSharedLibrary();}catch{}}';
   if(!s.includes(anchor))throw Error('Signal library refresh changed');
   return s.replace(anchor,fs.readFileSync(path.join(__dirname,'assets/signal-choices.js'),'utf8'));
 });
 const vault = require('./translation-vault.cjs');
 fs.copyFileSync(path.join(directory,'src/bt-translate-core.cjs'),signal+'bt-translate-core.js');
 edit(signal+'workspace-tools.js',s=>vault.patch("import './bt-translate-core.js';\n"+s));
 edit(signal+'workspace-tools.js',require('./composer-scope.cjs').signal);
 edit(signal+'workspace-tools.js',require('./send-safety.cjs').signalTools);
 edit(signal+'translation-scheduler.js',require('./translation-priority.cjs').signal);
 edit(signal+'workspace-tools.js',require('./translation-priority.cjs').workspace);
 edit(signal+'adult-media-picker.js',require('./send-safety.cjs').signalPicker);
 edit(path.join(directory,'src/single-reviews.js'),s=>{
   if(!s.includes('now() + 15000'))throw Error('Signal review timeout changed');
   return s.replace('now() + 15000','now() + 2000');
 });
 edit(signal+'translation-cache.js',vault.scopedClear);
 require('./signal-ui-fixes.cjs').translationPanels(signal);
 const privacy=require('./diagnostic-privacy.cjs');
 edit(path.join(directory,'src/server.js'),privacy.server);
 edit(path.join(directory,'src/translation-service.js'),privacy.service);
 edit(signal+'translation-diagnostics.js',privacy.diagnostic);
 edit(signal+'translation-failures.js',privacy.failures);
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
edit(ui+'sidebar-order.js',s=>s.replace("'bit', 'signal', ...groups","'bit', 'signal', 'signalDesktop', ...groups")
  .replace('bit|native-signal)', 'bit|native-signal|signalDesktop)'));
edit(ui+'app.css',s=>s.includes('#releaseBanner')?s:s+`
.release-actions,#releaseBanner{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.release-meter{grid-column:1/-1;width:100%;height:7px;appearance:none;border:0;border-radius:9px;overflow:hidden;accent-color:var(--primary);margin:5px 0}
.release-meter::-webkit-progress-bar{background:color-mix(in srgb,var(--primary) 13%,transparent)}
.release-meter::-webkit-progress-value{border-radius:9px;background:var(--primary);transition:width .25s}
.release-notes p{margin:0;padding:12px 0;line-height:1.65;color:var(--ink)}
.release-notes p+p{border-top:1px solid var(--line)}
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
  const notes=fs.readFileSync(path.join(__dirname,'assets/update-notes.txt'),'utf8').trim().split(/\r?\n/).filter(Boolean);
  return s.replace(anchor,anchor+' releaseSettingsRow(),')+'\nconst UPDATE_NOTES='+JSON.stringify(notes)+';\n'+fs.readFileSync(path.join(__dirname,'assets/release-check.js'),'utf8');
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
edit(web+'wbx-translate.js',require('./translation-stability.cjs').applyStability);
require('./group-translate.cjs')(path.join(directory, 'patch'));
require('./japanese-send.cjs')(path.join(directory, 'patch'));
require('./input-lock-search.cjs')(path.join(directory, 'patch'));
require('./rail-layout.cjs')(path.join(directory, 'patch'));
require('./live-translate-settings.cjs')(path.join(directory, 'patch'));
require('./draft-hint-dismiss.cjs')(path.join(directory, 'patch'));

edit(web+'wbx-translate.js',require('./composer-fixes.cjs'));
require('./badoo.cjs')(path.join(directory,'patch'));
edit(ui+'app.css',s=>s.includes('Keep the full clickable row')?s:s+'\n'+fs.readFileSync(path.join(__dirname,'assets/compact-sidebar.css'),'utf8'));
require('./signal-desktop-ui.cjs')(ui);
require('./shared-replies.cjs')(directory,false);
require('./whatsapp-repair.cjs')(ui);
require('./global-channel.cjs')(ui);
require('./shared-wall.cjs')(ui);
require('./pet-models.cjs')(ui);
require('./reply-clock.cjs')(path.join(directory,'patch'),false);
require('./europe-languages.cjs')(edit,web,false);
edit(web+'wbx-translate.js',require('./composer-scope.cjs').web);
const sendSafety=require('./send-safety.cjs');
edit(web+'wbx-input-lock.js',sendSafety.lock);
edit(web+'wbx-main-send-guard.js',sendSafety.main);
edit(web+'wbx-translate.js',sendSafety.translator);
edit(web+'wbx-translate.js',require('./translation-entities.cjs').web);
edit(web+'wbx-translate.js',require('./translation-priority.cjs').web);
const privacy=require('./diagnostic-privacy.cjs');
edit(web+'wbx-translate.js',privacy.web);
edit(web+'wbx-crm.js',privacy.crm);
edit(web+'wbx-main-send-guard.js',privacy.guard);
edit(path.join(directory,'patch/background/bt-log.js'),privacy.logger);
edit(ui+'app.css',s=>s.includes('.translation-pending')?s:s+`
#modalActions:has(.translation-pending){align-items:center;flex-wrap:wrap}
.translation-pending{margin-right:auto;color:var(--ink-2);font-size:13px;flex:1 1 160px}
.translation-edited>b::before{content:"";display:inline-block;width:7px;height:7px;margin-right:7px;border-radius:50%;background:var(--primary);vertical-align:middle}
`);
edit(ui+'app.js',s=>s
  .replace("text: '账号管理' }), btn('打开', () => closeModal('signalAccounts'))","text: 'Signal 账号管理' }), btn('管理账号', () => closeModal('signalAccounts')), el('small',{text:'查看已关联的账号和运行状态。已有账号无需重复添加。'})")
  .replace('选择客服发给你的更新包（zip 文件），不用自己解压。会先备份要换掉的文件，装好后自动重启；装不上会自动恢复原样。你的设置、客户资料、浏览器资料不会被动。','只在拿到 ZIP 更新包时使用，无需解压。日常升级请点上方「检查更新」，下载的 EXE 安装包要双击运行。')
  .replace('新版本有问题时用：换回更新前的文件并重启。','仅能撤销上次导入的 ZIP 更新包。通过 EXE 安装的版本无法在这里回退。')
  .replace('把日志摘要、版本号、各浏览器状态打成一个文件，遇到问题时发给客服。不含密钥、PIN、聊天内容和客户资料。','用于排查故障，包含日志摘要、版本号和浏览器状态。此文件不能用来恢复设置或聊天记录。')
  .replace('左侧的 ADS 环境列表、备注、主题等存成一个文件，换电脑或重装时导入。不含 API Key。','换电脑前先导出，换机后再导入。包含分组、备注和主题等设置，不含密钥和聊天记录。客户资料请在下方单独导出。')
  .replace('在“添加窗口”里选谷歌分身，或选择你在用的 AdsPower、比特环境。已有窗口可以直接从侧栏打开。','点左上角「＋」。第一次用网页选谷歌分身，要接入已有 Signal 就选 Signal 桌面端。已有窗口从左栏打开，不用重复添加。')
  .replace('点左侧窗口名称切换当前工作窗口。需要整理时，可以把窗口放进分组；收起分组后仍能看到未读数。','点左侧图标切换窗口。顶部标签放不下时，点两端箭头翻页。右键标签可固定。')
  .replace('点侧栏齿轮打开设置。在“帮助”里可以重看引导，遇到问题可以从设置导出诊断包。','翻译失败先去首页「AI 密钥」点「检测密钥」。点左下角齿轮，搜索「文件保存位置」或「检查更新」。')
  .replace("label:'关闭桌面视图，保留网页端'","label:'关闭桌面视图'")
  .replace("label:'释放成独立窗口'","label:'独立打开（停用补丁）'"));
} else throw Error('Expected app or signal');
