function phoneShotIconPath() {
  return 'M16.6 2C16.3 4.3 14.7 5.7 12.4 6C12.7 3.9 14.1 2.5 16.6 2ZM20 9C16.4 11.2 17 15.3 20.4 16.8C19 20 17.5 22 15.7 22C14.4 22 13.7 21.1 12 21.1S9.7 22 8.5 22C6.2 22 3.3 16.9 3.3 12.9C3.3 9.3 5.5 7 8.5 7C10 7 11.1 8 12.2 8S14.9 7 16.3 7C17.8 7 19.1 7.7 20 9Z';
}

// 原图和预览仅在本地处理。提交前重新核对目标，绝不触发发送。
function openPhoneShot(insert, initialFile) {
  const shotOptions = {
    mode: 'cover',          // 'cover' | 'prepend' | 'transparent'
    bgColor: '#ffffff',
    theme: 'dark',          // 'dark' | 'light'
    barHeight: 132,
    time: '9:41',
    carrierEnabled: false,
    carrierText: 'T-Mobile',
    location: 'solid',      // 'none' | 'solid' | 'outline'
    focus: 'none',          // 'none' | 'dnd'
    vpn: false,
    alarm: false,
    bluetooth: false,
    dynamicIsland: true,
    simMode: 'single',      // 'single' | 'dual'
    signal1: 4,
    signal2: 3,
    netType: 'wifi',        // 'wifi' | '5G' | '5G+' | 'LTE' | '4G' | 'none'
    wifiStrength: 3,
    battery: 78,
    batteryStyle: 'inside', // 'inside' | 'classic' | 'outside'
    charging: false,
    lowPower: false,
    homeBar: true,
  };
// #include core/phone-shot/canvas.js

// #include core/phone-shot/status-icons.js

// #include core/phone-shot/network.js

// #include core/phone-shot/battery.js
  if(document.querySelector('[data-phone-shot]'))return;
  const dialog=document.createElement('dialog');
  dialog.dataset.phoneShot='';dialog.dataset.trOwned='1';
  dialog.style.cssText='position:fixed;margin:auto;width:min(700px,94vw);max-height:90vh;padding:0;border:0;border-radius:20px;background:transparent;box-shadow:0 20px 80px #00143355;color-scheme:light dark';
  const host=document.createElement('div');dialog.append(host);
  const root=host.attachShadow({mode:'closed'});
  const add=(tag,parent,text)=>{
    const n=document.createElement(tag);
    if(text)n.textContent=text;
    parent.append(n);return n;
  };
  add('style',root,`
    *{box-sizing:border-box}main{background:light-dark(#fff,#111e33);color:light-dark(#152644,#eaf4ff);font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;padding:20px}
    header,footer,label{display:flex;align-items:center;justify-content:space-between;gap:10px}
    header{font-size:18px;font-weight:650}button,input,select{font:inherit;color:inherit;accent-color:#266af5}
    button,select,input:not([type=checkbox]){border:1px solid #8da5c74d;background:#819fcd16;border-radius:10px;padding:7px 10px}
    button{cursor:pointer}button:hover{border-color:#4685fa}button:disabled{opacity:.45;cursor:default}
    select,input:not([type=checkbox]){width:53%;min-width:0}option{background:Canvas;color:CanvasText}
    section{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin:16px 0}aside{display:flex;flex-direction:column;gap:12px}
    article{display:grid;place-items:center;background:#789acc14;border:1px dashed #7698cf80;border-radius:14px;min-height:160px;align-self:start;height:min(440px,55vh);overflow:hidden}
    canvas{max-width:100%;max-height:min(438px,54vh)}summary{cursor:pointer;color:light-dark(#185acb,#8fc1ff)}details label{margin-top:10px}
    small{font-size:12px;opacity:.8}footer button{background:#1764e8;color:white;font-weight:600;min-width:112px}
    @media(max-width:580px){section{grid-template-columns:1fr}article{height:25vh}canvas{max-height:24vh}}
  `);
  const main=add('main',root),head=add('header',main,'手机截屏');
  const close=add('button',head,'关闭');
  const grid=add('section',main),view=add('article',grid),empty=add('button',view,'＋ 选择图片');
  const preview=add('canvas',view);preview.hidden=true;
  const form=add('aside',grid),pick=add('button',form,'选择本机图片');
  const file=add('input',form);file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;
  const foot=add('footer',main),hint=add('small',foot,'仅插入当前聊天，确认后再发送。'),ok=add('button',foot,'插入聊天框');
  let image,ticket=0;
  ok.disabled=true;
  dialog.setAttribute('aria-label','手机截屏');
  dialog.addEventListener('close',()=>{ticket++;image?.close();dialog.remove();});
  close.onclick=()=>dialog.close();
  pick.onclick=empty.onclick=()=>file.click();
  function render(){if(image)composeToCanvas(preview,image);}
  const controls={};
  function field(key,label,values,container=form){
    const row=add('label',container,label),node=controls[key]=add(Array.isArray(values)?'select':'input',row);
    if(Array.isArray(values))for(const entry of values){const [v,name]=Array.isArray(entry)?entry:[entry,entry];add('option',node,name).value=v;}
    else if(typeof values==='string')node.type=values;
    else{node.type='number';node.min=values.min;node.max=values.max;}
    if(node.type==='checkbox')node.checked=shotOptions[key];else node.value=shotOptions[key];
    node.oninput=()=>{
      if(!node.validity.valid||node.value===''&&node.type!=='text')return;
      shotOptions[key]=node.type==='checkbox'?node.checked:node.type==='number'?node.valueAsNumber:node.value;
      render();
    };
    return node;
  }
  const now=new Date();shotOptions.time=String(now.getHours()%12||12).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  field('mode','合成方式',[['cover','覆盖顶部'],['prepend','上方拼接'],['transparent','透明叠加']]);
  field('time','显示时间','time');
  field('netType','网络',[['wifi','Wi-Fi'],'5G','5G+','5G UC','5G UW','LTE','4G',['none','隐藏']]);
  field('dynamicIsland','灵动岛','checkbox');
  const more=add('details',form);add('summary',more,'高级设置');
  field('battery','电量 %',{min:0,max:100},more);
  field('bgColor','背景颜色','color',more);
  field('theme','图标颜色',[['light','白色'],['dark','黑色']],more);
  field('barHeight','状态栏高度',{min:80,max:240},more);
  field('signal1','信号格数',{min:0,max:4},more);
  field('wifiStrength','Wi-Fi 格数',{min:0,max:3},more);
  field('batteryStyle','电池样式',[['inside','内显'],['outside','外显'],['classic','经典']],more);
  field('location','定位',[['solid','实心'],['outline','空心'],['none','隐藏']],more);
  field('focus','专注模式',[['none','关闭'],['dnd','勿扰']],more);
  field('simMode','SIM 卡',[['single','单卡'],['dual','双卡']],more);
  field('signal2','副卡信号',{min:0,max:4},more);
  for(const [key,label] of Object.entries({charging:'充电',lowPower:'低电量',vpn:'VPN',bluetooth:'蓝牙',alarm:'闹钟',homeBar:'底部横条',carrierEnabled:'用运营商替代时间'}))field(key,label,'checkbox',more);
  field('carrierText','运营商','text',more).maxLength=30;
  file.onchange=()=>{const source=file.files[0];file.value='';void load(source);};
  async function load(source){
    if(!source)return;
    const mark=++ticket;
    ok.disabled=true;
    try{
      if(source.size>25000000||!['image/png','image/jpeg','image/webp'].includes(source.type))throw Error();
      const bitmap=await createImageBitmap(source);
      if(mark!==ticket||bitmap.width*bitmap.height>24000000||bitmap.width>12000||bitmap.height>12000){bitmap.close();throw Error();}
      image?.close();image=bitmap;
      const sample=sampleTopColor(image);
      shotOptions.bgColor=controls.bgColor.value=sample.hex;
      shotOptions.theme=controls.theme.value=sample.theme;
      render();empty.hidden=true;preview.hidden=false;pick.textContent='更换图片';ok.disabled=false;
      hint.textContent='仅插入当前聊天，确认后再发送。';
    }catch{if(mark===ticket)hint.textContent='请选择较小的 PNG、JPG 或 WebP 图片。';}
  }
  ok.onclick=async e=>{
    if(!e.isTrusted||!image||ok.disabled)return;
    if(Object.values(controls).some(n=>!n.validity.valid||(!n.value&&n.type!=='text'))){more.open=true;hint.textContent='请检查时间和高级设置中的数值。';return;}
    const mark=ticket;
    ok.disabled=pick.disabled=true;
    try{
      const blob=await new Promise(resolve=>preview.toBlob(resolve,'image/png'));
      if(!dialog.open||mark!==ticket)return;
      if(!blob||blob.size>25000000)throw Error('生成的图片太大，请更换原图。');
      await insert(new File([blob],'手机截屏.png',{type:'image/png'}));
      dialog.close();
    }catch(error){hint.textContent=error.message||'插入失败，请重新选择会话。';}
    finally{ok.disabled=pick.disabled=false;}
  };
  document.body.append(dialog);dialog.showModal();
  if(initialFile){pick.hidden=true;void load(initialFile);}
}
