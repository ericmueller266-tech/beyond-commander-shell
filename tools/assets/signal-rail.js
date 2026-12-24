function installSignalRail(fold,bar,el,library){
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
  const title=el('strong','翻译设置',header);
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
  const labels={translate:'翻译',replies:'回复',crm:'客户',media:'18禁',replyClock:'输入',tools:'术语',settings:'偏好',appearance:'外观',collapse:'收起'};
  const summary=tool(fold.querySelector('summary'),'translate','翻译设置','globe');
  delete summary.dataset.btAction;
  fold.dataset.btAction='translate';
  fold.setAttribute('aria-label',labels.translate);
  summary.setAttribute('aria-controls',dock.id);
  const pane=el('section',undefined,body);
  pane.className='bt-reply-pane';
  let replies=false,replyButton;
  const sync=()=>{
    dock.hidden=!fold.open;
    bar.hidden=!fold.open||replies;
    pane.hidden=!fold.open||!replies;
    title.textContent=replies?'快捷回复':'翻译设置';
    dock.setAttribute('aria-label',title.textContent);
    close.setAttribute('aria-label','关闭'+title.textContent);
    replyButton?.setAttribute('aria-pressed',String(!pane.hidden));
    if(!fold.open)replies=false;
    summary.setAttribute('aria-pressed',String(!bar.hidden));
    const crm=view.querySelector('.followup-panel');
    if(fold.open&&crm)crm.hidden=true;
  };
  summary.addEventListener('click',e=>{
    if(replies){e.preventDefault();replies=false;sync();}
  });
  sync();
  fold.addEventListener('toggle',sync);
  // Retain the original buttons and their listeners, including the trusted
  // pointer sequence required to change Chinese protection.
  queueMicrotask(()=>{
    const controls=new Map([...bar.querySelectorAll('button')].map(n=>[n.textContent.trim(),n]));
    controls.get('回复与术语').remove();
    replyButton=tool(el('button',undefined,rail),'replies','快捷回复','toolbox');
    replyButton.type='button';
    replyButton.onclick=()=>{
      if(!pane.hidden){fold.open=false;sync();return;}
      replies=true;fold.open=true;sync();
      const context=library.context();
      drawReplyList({pane,focus:true,make:el,button,btIcon,replyRows:library.rows,
        manage:()=>library.open('phrases'),allowSend:false,state:{replyQuery:'',replySel:0},
        insertReply:async text=>{
          try{await library.insert(text,context);library.focus();}
          catch(error){toast(error.message,true);}
        }});
    };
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
    const terms=tool(el('button',undefined,rail),'tools','术语库','book');
    terms.type='button';terms.onclick=()=>library.open('terms');
    el('div',undefined,rail).className='bt-rail-spacer';
    const safety=view.querySelector('.composer-safety'),shield=safety.querySelector('strong');
    rail.append(safety);
    const paint=()=>{
      const on=safety.dataset.state==='on';
      shield.className='bt-rail-btn';shield.dataset.btAction='han';
      shield.setAttribute('aria-label',on?'中文发送保护':'中文逐条确认');
      shield.setAttribute('aria-pressed',String(on));
      shield.replaceChildren();
      shield.title=safety.title;
      el('span',on?'拦中文':'放中文',shield).className='bt-rail-label';
      btIcon(on?'shield':'shieldOff',shield);
    };
    new MutationObserver(paint).observe(safety,{attributes:true,attributeFilter:['data-state']});
    paint();
    rail.append(tool(controls.get('翻译偏好'),'settings','翻译偏好','adjust'),
      tool(controls.get('气泡外观'),'appearance','气泡外观','type'));
    const expand=el('button',undefined,rail);
    expand.type='button';expand.className='bt-rail-btn';expand.title='展开侧边栏';expand.setAttribute('aria-label',expand.title);btIcon('chevLeft',expand);
    const collapse=tool(el('button',undefined,rail),'collapse','收起侧边栏','chevRight');
    collapse.type='button';
    collapse.onclick=()=>{
      const mini=rail.classList.toggle('collapsed');
      if(mini){fold.open=false;panel.hidden=true;}
      expand.hidden=!mini;
    };
    expand.hidden=true;expand.onclick=collapse.onclick;
    const install=()=>{
      const timer=document.getElementById('replyClockBtn');
      terms.before(tool(timer,'replyClock','模拟正在输入','replyClock'));
      const button=(text,parent,onClick)=>{
        const b=el('button',text,parent);b.type='button';b.addEventListener('click',onClick);return b;
      };
      const railButton=(id,label,icon,click,title)=>tool(button('',rail,click),id,title,icon);
      for(const [id,label] of Object.entries(labels)){
        const node=rail.querySelector('[data-bt-action="'+id+'"]');
        el('span',label,id==='translate'?summary:node).className='bt-rail-label';
      }
      const local={
        async get(keys){return Object.fromEntries(keys.map(key=>[key,JSON.parse(localStorage.getItem(key))]));},
        async set(items){for(const [key,value] of Object.entries(items))localStorage.setItem(key,JSON.stringify(value));}
      };
      installRailMenu({rail,ui:view,make:el,button,railButton,storage:{local},notify:toast,bindShield:shield.bindShield});
    };
    if(clock)install();else rail.addEventListener('clockready',install,{once:true});
    const ws=el('div');ws.className='bt-ws';
    el('span',undefined,ws).className='bt-ws-dot';
    const name=el('span','Signal 网页端',ws);name.className='bt-ws-name';
    bar.prepend(ws);
    const first=bar.querySelector('label');
    if(first)first.before(el('h4','翻译通道'));
    const language=[...bar.querySelectorAll('label')].find(n=>n.textContent.startsWith('发送语言'));
    if(language)language.before(el('h4','发送'));
    const hint={发送语言:['语言'],语气:['语气'],回车:['回车']};
    for(const [lane,short,help] of RAIL_CHANNELS){
      const original=bar.querySelector('[data-lane="'+lane+'"]').parentElement.firstChild.textContent;
      hint[original]=[short,help];
    }
    for(const select of bar.querySelectorAll('select')){
      const label=select.parentElement,original=label.firstChild.textContent;
      if(!hint[original])continue;
      const [short,help]=hint[original];
      label.classList.add('ct-group');
      const caption=el('span',short);caption.className='ct-name';label.firstChild.replaceWith(caption);
      select.setAttribute('aria-label',original);
      if(help){
        el('small',help,label).className='ct-help';
        el('small',select.title,label).className='ct-help ct-dest';
      }
    }
    const checkbox=bar.querySelector('.han-toggle');
    if(checkbox)bar.append(checkbox);
    const shortcuts=el('div',undefined,bar);shortcuts.className='bt-about-btns';
    for(const id of ['settings','appearance','tools']){
      const n=el('button',labels[id],shortcuts);n.type='button';
      n.onclick=()=>rail.querySelector('[data-bt-action="'+id+'"]').click();
    }
  });
}
