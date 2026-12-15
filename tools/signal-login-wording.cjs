const fs = require('node:fs');
const path = require('node:path');

// Signal 打开页（login.html）：这是 Signal 启动、同步时的过渡页，已登录的账号准备好就自动进聊天；只有没登录过的账号才在这里出二维码。
// 以前不管哪种情况都写着「连接你的 Signal / 扫描二维码」，打开已有账号也像是让你重新扫码。改成：
//   等待时：「正在打开 Signal」+ 正在启动并同步，完成后自动进入聊天；
//   真的出二维码（或要确认设备名）时：才显示「连接你的 Signal」和扫码说明；
//   等了 45 秒还没进去：提示点右下角托盘里带编号的 Signal 图标，打开官方窗口看看。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-login-wording.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function signalLoginWording(app) {
  const pub = path.join(app, 'public');
  edit(path.join(app,'src','link-device.js'),[
    ["  if (!bridge.cdp.isConnected) return { stage: 'connecting' };",
     "  if (bridge.status==='recovery-required'||bridge._recoveryPaused) return {stage:'recovery-required'};\n  if (!bridge.cdp.isConnected) return { stage: 'connecting' };"]
  ]);
  const html = path.join(pub, 'login.html');
  let h = fs.readFileSync(html, 'utf8');
  h = h.replace(/<title>[^<]*<\/title>/, '<title>出海指挥舱 · Signal</title>');
  fs.writeFileSync(html, h);
  edit(html, [
    ['<h1>连接你的 Signal</h1><p>在手机 Signal 中打开「设置 → 已关联设备」，扫描下方二维码。</p>',
     '<h1 id="loginTitle">正在打开 Signal</h1><p id="loginLead">Signal 正在启动并同步消息，完成后自动进入聊天。</p>'],
    ['<p class="hint">扫码后如出现设备名称或同步选项，请在此页确认。完成后自动进入聊天。</p>',
     '<p class="hint" id="loginHint" hidden>扫码后如出现设备名称或同步选项，请在此页确认。完成后自动进入聊天。</p>'],
  ]);
  edit(path.join(pub, 'login.js'), [
    ["  $('status').textContent = data.stage === 'qr' ? '请用手机扫码' : data.stage === 'linking' ? '请完成下方 Signal 登录步骤' : '正在启动或同步，请稍候…';",
     "  const linking = data.stage === 'qr' || data.stage === 'linking';\n" +
     "  if (!linking && !waitingSince) waitingSince = Date.now();\n" +
     "  if (linking) waitingSince = 0;\n" +
     "  const slow = !linking && Date.now() - waitingSince > 45000;\n" +
     "  $('loginTitle').textContent = linking ? '连接你的 Signal' : '正在打开 Signal';\n" +
     "  $('loginLead').textContent = linking ? '在手机 Signal 中打开「设置 → 已关联设备」，扫描下方二维码。'\n" +
     "    : slow ? '仍在等待官方 Signal，请检查登录或更新状态。点击重试可重新连接，账号资料会保留。'\n" +
     "    : 'Signal 正在启动并同步消息，完成后自动进入聊天。';\n" +
     "  $('loginHint').hidden = !linking;\n" +
     "  document.title = linking ? '出海指挥舱 · Signal 扫码' : '出海指挥舱 · Signal';\n" +
     "  $('status').textContent = data.stage === 'qr' ? '请用手机扫码' : data.stage === 'linking' ? '请完成下方 Signal 登录步骤' : '正在启动或同步，请稍候…';"],
    ["let timer, disposed = false, busy = false, signature = '', failures = 0, reading = false;",
     "let timer, disposed = false, busy = false, signature = '', failures = 0, reading = false, waitingSince = 0;"],
  ]);
  edit(path.join(pub,'login.js'),[
    ["async function poll() {",`let attempted=false,paused=false;
async function reconnect(){
  const response=await fetch('/api/reconnect',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('连接未恢复，请检查该账号的 Signal 窗口后重试。');
  waitingSince=Date.now();
}
async function poll() {`],
    ["failures=0;$('error').textContent='';$('retry').hidden=true;render(data);",`failures=0;
    paused=data.stage==='recovery-required';
    if(paused){
      $('qr').hidden=true;$('qr').removeAttribute('src');
      $('fields').replaceChildren();$('actions').replaceChildren();signature='';
      $('loginHint').hidden=true;$('nativeText').textContent='';
      $('loginTitle').textContent='连接 Signal';
      $('loginLead').textContent='请确认这个账号的桌面端已打开。账号数据已保留。';
      $('status').textContent=attempted?'连接已暂停，请重试':'正在重新连接…';
      $('retry').hidden=!attempted;
      if(!attempted&&!document.hidden){attempted=true;await reconnect();}
    }else{
      $('error').textContent='';render(data);
      const stalled=waitingSince&&Date.now()-waitingSince>45000;
      $('retry').hidden=!stalled;
      if(stalled&&data.stage==='connecting'&&!attempted&&!document.hidden){
        attempted=true;await reconnect();
      }
    }`],
    ["$('retry').onclick=()=>{ $('error').textContent='';poll(); };",`$('retry').onclick=async()=>{
  if(disposed||busy||reading)return;
  busy=true;clearTimeout(timer);$('retry').disabled=true;$('error').textContent='';
  try{if(paused||failures||waitingSince)await reconnect();}
  catch(e){$('error').textContent=e.message;}
  finally{busy=false;$('retry').disabled=false;poll();}
};
window.addEventListener('pageshow',e=>{if(e.persisted){disposed=false;poll();}});`],
    ["timer=setTimeout(poll,failures?4000:1500)","timer=setTimeout(poll,failures||paused?4000:1500)"]
  ]);
};
