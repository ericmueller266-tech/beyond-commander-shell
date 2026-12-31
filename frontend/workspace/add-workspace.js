// 网页端和桌面端共用本机账号清单，创建分身前必须先选定账号。
async function addSignalDesktop(web=false){
   try{
     function option(title,sub,key){
       return paint(el('button',{class:'choice is-add',type:'button',onclick:()=>closeModal(key)},
         flag(web?'signal':'signalDesktop',title,'closed',0),el('span',{},el('b',{text:title}),el('small',{text:sub}))), 'signalDesktop');
     }
     if(web){
       const action=await openModal('信号网页端',el('div',{class:'choices'},
         option('添加已有','从本机默认目录、多开目录和已管理账号中选择。','existing'),
         option('新建并扫码','创建独立 Chrome 分身，用手机扫码登录。','new')),[btn('取消',()=>closeModal(null))],true);
       if(!action)return;
       if(action==='new')return await newChrome('signalWeb','');
     }
     const model=await api.sdList();
     if(!model)return status('Signal 账号管理暂时无法连接，请稍后重试。','warn');
     if(!model.installed)return status('未找到 Signal.exe。已安装的话，请先打开一次官方 Signal，再回来添加。','warn');
     const box=el('div',{class:'choices'});
     for(const a of model.accounts)box.append(option(a.note||a.name,(a.note?a.name+' · ':'')+(a.running?'正在运行':'使用已有资料'),a.key));
     // 其他方式多开的 Signal：资料留在原文件夹，接进来后桌面端、网页端都能用（BT_IMPORT_ACCOUNT_V1）
     if(model.external?.length){
       box.append(el('p',{class:'choices-hint',text:'电脑上其他方式多开的 Signal：接进来后资料仍在原文件夹，不用重新登录，网页端也能用。'}));
       for(const x of model.external){
         const folder=x.dataDir.split(String.fromCharCode(92)).join('/').split('/').filter(Boolean).pop()||x.dataDir;
         const title=x.isDefault?'默认的 Signal':(x.source.startsWith('shortcut:')?x.source.slice(9):folder);
         const sub=x.dataDir+(x.running?' · 正在运行，导入时会请求正常关闭这个窗口':'');
         box.append(option(title,sub,'import:'+x.dataDir));
       }
     }
     if(!web)box.append(option('扫码添加新账号','同时加入信号网页端的账号管理。','new'));
     if(web&&!box.childElementCount)return status('未发现已有账号，请选择新建并扫码。','info');
     const choice=await openModal(web?'添加已有信号账号':'信号桌面端',box,[btn('取消',()=>closeModal(null))],true);
     if(choice)await (web?newChrome('signalWeb',choice):api.sdAdd(choice==='new'?'':choice));
   }catch(e){status(e.message||'信号账号面板暂不可用。','warn');}
 }
 async function addMenu() {
  const box = el('div', { class: 'choices add-grid' }, choiceButtons(x => closeModal(x)));
  const rel0 = relevance(currentWorkspace());
  if (!rel0.ads || !rel0.bit) {
    // 还有没检测到的：弹窗先打开，后台再查一次；新装的检测到了就直接把选项补进这个弹窗
    api.detectInstalled().then(async () => {
      const fresh = await api.state(); if (fresh) render(fresh);
      const rel1 = relevance(currentWorkspace());
      if (box.isConnected && (rel1.ads !== rel0.ads || rel1.bit !== rel0.bit)) box.replaceChildren(...choiceButtons(x => closeModal(x)));
    }).catch(() => {});
  }
  const v = await openModal('添加窗口', box, [btn('取消', () => closeModal(null))], true);
  if(v?.startsWith('site:'))await newChrome(v.slice(5));else if(v==='signalWeb')await addSignalDesktop(true);else if(v==='signalDesktop')await addSignalDesktop();else if (v === 'chrome') newChrome(); else if (v === 'adsNew') newAds(); else if (v === 'ads') addAds(); else if (v === 'bitNew') newBit(); else if (v === 'bit') addBit();
}
const CHROME_MODE_HELP = '兼容模式：指挥舱不再自动给这个分身加载翻译补丁，登录资料照常保留。需要翻译、中文拦截和客户跟进时，要在 Chrome 里手动装一次翻译补丁；跨窗口的客户跟进同步和顶栏联动只有“全套补丁”模式才有。一般用不到这个模式，只在网页和补丁有冲突时临时用。';
async function setupChromePatch(key) {
  const v = await openModal('手动装翻译补丁', [
    el('p', { text: '打开这个分身，在地址栏输入 chrome://extensions。如果“出海指挥舱 翻译补丁”已经启用，直接回到聊天页面就行。' }),
    el('p', { text: '第一次装：打开右上角的“开发者模式”，点“加载已解压的扩展程序”，粘贴下面按钮复制的文件夹位置。装好后刷新聊天页面。' })
  ], [btn('完成', () => closeModal(null)), btn('复制补丁文件夹位置', () => closeModal('copy'), 'primary')]);
  if (v === 'copy') {
    const result = await api.copyPatchFolder(key);
    if (result?.copied) status(result.requested ? '已复制补丁文件夹位置，并在这个分身里打开了扩展管理页。' : '已复制补丁文件夹位置。打开这个分身，在地址栏输入 chrome://extensions。', 'ok');
  }
}
async function numberedChrome(prefix) {
  const name=field('名称前缀',prefix || '工作窗口'), start=field('起始编号','01'), amount=field('创建数量','3');
  for(const f of [start,amount]) f.input.inputMode='numeric';
  const group=el('select',{'aria-label':'放入分组'},el('option',{value:'',text:'默认分组'}),
    ...(currentWorkspace().groups||[]).map(g=>el('option',{value:g.id,text:g.name})));
  const summary=el('div',{class:'workspace-preview','aria-live':'polite'});
  const existing=new Set(currentWorkspace().workspaces.filter(w=>w.type==='chrome').map(w=>w.name.toLowerCase()));
  const create=btn('批量创建',()=>{const names=preview();if(names.length)closeModal(names);},'primary');
  function preview(){
    const stem=name.input.value.trim(), first=start.input.value.trim(), count=amount.input.value.trim();
    create.disabled=true;create.textContent='批量创建';
    const invalid=message=>{summary.replaceChildren(el('span',{class:'err',text:message}));return [];};
    if(!stem)return invalid('请填写名称前缀');
    if(!/^\d{1,8}$/.test(first))return invalid('起始编号请填 1 到 8 位数字，可以保留开头的 0');
    if(!/^\d{1,3}$/.test(count)||+count<1||+count>100)return invalid('每次可创建 1 到 100 个分身');
    const all=Array.from({length:+count},(_,i)=>stem+'-'+String(+first+i).padStart(first.length,'0'));
    const error=badName(all.at(-1));
    if(error)return invalid(error);
    const available=all.filter(value=>!existing.has(value.toLowerCase()));
    const skipped=all.filter(value=>existing.has(value.toLowerCase()));
    summary.replaceChildren(el('strong',{text:'将创建 '+available.length+' 个空白分身'}));
    if(available.length)summary.append(el('span',{text:available.length>4?available.slice(0,2).join('、')+' … '+available.at(-1):available.join('、')}));
    if(skipped.length)summary.append(el('span',{text:'同名跳过 '+skipped.length+' 个　'+skipped.slice(0,3).join('、')+(skipped.length>3?' …':'')}));
    create.disabled=!available.length;
    create.textContent='创建 '+available.length+' 个';
    return available;
  }
  for(const f of [name,start,amount]) f.input.addEventListener('input',preview);
  preview();
  const names=await openModal('批量新建 Chrome 分身',[name.node,
    el('div',{class:'workspace-numbers'},start.node,amount.node),summary,
    group.options.length>1 && el('label',{class:'field'},el('span',{text:'放入分组'}),group),
    el('p',{class:'hint',text:'每个分身单独保存资料。创建后从左侧按需打开，不会同时启动浏览器。'})],
    [btn('取消',()=>closeModal(null)),create]);
  if(!names)return;
  const result=await api.newChromeBatch(names,group.value);
  if(!result?.ok)return status(result?.error || '未能创建分身，请检查保存目录。','warn');
  if(result.skipped.length)return confirmBox('已创建 '+result.count+' 个分身',[
    el('p',{text:'以下名称未创建，请检查是否重名或目录不可写。'}),
    el('div',{class:'workspace-preview',text:result.skipped.join('、')})],'知道了');
  if(result.groupMissing)return status('已创建 '+result.count+' 个分身，原分组已移除。','warn');
  status('已创建 '+result.count+' 个分身，可从左侧打开。','ok');
}
async function newChrome(siteId='',account='') {
  if (!currentWorkspace()?.engines.chrome) return status('没检测到谷歌 Chrome。', 'warn');
  const site=siteId==='signalWeb'?'Signal':ADD_SITES.find(([id])=>id===siteId)?.[1]||'';
  let name=site;
  for(let i=2;name&&currentWorkspace().workspaces.some(w=>w.type==='chrome'&&w.name.toLowerCase()===name.toLowerCase());i++)name=site+' '+i;
  const n = field('分身名称', name, '比如：美国客户-01'), note = field('备注（可选）', '', '方便自己辨认'), pick = iconPicker('chrome',site);
  const err = el('div', { class: 'err' });
  const ok = () => {
    const v = n.input.value.trim(), msg = badName(v) || (currentWorkspace().workspaces.some(w => w.type === 'chrome' && w.name.toLowerCase() === v.toLowerCase()) ? `已经有叫「${v}」的分身了` : '');
    if (msg) { err.textContent = msg; n.input.focus(); return; }
    closeModal({ name: v, note: note.input.value.trim() });
  };
  for (const f of [n, note]) f.input.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.isComposing) ok(); });
  const r = await openModal('新建谷歌 Chrome 分身', [n.node, note.node, pick.node, err],
    [!siteId && btn('批量编号',()=>closeModal({batch:true}),'ghost'),btn('取消', () => closeModal(null)), btn('新建并打开', ok, 'primary')]);
  if(!r)return;
  if(r.batch)return numberedChrome(n.input.value.trim());
  const key='chrome:'+r.name.toLowerCase();
  const created=siteId==='signalWeb'?await api.sdWebAdd(account,r.name,r.note):await api.newChrome(r.name,r.note,siteId);
  if(created===true)await applyIcon([key],pick.get());
}
