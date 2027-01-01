// #update-notes
function displayReleaseVersion(build){
  return Number(build)>=600?'v1.0.'+(Number(build)-600):'67.0.'+build;
}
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
    action.textContent=downloading?'取消下载':verify?'取消更新':job.phase==='install'?'安装中…':job.phase==='ready'?'现在安装':job.phase==='error'?'重试更新':'立即更新';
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
        job.phase==='ready'?'安装包已保存，点「现在安装」会关闭指挥舱并更新。':message||job.error||(job.phase==='cancelled'?'已取消下载，可重新更新。':idle());
    }
  };
}
let askedBuild=0;
async function askInstall(build){
  if(releaseJob?.phase!=='ready'||releaseJob.build!==build||askedBuild===build)return;
  const panel=document.querySelector('.set-panel .release-actions');
  if(panel?.getClientRects().length&&dialogs.owner&&!currentWorkspace()?.locked&&!document.hidden){
    askedBuild=build;
    const later=btn('稍后安装',()=>prompt.remove());
    const prompt=el('div',{class:'release-confirm',role:'status'},el('span',{text:'下载已完成，是否现在安装？'}),later);
    panel.parentElement.querySelector('.release-confirm')?.remove();
    panel.parentElement.append(prompt);return;
  }
  if(document.hidden||currentWorkspace()?.locked||dialogs.owner){setTimeout(()=>askInstall(build),1200);return;}
  askedBuild=build;
  const answer=await openModal('新版已下载，是否现在安装？',el('p',{text:displayReleaseVersion(build)+' 已通过校验。请先保存草稿。现在安装会先关闭指挥舱，再开始更新。选择稍后可保留安装包。'}),
    [btn('稍后安装',()=>closeModal(false)),btn('现在安装',()=>closeModal(true),'primary')]);
  if(answer&&releaseJob?.phase==='ready'&&releaseJob.build===build)await downloadRelease(build);
}
function showReleaseJob(job){
  const completed=['download','verify'].includes(releaseJob?.phase);
  releaseJob=job;
  if(job.phase!=='ready')document.querySelector('.release-confirm')?.remove();
  if(job.phase==='ready'&&completed){askedBuild=0;void askInstall(job.build);}
  if(job?.build)releaseOffer=job.build;
  paintRelease();
  clearTimeout(releaseTimer);
  if(releaseBusy())releaseTimer=setTimeout(pollRelease,350);
}
// 启动时的进度查询可能晚于一次新版本检查或用户点击。过期回执不能换掉安装目标。
let releaseEpoch=0;
async function pollRelease(){
  const epoch=releaseEpoch;
  try{
    const job=await api.releaseProgress();
    if(epoch!==releaseEpoch){
      // 版本检查先返回时，宿主仍可能在下载。重新询问当前进度，不能用过期响应恢复旧任务。
      if(!releaseBusy()&&['download','verify','install'].includes(job?.phase))return pollRelease();
      return;
    }
    // 首次进度请求也可能晚于手动检查才发出。仍可恢复同一版已校验的安装包。
    if(job?.phase==='ready'&&!releaseBusy()&&releaseOffer!==undefined&&job.build!==releaseOffer)return;
    if(job?.phase&&job.phase!=='idle'){showReleaseJob(job);return;}
  }catch{}
  if(epoch===releaseEpoch&&releaseBusy())releaseTimer=setTimeout(pollRelease,1200);
}
async function downloadRelease(build){
  if(releasePending||!build||releaseJob?.phase==='install')return;
  if(releaseBusy()){
    try{await api.releaseCancel();}catch{}
    return;
  }
  ++releaseEpoch;
  if(releaseJob?.phase==='ready'&&releaseJob.build===build){
    releaseJob={phase:'install',build};paintRelease();
    try{showReleaseJob(await api.releaseInstall(build));}catch{showReleaseJob({phase:'error',error:'安装未启动，安装包已保存。'});}
    return;
  }
  releaseJob={phase:'download',build};paintRelease();
  try{
    const result=await api.releaseDownload(build);
    if(result?.phase){showReleaseJob(result);return;}
  }catch{}
  showReleaseJob({phase:'error',error:'无法开始更新，请重新检查。'});
}
function manualReleaseLinks(){
  const result=el('span',{role:'status'});
  const fallback=el('input',{readonly:true,hidden:true,'aria-label':'最新版安装包下载地址'});
  let latest=0;
  async function manual(copy){
    const turn=++latest;
    result.textContent='';
    fallback.hidden=true;
    let url;
    try{
      if(copy)url=await api.releaseLink();
      if(turn!==latest)return;
      const ok=copy ? url && await api.copyText(url) : await api.releaseBrowser();
      if(ok && turn===latest){
        result.textContent=copy?'已复制下载链接':'已请求用默认浏览器下载';
        return;
      }
    }catch{}
    if(turn!==latest)return;
    result.textContent=copy ? (url?'请手动复制下方链接':'无法获取链接，请用浏览器下载') : '未能打开浏览器，请复制链接';
    if(copy && url){
      fallback.value=url;
      fallback.hidden=false;
      fallback.select();
    }
  }
  const link=(text,copy)=>el('button',{type:'button',text,onclick:()=>manual(copy)});
  return el('div',{class:'release-links'},link('浏览器下载',false),link('复制链接',true),result,fallback);
}
function releaseSettingsRow(){
  const note=el('small',{'aria-live':'polite'});
  const check=btn('检查更新',()=>checkCommanderRelease(true));
  const download=btn('立即更新',()=>downloadRelease(releaseOffer),'primary');
  const actions=el('div',{class:'release-actions'},check,download);
  const row=el('div',{class:'setrow'},el('b',{text:'指挥舱更新'}),actions,note,manualReleaseLinks());
  const paint=releaseControls(note,check,download,()=>releaseOffer?'发现新版 '+displayReleaseVersion(releaseOffer)+' · 更新会关闭工作窗口并自动重启指挥舱，请先保存草稿。':'启动后和运行期间每 6 小时检查 GitHub 正式发布页。');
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
    // 定时检查可能紧跟安装失败，保留同一版本的错误和重试入口，直到手动检查或版本变更。
    if(releaseJob?.phase!=='ready'&&(manual||releaseJob?.phase!=='error'))releaseJob=null;
    paintRelease();
  }
  const request=releasePending;
  const info=await request;
  if(request===releasePending)releasePending=null;
  // 等待检查时若已接手宿主的下载，继续跟踪它，不能中断已有轮询。
  if(releaseBusy()){paintRelease();return;}
  if(!Number.isSafeInteger(info?.latest)||!Number.isSafeInteger(info?.current)){
    paintRelease(manual?(info?.error||'检查失败，请稍后重试。'):'');
    return;
  }
  const offer=info.latest>info.current?info.latest:0;
  if(releaseJob?.phase==='error'&&offer!==releaseOffer)releaseJob=null;
  ++releaseEpoch;
  releaseOffer=offer;
  if(releaseJob?.phase==='ready'&&releaseOffer!==releaseJob.build){
    releaseJob=null;
    document.querySelector('.release-confirm')?.remove();
  }
  releaseRow?.(releaseOffer?'':'已是最新版本');
  const banner=document.getElementById('releaseBanner');
  if(!releaseOffer||store.get('cmd:skipRelease',0)===releaseOffer){banner?.remove();releaseBannerRow=null;return;}
  if(banner?.dataset.build===String(releaseOffer)){releaseBannerRow?.();return;}
  banner?.remove();
  const build=releaseOffer;
  const label='出海指挥舱 '+displayReleaseVersion(build)+' 已发布';
  const note=el('small');
  const skip=btn('跳过此版本',()=>{store.set('cmd:skipRelease',build);box.remove();releaseBannerRow=null;});
  const update=btn('立即更新',()=>downloadRelease(build),'primary');
  const box=el('div',{id:'releaseBanner',role:'status','data-build':build},
    el('span',{class:'release-icon',text:'↑','aria-hidden':'true'}),
    el('div',{class:'release-info'},el('b',{text:label}),note),skip,update);
  releaseBannerRow=releaseControls(note,skip,update,()=>'当前版本 '+displayReleaseVersion(info.current)+' · 更新会关闭工作窗口并自动重启指挥舱，请先保存草稿。');
  releaseBannerRow();
  document.querySelector('#home .home-in')?.prepend(box);
  if(!manual&&document.getElementById('modalRoot')?.hidden)status(label+'，可在首页更新。','ok');
}
let releaseNoticeBusy=false;
async function showUpdateNotes(){
  if(releaseNoticeBusy||!api.releaseNotes)return;
  if(!currentWorkspace()||currentWorkspace().locked||dialogs.owner||document.hidden){setTimeout(showUpdateNotes,1500);return;}
  releaseNoticeBusy=true;
  try{
    const build=await api.releaseNotes();
    if(!/^[1-9]\d*$/.test(String(build)))return;
    if(currentWorkspace().locked||dialogs.owner||document.hidden){setTimeout(showUpdateNotes,1500);return;}
    if(store.get('cmd:seenUpdate',0)!==Number(build)){
      const notes=el('div',{class:'release-notes'},...UPDATE_NOTES.map(line=>el('p',{text:line})));
      openModal('已更新至 '+displayReleaseVersion(build),notes,[btn('知道了',()=>closeModal(null),'primary')]);
      store.set('cmd:seenUpdate',Number(build));
    }
    await api.releaseNotes(build);
  }catch{}finally{releaseNoticeBusy=false;}
}
setTimeout(showUpdateNotes,1800);
setTimeout(()=>{if(!releaseJob)pollRelease();},800);
setTimeout(()=>checkCommanderRelease(),15000);
setInterval(()=>checkCommanderRelease(),6*60*60*1000);
