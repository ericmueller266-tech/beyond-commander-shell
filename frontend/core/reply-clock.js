// One countdown per conversation in this document. No simulated keystrokes,
// editor rewrites or message sends. Only adapters with typing support can
// publish an indicator. Always stop against the id selected at start.
function installReplyClock({root,trigger,current,draft,outbound,pulse,notify,expired,contact,returnTo,read}){
  const tasks=new Map();
  const pending=new Map();
  function jump(token){
    const item=pending.get(token);
    if(!item)return false;
    if(current()===item.key){item.returned=true;tick();return true;}
    return returnTo?.(item.key,item.name)??false;
  }
  function clear(token){
    pending.delete(token);
    read?.(token);
  }
  let interval,editing='',seconds=60;
  // Paste and send may both happen between two timer ticks.
  function onDraft(event){
    if(!tasks.size||event.__btTypingOnly)return;
    const task=tasks.get(current());
    if(!task)return;
    const d=draft();
    if(d.value&&(event.target===d.node||d.node?.contains?.(event.target)))task.wrote=true;
  }
  const create=(tag,text,container=root)=>{
    const el=document.createElement(tag);el.textContent=text;container.append(el);return el;
  };
  const panel=create('div','');
  panel.dataset.trOwned='1';panel.id='bt-reply-clock';panel.hidden=true;
  panel.style.cssText='position:fixed;z-index:2147483030;max-width:calc(100vw - 20px);align-items:center;gap:8px;padding:9px 12px;border:1px solid var(--b-line,#bdceec);border-radius:15px;background:var(--b-surface,#f9fbff);color:var(--b-text,#172947);box-shadow:0 5px 24px #17375d26;font:13px/1.4 system-ui;pointer-events:auto;flex-wrap:wrap;box-sizing:border-box';
  const title=create('span','',panel),duration=create('input','',panel);
  const preset=create('select','',panel);
  preset.setAttribute('aria-label','提醒时长');
  preset.style.cssText='font:inherit;color:inherit;background:var(--b-surface,#f9fbff);padding:5px 8px;border:1px solid #91a4c488;border-radius:9px';
  for(const [value,label] of [['60','1 分钟'],['120','2 分钟'],['300','5 分钟'],['custom','自定义']]){
    create('option',label,preset).value=value;
  }
  preset.onchange=()=>{
    duration.hidden=preset.value!=='custom';
    if(duration.hidden)duration.value=preset.value;else duration.focus?.();
  };
  duration.type='number';duration.min=5;duration.max=3600;duration.step=1;duration.title='自定义秒数（5–3600）';duration.placeholder='秒';
  duration.setAttribute('aria-label','计时秒数');duration.style.cssText='width:76px;color:inherit;font:inherit;background:transparent;padding:4px;border:1px solid #91a4c488;border-radius:8px';
  function button(label,click){
    const n=create('button',label,panel);n.type='button';n.onclick=click;
    n.style.cssText='background:#2467e6;border:0;color:white;border-radius:9px;padding:5px 10px;font:inherit;cursor:pointer';
    return n;
  }
  const start=button('开始',()=>{
    const key=current(),n=Number(duration.value);
    if(!key||key!==editing||tasks.has(key))return;
    if(!Number.isInteger(n)||n<5||n>3600){notify('请填写 5 至 3600 的整数秒数');return;}
    seconds=n;editing='';
    tasks.set(key,{key,name:contact?.(key)||'当前会话',end:Date.now()+n*1000,next:0,publishing:!!pulse,last:outbound?.(),wrote:!!draft().value});
    tick();
  });
  const stop=button('关闭',()=>{finish(editing||current());editing='';tick();});
  stop.style.background='#647da6';
  function finish(key,alarm=false){
    const item=tasks.get(key);tasks.delete(key);
    if(!item)return;
    if(item.request)item.request.catch(()=>{}).then(()=>{if(!tasks.has(key))return pulse(key,false);}).catch(()=>{});
    if(alarm){
      notify(item.name+' · 输入倒计时已结束，请查看会话并发送消息。');
      if(expired){
        const token=crypto.randomUUID();
        item.away=current()!==key||document.hidden||!document.hasFocus();pending.set(token,item);
        expired(token,item.name);
      }
    }
  }
  function tick(){
    if(!root.isConnected){dispose();return;}
    const now=Date.now(),key=current();
    for(const [token,p] of pending){
      if(key===p.key&&outbound){
        const d=draft();
        if(d.value)p.wrote=true;
        const last=outbound();
        if(d.node&&!d.value&&last&&last!==p.last&&(p.wrote||!p.away)){clear(token);continue;}
      }
      if(key!==p.key||document.hidden||!document.hasFocus())p.away=true;
      else if(p.away||p.returned)clear(token);
    }
    if(editing!==key)editing='';
    const item=tasks.get(key);
    if(item&&outbound){
      const d=draft();
      if(d.value)item.wrote=true;
      if(item.wrote&&!d.value&&d.node){
        const latest=outbound();
        if(latest&&latest!==item.last)finish(key);
      }
    }
    for(const [id,t] of tasks){
      if(now>=t.end){finish(id,true);continue;}
      if(t.publishing&&!t.busy&&now>=t.next){
        t.next=now+1800;t.busy=true;
        t.request=Promise.resolve().then(()=>tasks.get(id)===t?pulse(id,true):null)
          .then(r=>{
            if(r?.ok===false)throw Error();
            t.status=r?.paused?'输入提示暂停':r?.unconfirmed?'已尝试输入提示，对方可见性未知':'正在模拟输入';
          })
          .catch(()=>{t.publishing=false;if(tasks.get(id)===t)notify('输入状态不可用，已转为本地提醒。');})
          .finally(()=>{t.busy=false;});
      }
    }
    const t=tasks.get(key),ed=(key&&(editing||t))?draft().node:null;
    const visible=!!ed&&ed.isConnected&&ed.getClientRects().length>0;
    panel.hidden=!visible;panel.style.display=visible?'flex':'none';
    trigger.setAttribute('aria-pressed',String(!!t));
    if(visible){
      const r=ed.getBoundingClientRect();
      preset.hidden=start.hidden=!!t;duration.hidden=!!t||preset.value!=='custom';
      const left=t?Math.ceil((t.end-now)/1000):0;
      title.textContent=t?(t.publishing?(t.status||'正在请求输入状态')+' · ':'本地回复提醒 · ')+Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):
        (pulse?'模拟正在输入':'本地回复提醒');
      panel.style.left=Math.max(8,Math.min(r.left,innerWidth-panel.offsetWidth-8))+'px';
      const reverse=document.getElementById?.('ct-reverse')?.getBoundingClientRect();
      const top=reverse?.height && reverse.bottom>0 ? Math.min(r.top,reverse.top) : r.top;
      // 顶部空间不足时，贴住视口上沿会挡住正文。优先留出输入框和回翻区。
      const height=panel.offsetHeight;
      let gap=innerHeight-top+10;
      if(top<height+18){
        // 发送键可能独占表单的下一行，不能只绕开编辑器本身。
        const bar=ed.closest?.('footer,form')?.getBoundingClientRect();
        const bottom=Math.max(r.bottom,bar?.bottom||0,reverse?.height ? reverse.bottom : 0);
        if(innerHeight-bottom>top)gap=innerHeight-bottom-height-10;
      }
      panel.style.bottom=Math.max(8,Math.min(gap,innerHeight-height-8))+'px';
    }
    if(!editing&&!tasks.size&&!pending.size){clearInterval(interval);interval=0;}
  }
  function show(){
    const key=current();
    if(!key||!draft().node){notify('请先打开一个会话');return;}
    if(tasks.has(key)){finish(key);}else{editing=editing===key?'':key;duration.value=seconds;preset.value=[60,120,300].includes(seconds)?String(seconds):'custom';}
    if(!interval)interval=setInterval(tick,500);
    tick();
  }
  function onHide(event){
    if(!event.persisted){dispose();return;}
    for(const id of tasks.keys())finish(id);
    editing='';clearInterval(interval);interval=0;panel.hidden=true;panel.style.display='none';
    trigger.setAttribute('aria-pressed','false');
  }
  function onRestore(event){
    if(!event.persisted||!pending.size||interval)return;
    interval=setInterval(tick,500);
    tick();
  }
  function dispose(){
    for(const id of tasks.keys())finish(id);
    for(const token of pending.keys())clear(token);
    clearInterval(interval);interval=0;editing='';
    panel.remove();trigger.removeEventListener('click',show);
    window.removeEventListener('input',onDraft,true);
    window.removeEventListener('pagehide',onHide);
    window.removeEventListener('pageshow',onRestore);
  }
  trigger.setAttribute('aria-pressed','false');
  trigger.addEventListener('click',show);
  window.addEventListener('input',onDraft,true);
  window.addEventListener('pagehide',onHide);
  window.addEventListener('pageshow',onRestore);
  function sent(id){
    finish(id);
    for(const [token,item] of pending)if(item.key===id)clear(token);
    tick();
  }
  // 回执可能晚于会话切换、到期和重新计时。到期会把同一个任务对象移入 pending。
  function captureSend(id){
    if(!tasks.size&&!pending.size)return;
    const key=id??current();
    if(!key)return;
    const task=tasks.get(key);
    const due=new Set();
    for(const item of pending.values())if(item.key===key)due.add(item);
    if(!task&&!due.size)return;
    return ()=>{
      const running=task&&tasks.get(key)===task;
      if(running)finish(key);
      let cleared=false;
      for(const [token,item] of pending)if(item===task||due.has(item)){clear(token);cleared=true;}
      if(running||cleared)tick();
    };
  }
  return {sent,captureSend,jump,target:token=>pending.get(token)?.key||'',dispose};
}
