const fs=require('fs'),path=require('path');
module.exports=ui=>{
 const file=path.join(ui,'app.js');
 let s=fs.readFileSync(file,'utf8');
 if(s.includes('function addSignalDesktop()'))return;
 function swap(a,b){if(!s.includes(a))throw Error('Signal desktop UI anchor '+a);s=s.replace(a,()=>b);}
 swap("host.classList.toggle('busy', showing);",`host.classList.toggle('busy', showing);
  host.classList.toggle('signal-embedded',showing && curType==='signalDesktop');`);
 fs.appendFileSync(path.join(ui,'app.css'),'\nbody .host.signal-embedded{margin:8px 10px 10px 8px;border-radius:18px;min-width:0;min-height:0}\n');
 swap('const KIND = {',`const KIND = {
  signalDesktop:{c:'#3478ef',c2:'#265fc6',soft:'rgba(52,120,239,.12)',label:'信号桌面端'},`);
 swap("if (type === 'signal' && !icon)","if ((type === 'signal'||type==='signalDesktop') && !icon)");
 swap("['chrome','ads','bit','signal'].map(type","['chrome','ads','bit','signal','signalDesktop'].map(type");
 swap("const sub = w.type === 'chrome'",`const sub = w.type==='signalDesktop'
    ? [el('span',{class:'pill local',text:'桌面端'}),w.note?el('span',{class:'note',text:w.note}):null]
    : w.type === 'chrome'`);
 swap("missing.length ? el('p', { class: 'choices-hint'",`choice('signalDesktop','S','信号桌面端','使用本机官方 Signal，可选网页端已有账号或扫码新增。','与网页端共用账号','local',true,'signalDesktop'),
    missing.length ? el('p', { class: 'choices-hint'`);
 swap("choiceButtons(v => v === 'chrome'","choiceButtons(v => v === 'signalDesktop' ? addSignalDesktop() : v === 'chrome'");
 swap("if (v === 'chrome') newChrome();","if(v==='signalDesktop')await addSignalDesktop();else if (v === 'chrome') newChrome();");
 swap("async function addMenu() {",`async function addSignalDesktop(){
   try{
     const model=await api.sdList();
     if(!model)return status('Signal 账号管理暂时无法连接，请稍后重试。','warn');
     if(!model.installed)return status('未找到 Signal.exe。已安装的话，请先打开一次官方 Signal，再回来添加。','warn');
     const box=el('div',{class:'choices'});
     function option(title,sub,key){
       return paint(el('button',{class:'choice is-add',type:'button',onclick:()=>closeModal(key)},
         flag('signalDesktop',title,'closed',0),el('span',{},el('b',{text:title}),el('small',{text:sub}))), 'signalDesktop');
     }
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
     box.append(option('扫码添加新账号','同时加入信号网页端的账号管理。','new'));
     const choice=await openModal('信号桌面端',box,[btn('取消',()=>closeModal(null))],true);
     if(choice)await api.sdAdd(choice==='new'?'':choice);
   }catch(e){status(e.message||'信号账号面板暂不可用。','warn');}
 }
 async function addMenu() {`);
 swap('const id = await ctxMenu(items);\n  if (id === \'open\') openOrSelect(w);',`const desktop=w.type==='signalDesktop';
  const menu=desktop?items.filter(i=>!['data','repairInput'].includes(i.id)):items;
  if(desktop)menu.splice(1,0,{id:'sdShortcut',icon:I.go,label:'添加桌面快捷方式（直接打开官方 Signal 这个账号）'});
  if(desktop&&open){
    const at=menu.findIndex(i=>i.id==='close');
    menu.splice(at,1,{id:'sdReload',icon:I.gear,label:'重新载入补丁'},{id:'sdRelease',icon:I.go,label:'释放成独立窗口'},{id:'sdHide',icon:I.close,label:'关闭桌面视图，保留网页端'});
  }
  if(desktop){
    const index=menu.findIndex(i=>i.id==='notifications');
    menu.splice(index,1,{id:'notifications',icon:I.gear,label:w.muted?'显示指挥舱未读提醒':'隐藏指挥舱未读提醒'},
      {id:'autoLaunch',icon:I.gear,label:'随指挥舱启动',checked:!!S.autoLaunch?.[w.key]},
      {id:'sdAccounts',icon:I.gear,label:'信号账号管理…'});
  }
  const id=await ctxMenu(menu);
  if(desktop&&id==='sdAccounts')return signalSettings();
  if(desktop&&id==='sdShortcut')return api.sdAction(w.key,'shortcut');
  if(desktop&&['sdReload','sdRelease','sdHide','remove'].includes(id)){
    if(id==='remove'&&!await openModal('从列表移除',[el('p',{text:'仅移除桌面入口，网页端账号和聊天资料保留。'})],[btn('取消',()=>closeModal(false)),btn('移除',()=>closeModal(true),'primary')]))return;
    if(id==='sdRelease'&&!await openModal('释放成独立窗口',[el('p',{text:'独立窗口不再提供指挥舱的翻译和中文拦截。网页桥仍可用。'})],[btn('取消',()=>closeModal(false)),btn('释放',()=>closeModal(true),'primary')]))return;
    return api.sdAction(w.key,({sdReload:'reload',sdRelease:'release',sdHide:'hide',remove:'remove'})[id]);
  }
  if (id === 'open') openOrSelect(w);`);
 swap("el('b', { text:'Signal' })","el('b', { text:'信号网页端' })");
 fs.writeFileSync(file,s);
};
