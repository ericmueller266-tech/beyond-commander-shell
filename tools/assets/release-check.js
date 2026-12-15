let releasePending,releaseOffer,releaseRow;
async function downloadRelease(build){
  try{if(await api.releaseDownload(build))return;}catch{}
  status('无法打开下载链接，请重新检查更新。','warn');
}
function releaseSettingsRow(){
  const note=el('small',{'aria-live':'polite'});
  const check=btn('检查更新',()=>checkCommanderRelease(true));
  const download=btn('下载新版',()=>downloadRelease(releaseOffer),'primary');
  const actions=el('div',{class:'release-actions'},check,download);
  releaseRow=message=>{
    check.disabled=!!releasePending;
    check.textContent=releasePending?'检查中…':'检查更新';
    download.hidden=!releaseOffer;
    download.style.display=releaseOffer?'':'none';
    note.textContent=message||(releaseOffer?'发现新版 67.0.'+releaseOffer:'启动后和运行期间每 6 小时检查 GitHub 正式发布页。');
  };
  releaseRow();
  return el('div',{class:'setrow'},el('b',{text:'指挥舱更新'}),actions,note);
}
async function checkCommanderRelease(manual=false){
  if(!api.releaseCheck)return;
  if(!releasePending){
    releasePending=Promise.resolve().then(()=>api.releaseCheck()).catch(()=>null);
    releaseRow?.();
  }
  const request=releasePending;
  const info=await request;
  if(request===releasePending)releasePending=null;
  if(!Number.isSafeInteger(info?.latest)||!Number.isSafeInteger(info?.current)){
    releaseRow?.(manual?(info?.error||'检查失败，请稍后重试。'):'');
    return;
  }
  releaseOffer=info.latest>info.current?info.latest:0;
  releaseRow?.(releaseOffer?'':'已是最新版本');
  const banner=document.getElementById('releaseBanner');
  if(!releaseOffer||store.get('cmd:skipRelease',0)===releaseOffer){banner?.remove();return;}
  if(banner?.dataset.build===String(releaseOffer))return;
  banner?.remove();
  const build=releaseOffer;
  const label='出海指挥舱 67.0.'+build+' 已发布';
  const box=el('div',{id:'releaseBanner',role:'status','data-build':build},
    el('span',{class:'release-icon',text:'↑','aria-hidden':'true'}),
    el('div',{class:'release-info'},el('b',{text:label}),el('small',{text:'当前版本 67.0.'+info.current+' · 下载后可自行选择安装时间'})),
    btn('跳过此版本',()=>{store.set('cmd:skipRelease',build);box.remove();}),
    btn('下载新版',()=>downloadRelease(build),'primary'));
  document.querySelector('#home .home-in')?.prepend(box);
  if(!manual&&document.getElementById('modalRoot')?.hidden)status(label+'，可在首页下载。','ok');
}
setTimeout(()=>checkCommanderRelease(),15000);
setInterval(()=>checkCommanderRelease(),6*60*60*1000);
