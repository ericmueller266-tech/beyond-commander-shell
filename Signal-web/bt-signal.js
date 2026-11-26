(()=>{
 'use strict';
 const $=id=>document.getElementById(id),settingsMode=new URLSearchParams(location.search).get('settings')==='1';
 let workspace,view,busy=false,timer,stopped=false,deadline=0,prepDeadline=0,startRequested=false,disposed=false;
 function native(action){return new Promise((resolve,reject)=>{const nonce=crypto.randomUUID(),timeout=setTimeout(()=>finish(Error('连不上指挥舱。请从工作台的 Signal 入口重新打开这一页。')),6000);
  function finish(error,value){clearTimeout(timeout);window.removeEventListener('message',receive);error?reject(error):resolve(value);}
  function receive(e){if(e.source!==window||e.origin!==location.origin||e.data?.type!=='BT_SIGNAL_RESPONSE_V49'||e.data.nonce!==nonce)return;const value=e.data.value;value?.ok?finish(null,value):finish(Error(value?.error||'连不上指挥舱'));}
  window.addEventListener('message',receive);window.postMessage({type:'BT_SIGNAL_REQUEST_V49',action,nonce},location.origin);
 });}
 function panelFetch(path, options = {}) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) throw Error('面板请求地址无效');
  const token = document.querySelector('meta[name="bt-panel-token"]')?.content;
  if (!token) throw Error('面板会话已失效，请刷新账号面板');
  const headers = new Headers(options.headers);
  headers.set('Authorization', 'Bearer ' + token);
  return fetch(url, { ...options, headers, redirect: 'error' });
}
 async function request(op,extra={}){const controller=new AbortController,timeout=setTimeout(()=>controller.abort(),15000);try{
  const response=await panelFetch('/api/bt-workspace',{method:'POST',headers:{'Content-Type':'application/json','X-Signal-Panel':'1'},body:JSON.stringify({op,workspace,...extra}),signal:controller.signal});
  const value=await response.json();if(!response.ok)throw Error(value.error||'Signal 服务请求失败');return value;
 }catch(e){if(e.name==='AbortError')throw Error('服务响应超时。账号关联会保留，点击重试会继续连接同一个账号。');throw e;}finally{clearTimeout(timeout);}}
 function text(title,description){$('title').textContent=title;$('description').textContent=description;}
 function screen(name,status){const card=$('card');card.dataset.state=name;if(status)card.dataset.status=status;else delete card.dataset.status;}
 function actions(items){$('actions').replaceChildren();for(const [label,fn,primary]of items){const b=document.createElement('button');b.textContent=label;if(primary)b.className='primary';b.onclick=()=>run(fn);$('actions').append(b);}}
 function error(e){screen('error');$('error').hidden=false;$('error').textContent=e.message;actions([['重试',()=>connect(),true]]);}
 async function run(fn){if(busy)return;busy=true;clearTimeout(timer);$('error').hidden=true;$('card').setAttribute('aria-busy','true');document.querySelectorAll('button,input').forEach(b=>b.disabled=true);
  try{await fn();}catch(e){error(e);}finally{busy=false;$('card').setAttribute('aria-busy','false');document.querySelectorAll('button,input').forEach(b=>b.disabled=false);}}
 function chatURL(account){const url=new URL(account.url);if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!/^\d+$/.test(url.port)||+url.port<=1024||url.port==='7790'||url.username||url.password||url.pathname!=='/')throw Error('Signal 账号地址无效。');url.searchParams.set('panel','http://127.0.0.1:7790/?workspace=1&settings=1');return url.href;}
 function schedule(){clearTimeout(timer);if(disposed||document.hidden||stopped)return;timer=setTimeout(()=>run(()=>refresh()),2000);}
 async function refresh(){view=await request('resolve');await render();}
 async function render(){
  const a=view.account;$('choices').hidden=true;$('settings').hidden=!a||!settingsMode;
  if(!a){screen('choose');text('给这个窗口连接 Signal','可以新建独立账号，也可以关联已有账号。已有账号只会在你明确选择后关联。');const choices=$('choices');choices.replaceChildren();choices.hidden=false;
   for(const item of view.available||[]){const b=document.createElement('button');b.textContent='使用 '+(item.note||item.name);const sub=document.createElement('small');sub.textContent=item.name;b.append(sub);b.onclick=()=>run(async()=>{view=await request('bind',{name:item.name});startRequested=false;await render();});choices.append(b);}
   actions([['新建 Signal 账号',async()=>{view=await request('create');startRequested=false;await render();},true]]);return;
  }
  $('accountName').textContent='当前账号：'+a.name;$('autoStart').checked=a.autoStart;
  if(settingsMode){screen('settings',a.starting?'starting':a.status);text('这个窗口的 Signal',a.starting?'正在启动账号…':a.status==='ready'?'已连接，可进入聊天。':a.status==='linking'?'等待扫码，使用手机 Signal 扫码关联。':'账号尚未运行，登录数据已保留。');
   actions([[a.status==='linking'?'进入扫码':'进入聊天',async()=>{settingsModeNavigate();},true],...(a.starting||['ready','linking'].includes(a.status)?[['停止当前账号',async()=>{stopped=true;view=await request('stop');await render();}]]:[['启动当前账号',async()=>{stopped=false;view=await request('start');await render();}]])]);
   if(a.error){$('error').hidden=false;$('error').textContent=a.error;}schedule();return;
  }
  if(['ready','linking'].includes(a.status)){screen('redirect');text(a.status==='linking'?'即将进入扫码':'正在打开聊天','这个窗口的 Signal 账号已经准备好了。');location.replace(chatURL(a));return;}
  // Signal 网页端还在准备（指挥舱刚启动时）：显示“正在准备”自动等，不让你点重试；准备出错了才报
  if(view.nodeReady&&view.signalReady&&!view.bridgeReady&&!view.bridgeError){if(!prepDeadline)prepDeadline=Date.now()+180000;if(Date.now()<prepDeadline){screen('starting');text('正在准备 Signal 网页端','指挥舱刚启动，Signal 网页端还在准备，好了会自动继续，不用操作。');actions([]);schedule();return;}}
  if(!view.nodeReady||!view.signalReady||!view.bridgeReady){screen('prep');text('Signal 需要完成运行准备',!view.signalReady?'请先安装 Signal Desktop，然后点击重试。':!view.nodeReady?(view.nodeDiagnostic||'未找到可用的 Node.js 22 或以上版本。'):(view.bridgeError||'Signal 网页端还没准备好，请重新打开指挥舱后再试。'));actions([['重试',()=>connect(),true]]);return;}
  if(a.error){screen('error');text('Signal 暂时无法连接','登录状态和这个窗口绑定的账号都还在。可以重新启动，或者打开账号设置看看。');$('error').hidden=false;$('error').textContent=a.error;actions([['重新启动',async()=>{startRequested=true;deadline=Date.now()+180000;view=await request('start');await render();},true],['账号设置',()=>location.assign('/?workspace=1&settings=1')]]);return;}
  if(!startRequested&&!a.starting){startRequested=true;deadline=Date.now()+180000;view=await request('start');await render();return;}
  if(!deadline)deadline=Date.now()+180000;
  if(Date.now()>deadline){screen('slow');text('连接耗时较长','账号绑定已经保存。可以继续等，也可以打开账号设置看看状态。');actions([['继续等待',async()=>{deadline=Date.now()+180000;await refresh();},true],['账号设置',()=>location.assign('/?workspace=1&settings=1')]]);return;}
  screen('starting');text('正在启动这个窗口的 Signal','正在连接 Signal 桌面端，准备好后会自动进入扫码或聊天。');actions([['账号设置',()=>location.assign('/?workspace=1&settings=1')]]);schedule();
 }
 function settingsModeNavigate(){location.assign('/?workspace=1');}
 async function connect(){
  if(!workspace){const result=await native('scope');workspace=result.workspace;$('workspace').textContent=workspace.label;}
  view=await request('resolve');
  if(!view.account){let raw;try{raw=localStorage.getItem('signal.wavebox.binding.v1');}catch{}
   if(raw){let legacy;try{legacy=JSON.parse(raw);if(!legacy?.name||!legacy?.url||!legacy?.dataDir)throw Error();}catch{throw Error('旧账号关联记录无法读取。请进入账号管理核对，未创建新账号。');}
    view=await request('bind',{name:legacy.name,legacy});
   }else if(!(view.available||[]).length&&!settingsMode){view=await request('create');}
  }
  await render();
 }
 $('autoStart').onchange=()=>run(async()=>{view=await request('settings',{autoStart:$('autoStart').checked});await render();});
 $('home').onclick=()=>run(()=>native('home'));
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else if(workspace&&!busy&&!stopped)run(()=>refresh());});
 window.addEventListener('pagehide',()=>{disposed=true;clearTimeout(timer);});
 run(connect);
})();
