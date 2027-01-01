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
 require('./reply-clock.cjs')(directory);
 edit(signal+'app.js',require('./send-safety.cjs').signalWeb);

 require('./prepare-bubbles.cjs').web(directory);
 edit(path.join(directory,'test/workspace-media29.test.mjs'), source => source.replace(
   'productivity:{open:x=>calls.push(x)}',
   "toast:x=>calls.push(x),productivity:{open:()=>assert.fail('review panel must stay closed')}"
 ));
edit(signal+'translation-productivity.js',trimReview);
edit(signal+'translation-workbench-ui.js',trimReview);
// 关闭核对面板后仍保留原有核对提示，非空译文也可能需要确认。
edit(signal+'workspace-tools.js',s=>s.replace(" button('核对原文与译文',tools,()=>productivity.open('review'));",'').replace("if(needsReview()||cfg.productivity.autoReview)productivity.open('review');",'').replace("productivity.open('review');return true;","toast('译文未通过发送检查，请检查输入框',true);return true;"));
 require('./signal-review-relax.cjs')(directory);
 require('./compact-channels.cjs').signal(signal);
 require('./draft-shortcut.cjs').signal(signal+'workspace-tools.js');
 require('./shared-replies.cjs')(directory);
 require('./signal-login-wording.cjs')(directory);   // 要在上面把核对面板换成提示之后
 edit(signal+'translation-workbench.js',s=>{
   // 新增菜单语言也要能保存并重新读取人工修订，其他字段仍按网页桥原有规则校验。
   const fixed="['en','zh-CN','ja','ko','es','fr','de','pt','ru'].includes(row.to)";
   if(s.split(fixed).length!==2)throw Error('Signal correction language validation changed');
   return s.replace(fixed,'BT_WB_LANGUAGES.some(([code])=>code===row.to)')
     .replace("['en', '英语'], ['ja', '日语']", "['en', '英语'], ['zh-CN', '中文'], ['ja', '日语']");
 });
 edit(signal+'workspace-tools.js',s=>{
   if(!s.includes('const chineseAllowed=()=>cfg.blockChinese===false;')||!s.includes('const problem=chineseProblem(out);if(problem)')) throw Error('Signal draft guard changed');
   const start=s.indexOf('const chineseAllowed=()=>cfg.blockChinese===false;');
   const end=s.indexOf(" bar.title='翻译会将文字",start);
   if(end<0)throw Error('Signal language policy boundary changed');
   return (s.slice(0,start)+`
 const chineseAllowed=()=>cfg.lang==='zh-CN'
    ? signalValueMatches(input)
    : cfg.draft!=='off' && !!confirmed && isSameDraft(confirmed,snap()) &&
      currentReview()?.language===cfg.lang && currentReview()?.translated===input.value &&
      confirmed.original!==input.value && cfg.lang==='ja' && /[ぁ-ヿ]/u.test(input.value);
`+s.slice(end)).replace("if(typeof paintHan==='function')paintHan();","")
    .replace("text:s.text,to:cfg.lang,lane:'draft',context:draftContext","text:s.text,to:cfg.lang,lane:'draft',force:cfg.lang==='zh-CN',context:draftContext")
    .replace('const problem=chineseProblem(out);if(problem)',"const problem=chineseProblem(out);if(problem&&cfg.lang!=='zh-CN'&&!(cfg.lang==='ja'&&/[ぁ-ヿ]/u.test(out)&&out.trim()!==s.text.trim()))")
    .replace("cfg.lang!=='ja'&&chineseProblem(out)","cfg.lang!=='ja'&&cfg.lang!=='zh-CN'&&chineseProblem(out)")
    .replace('请核对输入框中的英文','请核对输入框中的译文')
    .replace("if(chineseAllowed()||cfg.draft==='off'||state.editing)return false;",`if(cfg.lang==='zh-CN'&&!chineseAllowed()){
      if(cfg.draft==='off'||state.editing)draftStatus.textContent='请先开启输入翻译并核对中文正文，未发送';
      else translateDraft();
      return true;
    }
    if(chineseAllowed()||cfg.draft==='off'||state.editing)return false;`);
 });
 require('./europe-languages.cjs')(edit,signal);
 edit(signal+'workspace-tools.js',s=>{
   const anchor='async function pullShared(){try{await sharedLibrary.pull();if(settings.hidden)await mergeSharedLibrary();}catch{}}';
   if(!s.includes(anchor))throw Error('Signal library refresh changed');
   return s.replace(anchor,fs.readFileSync(path.join(__dirname,'assets/signal-choices.js'),'utf8'))
     .replace('function applySessionPreferences(){if(!chatKey())return;', 'function applySessionPreferences(){shortcutEnabled.restoreMode();if(!chatKey())return;');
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
 edit(path.join(directory,'src/server.js'),require('./send-safety.cjs').signalReview);
 edit(path.join(directory,'src/translation-service.js'),privacy.service);
 edit(signal+'translation-diagnostics.js',privacy.diagnostic);
 edit(signal+'translation-failures.js',privacy.failures);
 const brief=fs.readFileSync(path.join(__dirname,'../frontend/core/contact-brief.js'),'utf8');
 edit(signal+'app.js',s=>{
   const list="noteFor(conv) ? el('span', { class: 'conv-note', text: ' · ' + notePreview(noteFor(conv)) }) : null,";
   const header="$('#threadTitle').textContent = note ? conv.title + '（' + notePreview(note) + '）' : conv.title;";
   const title="const title = note ? active.title + '（' + notePreview(note) + '）' : active.title;";
   if(![list,header,title].every(x=>s.includes(x)))throw Error('Signal contact titles changed');
   return s.replace(list,'').replace(header,"$('#threadTitle').textContent = conv.title;refreshContactBriefs();")
      .replace(title,"const title = active.title;refreshContactBriefs();")
      .replace('function installChatClocks() {',()=>brief+`
function refreshContactBriefs(){
  if(document.hidden)return;
  const rows=new Map(state.conversations.map(c=>[c.id,c]));
  function render(anchor,id){
    const c=rows.get(id);
    contactBrief(anchor,id,c?noteFor(c):'',chatZones.get(id),text=>navigator.clipboard.writeText(text),
      (key,text)=>anchor.isConnected&&noteFor(state.conversations.find(v=>v.id===key)||{})===text&&
        (anchor.id==='threadTitle'?state.activeId===key:anchor.closest('.conv')?.querySelector('[data-peek-id]')?.dataset.peekId===key));
  }
  render($('#threadTitle'),state.headerId===state.activeId?state.activeId:'');
  for(const n of document.querySelectorAll('.conv-preview[data-peek-id]'))render(n.closest('.conv-body')?.querySelector('.conv-top'),n.dataset.peekId);
}
function installChatClocks() {
  const list=document.getElementById('conversationList');
  // Reconcile the final rows once per visible frame, even across separate DOM batches.
  let pending=false;
  function scheduleBriefs(){
    if(pending || document.hidden)return;
    pending=true;
    requestAnimationFrame(()=>{pending=false;refreshContactBriefs();});
  }
  if(list)new MutationObserver(scheduleBriefs).observe(list,{childList:true,subtree:true});
  document.addEventListener('visibilitychange',scheduleBriefs);
  chatZones.subscribe(refreshContactBriefs);
  setInterval(refreshContactBriefs,30000);`);
 });
 edit(signal+'signal-theme-a.css',s=>{
   const start=s.indexOf('/* 18+ 按钮'),mark=s.indexOf(':root[data-theme] #app .composer-row .adult-gif-mark {');
   if(start<0||mark<start||!s.includes('var(--sa-adult)'))throw Error('Signal media icon changed');
   return s.slice(0,start)+s.slice(mark).replaceAll('var(--sa-adult)','currentColor');
 });
 const phoneShot=require('./frontend-source.cjs').staticSource('core/phone-shot.js')+'\n';
 edit(signal+'image-editor.js',s=>{
   const insert='    // option rows';
   const done='finish(new File([blob], name, { type, lastModified: Date.now() }));';
   if(!s.includes(insert)||!s.includes(done)||!s.includes('async function exportImage()'))throw Error('Signal image editor changed');
   return s.replace(insert,()=>`    const shot=btn(toolbar,'ie-tool','',()=>exportImage(true),'苹果截屏');
    shot.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+phoneShotIconPath()+'"/></svg>';
    shot.append(make('span','ie-tool-label','苹果截屏'));
`+insert)
     .replace('[cancelBtn, originalBtn, doneBtn]','[cancelBtn, originalBtn, doneBtn, shot]')
     .replace('async function exportImage()', 'async function exportImage(phone=false)')
     .replace('if (!isDirty()) { finish(file); return; }','if (!isDirty() && !phone) { finish(file); return; }')
     .replace(done,()=>`const edited=new File([blob], name, { type, lastModified: Date.now() });
        if(!phone){finish(edited);return;}
        busy=false;render();
        openPhoneShot(result=>{if(!closed)finish(result);},edited);`)
     .replace('function onKey(e) {','function onKey(e) {\n      if(document.querySelector("dialog[data-phone-shot][open]"))return;')
     +'\n'+phoneShot;
 });
} else throw Error('Expected signal');
