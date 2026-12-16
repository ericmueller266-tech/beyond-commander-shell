let releasePending,releaseOffer,releaseRow,releaseBannerRow,releaseJob,releaseTimer;
const releaseBusy=()=>['download','verify','install'].includes(releaseJob?.phase);
function paintRelease(message){
  releaseRow?.(message);
  releaseBannerRow?.(message);
}
function releaseControls(note,check,action,idle){
  const meter=el('progress',{class:'release-meter',max:100,'aria-label':'更新进度'});
  note.after(meter);
  return message=>{
    const job=releaseJob||{}, busy=releaseBusy();
    const downloading=job.phase==='download',verify=job.phase==='verify';
    check.disabled=!!releasePending||busy;
    action.disabled=!!releasePending||job.phase==='install';
    action.style.display=busy||releaseOffer?'':'none';
    action.textContent=downloading?'取消下载':verify?'取消更新':job.phase==='install'?'安装中…':job.phase==='error'?'重试更新':'立即更新';
    meter.hidden=!busy;
    if(downloading&&job.total){
      const percent=Math.floor(100*job.bytes/job.total);
      const mb=n=>(n/1048576).toFixed(1);
      meter.value=percent;
      note.textContent='正在下载 '+percent+'% · '+mb(job.bytes)+' / '+mb(job.total)+' MB';
    }else{
      meter.removeAttribute('value');
      note.textContent=verify?'正在校验安装包…':downloading?'正在连接下载服务…':
        job.phase==='install'?'正在安装，完成后将自动重启指挥舱。':
        message||job.error||(job.phase==='cancelled'?'已取消下载，可重新更新。':idle());
    }
  };
}
function showReleaseJob(job){
  releaseJob=job;
  if(job?.build)releaseOffer=job.build;
  paintRelease();
  clearTimeout(releaseTimer);
  if(releaseBusy())releaseTimer=setTimeout(pollRelease,350);
}
async function pollRelease(){
  try{
    const job=await api.releaseProgress();
    if(job?.phase&&job.phase!=='idle'){showReleaseJob(job);return;}
  }catch{}
  if(releaseBusy())releaseTimer=setTimeout(pollRelease,1200);
}
async function downloadRelease(build){
  if(releasePending||!build||releaseJob?.phase==='install')return;
  if(releaseBusy()){
    try{await api.releaseCancel();}catch{}
    return;
  }
  releaseJob={phase:'download',build};paintRelease();
  try{
    const result=await api.releaseDownload(build);
    if(result?.phase){showReleaseJob(result);return;}
  }catch{}
  showReleaseJob({phase:'error',error:'无法开始更新，请重新检查。'});
}
function releaseSettingsRow(){
  const note=el('small',{'aria-live':'polite'});
  const check=btn('检查更新',()=>checkCommanderRelease(true));
  const download=btn('立即更新',()=>downloadRelease(releaseOffer),'primary');
  const actions=el('div',{class:'release-actions'},check,download);
  const row=el('div',{class:'setrow'},el('b',{text:'指挥舱更新'}),actions,note);
  const paint=releaseControls(note,check,download,()=>releaseOffer?'发现新版 67.0.'+releaseOffer+' · 更新会关闭工作窗口并自动重启指挥舱，请先保存草稿。':'启动后和运行期间每 6 小时检查 GitHub 正式发布页。');
  releaseRow=message=>{
    check.textContent=releasePending?'检查中…':'检查更新';
    paint(message);
  };
  releaseRow();
  return row;
}
async function checkCommanderRelease(manual=false){
  if(!api.releaseCheck||releaseBusy())return;
  if(!releasePending){
    releasePending=Promise.resolve().then(()=>api.releaseCheck()).catch(()=>null);
    releaseJob=null;paintRelease();
  }
  const request=releasePending;
  const info=await request;
  if(request===releasePending)releasePending=null;
  if(!Number.isSafeInteger(info?.latest)||!Number.isSafeInteger(info?.current)){
    paintRelease(manual?(info?.error||'检查失败，请稍后重试。'):'');
    return;
  }
  releaseOffer=info.latest>info.current?info.latest:0;
  releaseRow?.(releaseOffer?'':'已是最新版本');
  const banner=document.getElementById('releaseBanner');
  if(!releaseOffer||store.get('cmd:skipRelease',0)===releaseOffer){banner?.remove();releaseBannerRow=null;return;}
  if(banner?.dataset.build===String(releaseOffer)){releaseBannerRow?.();return;}
  banner?.remove();
  const build=releaseOffer;
  const label='出海指挥舱 67.0.'+build+' 已发布';
  const note=el('small');
  const skip=btn('跳过此版本',()=>{store.set('cmd:skipRelease',build);box.remove();releaseBannerRow=null;});
  const update=btn('立即更新',()=>downloadRelease(build),'primary');
  const box=el('div',{id:'releaseBanner',role:'status','data-build':build},
    el('span',{class:'release-icon',text:'↑','aria-hidden':'true'}),
    el('div',{class:'release-info'},el('b',{text:label}),note),skip,update);
  releaseBannerRow=releaseControls(note,skip,update,()=>'当前版本 67.0.'+info.current+' · 更新会关闭工作窗口并自动重启指挥舱，请先保存草稿。');
  releaseBannerRow();
  document.querySelector('#home .home-in')?.prepend(box);
  if(!manual&&document.getElementById('modalRoot')?.hidden)status(label+'，可在首页更新。','ok');
}
let releaseNoticeBusy=false;
async function showUpdateNotes(){
  if(releaseNoticeBusy||!api.releaseNotes)return;
  if(!S||S.locked||modalResolve||document.hidden){setTimeout(showUpdateNotes,1500);return;}
  releaseNoticeBusy=true;
  try{
    const build=await api.releaseNotes();
    if(!/^[1-9]\d*$/.test(String(build)))return;
    if(S.locked||modalResolve||document.hidden){setTimeout(showUpdateNotes,1500);return;}
    if(store.get('cmd:seenUpdate',0)!==Number(build)){
      const notes=el('div',{class:'release-notes'},...UPDATE_NOTES.map(line=>el('p',{text:line})));
      openModal('已更新至 67.0.'+build,notes,[btn('知道了',()=>closeModal(null),'primary')]);
      store.set('cmd:seenUpdate',Number(build));
    }
    await api.releaseNotes(build);
  }catch{}finally{releaseNoticeBusy=false;}
}
setTimeout(showUpdateNotes,1800);
setTimeout(()=>{if(!releaseJob)pollRelease();},800);
setTimeout(()=>checkCommanderRelease(),15000);
setInterval(()=>checkCommanderRelease(),6*60*60*1000);
