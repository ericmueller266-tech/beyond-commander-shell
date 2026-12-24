function installSignalRail(fold,bar,el,openTerms){
  const view=document.getElementById('conversationView');
  const rail=el('nav',undefined,view);
  rail.id='bt-rail';
  rail.setAttribute('aria-label','出海指挥舱侧边栏');
  const brand=el('div',undefined,rail);
  brand.className='bt-rail-brand';
  const dock=el('aside',undefined,view);
  dock.id='bt-dock';
  dock.setAttribute('aria-label','翻译设置');
  const header=el('header',undefined,dock);
  el('strong','翻译设置',header);
  const close=el('button',undefined,header);
  close.type='button';
  close.setAttribute('aria-label','关闭翻译设置');
  btIcon('close',close);
  const body=el('div',undefined,dock);
  body.className='bt-dock-body';
  body.append(bar);
  bar.id='signalTranslationBar';
  close.onclick=()=>{fold.open=false;};
  const tool=(node,action,name,icon)=>{
    node.classList.add('bt-rail-btn');
    node.dataset.btAction=action;
    node.title=name;
    node.setAttribute('aria-label',name);
    node.replaceChildren();
    btIcon(icon,node);
    return node;
  };
  rail.append(fold);
  const summary=tool(fold.querySelector('summary'),'translate','翻译设置','globe');
  summary.setAttribute('aria-controls',dock.id);
  const sync=()=>{
    dock.hidden=bar.hidden=!fold.open;
    summary.setAttribute('aria-pressed',String(fold.open));
    const crm=view.querySelector('.followup-panel');
    if(fold.open&&crm)crm.hidden=true;
  };
  sync();
  fold.addEventListener('toggle',sync);
  // Retain the original buttons and their listeners, including the trusted
  // pointer sequence required to change Chinese protection.
  queueMicrotask(()=>{
    const controls=new Map([...bar.querySelectorAll('button')].map(n=>[n.textContent.trim(),n]));
    rail.append(tool(controls.get('回复与术语'),'replies','快捷回复','toolbox'));
    const crm=view.querySelector('.followup-open');
    rail.append(tool(crm,'crm','客户跟进','user'));
    crm.addEventListener('click',()=>{fold.open=false;});
    const panel=view.querySelector('.followup-panel');
    const paintCrm=()=>crm.setAttribute('aria-pressed',String(!panel.hidden));
    new MutationObserver(paintCrm).observe(panel,{attributes:true,attributeFilter:['hidden']});
    paintCrm();
    const media=document.getElementById('adultGifBtn');
    media.dataset.btAction='media';media.classList.add('bt-rail-btn');
    rail.append(media);
    const clock=document.getElementById('replyClockBtn');
    if(clock)rail.append(tool(clock,'replyClock','模拟正在输入','replyClock'));
    const terms=tool(el('button',undefined,rail),'tools','术语库','book');
    terms.type='button';terms.onclick=openTerms;
    el('div',undefined,rail).className='bt-rail-spacer';
    const safety=view.querySelector('.composer-safety'),shield=safety.querySelector('strong');
    rail.append(safety);
    const paint=()=>{
      const on=safety.dataset.state==='on';
      shield.className='bt-rail-btn';shield.dataset.btAction='han';
      shield.setAttribute('aria-label',on?'中文发送保护':'中文逐条确认');
      shield.setAttribute('aria-pressed',String(on));
      shield.querySelector('svg')?.remove();
      btIcon(on?'shield':'shieldOff',shield);
    };
    new MutationObserver(paint).observe(safety,{attributes:true,attributeFilter:['data-state']});
    paint();
    rail.append(tool(controls.get('翻译偏好'),'settings','翻译偏好','adjust'),
      tool(controls.get('气泡外观'),'appearance','气泡外观','type'));
    const collapse=tool(el('button',undefined,rail),'collapse','收起侧边栏','chevRight');
    collapse.type='button';
    collapse.onclick=()=>{
      const mini=rail.classList.toggle('collapsed');
      if(mini){fold.open=false;panel.hidden=true;}
      tool(collapse,'collapse',mini?'展开侧边栏':'收起侧边栏',mini?'chevLeft':'chevRight');
    };
    const first=bar.querySelector('label');
    if(first)first.before(el('h4','翻译通道'));
    const language=[...bar.querySelectorAll('label')].find(n=>n.textContent.startsWith('发送语言'));
    if(language)language.before(el('h4','发送'));
    const checkbox=bar.querySelector('.han-toggle');
    if(checkbox)bar.append(checkbox);
  });
}
