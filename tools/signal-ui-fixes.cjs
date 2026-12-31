const fs = require('node:fs');
const path = require('node:path');

// Adapt the pinned Signal workspace while retaining its own editor and send gate.
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-ui-fixes.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
const {RESIZE,CSS}=require('./signal-sidebar.cjs');
const {CITY_UI,CITY_CSS}=require('./signal-city-ui.cjs');
module.exports = function signalUiFixes(app) {
  const pub = path.join(app, 'public');
  // 客户跟进「当地动态」：服务端查询 + 面板里的按钮
  fs.copyFileSync(path.join(__dirname, '../installer/signal-local-info.js'), path.join(app, 'src/local-info.js'));
  // 点联系人时如果列表正好刷新（来消息、对方在输入、头像加载），同一个联系人的那一行可能被换成新的，
  // 以前就会提示「联系人列表发生变化，请重新点击联系人」，有的联系人几乎每次都弹。
  // 防的是“按下时是 A、松开时变成了 B”：只要按下和松开是同一个联系人就放行。
  edit(path.join(pub, 'recipient-guard.js'), [
    ['  return !!press && press.id === id && press.node === node;', '  return !!press && press.id === id && (press.node === node || !!node?.isConnected);   // BT_SAME_CONTACT_CLICK_V1']
  ]);
  // 刚打开指挥舱时窗口焦点会来回切几下：以前一失焦就立刻清掉“按下的是哪个联系人”，紧接着的点击就对不上，
  // 每次打开指挥舱第一次点联系人都弹「联系人列表发生变化」。失焦后等 1 秒还没点下去才清。
  edit(path.join(pub, 'app.js'), [
    ["const row = el('div', {\n      class: 'conv' +","const row = el('div', {\n      title: conv.title,\n      class: 'conv' +"],
    ["  window.addEventListener('blur', releaseContactPointer);",
     "  window.addEventListener('blur', () => { const press = state.contactPointer; if (!press) return; setTimeout(() => { if (state.contactPointer !== press) return; state.contactPointer = null; renderConversations(); }, 1000); });   // BT_CONTACT_BLUR_V1"]
  ]);
  require('./signal-timeline.cjs')(app,edit);
  edit(path.join(pub, 'workspace-tools.js'), [
    ["if(key==='city')input.onchange=", "if(key==='city')input.addEventListener('input',invalidateCity);if(key==='city')input.onchange="],
    ["el('small','填写城市后，打开聊天时会按需向天气服务查询该城市。也可以手动刷新，请核对返回的地区。',body);\n",
     "el('small','填写城市后，打开聊天时会按需向天气服务查询该城市。也可以手动刷新，请核对返回的地区。',body);\n" + CITY_UI],
  ]);
  const workspace=path.join(pub,'workspace-tools.js');
  const original=fs.readFileSync(workspace,'utf8');
  if(!original.includes('function cityCondition('))fs.writeFileSync(workspace,fs.readFileSync(path.join(__dirname,'assets/city-view.js'),'utf8')+original.replace("city+' '+value.toFixed(0)+'°C'","'😇 '+city+' · '+cityCondition(w.code)+' '+value.toFixed(0)+'°C'"));
  const css0 = path.join(pub, 'beyond-ui.css');
  if (!fs.readFileSync(css0, 'utf8').includes('.followup-city')) fs.appendFileSync(css0, CITY_CSS);
  edit(path.join(pub, 'workspace-tools.js'), [
    ["  safety.setAttribute('role','button');\n  safety.tabIndex=0;",
     "  // 只有“中文发送保护”这个按钮能点（以前整条横栏都能点，容易误触）\n  const knob=safety.querySelector('strong')||safety;\n  knob.setAttribute('role','button');\n  knob.tabIndex=0;"],
    ["  safety.addEventListener('pointerdown',e=>{", "  knob.addEventListener('pointerdown',e=>{"],
    ["released=!!(near(e) && safety.contains(e.target));", "released=!!(near(e) && knob.contains(e.target));"],
    ["  safety.addEventListener('click',e=>{", "  knob.addEventListener('click',e=>{"],
    ["  safety.addEventListener('keydown',e=>{", "  knob.addEventListener('keydown',e=>{"],
  ]);
  const appJs = path.join(pub, 'app.js');
  if (!fs.readFileSync(appJs, 'utf8').includes('bt-signal-sidebar-w')) fs.appendFileSync(appJs, RESIZE);
  const css = path.join(pub, 'beyond-ui.css');
  if (!fs.readFileSync(css, 'utf8').includes('.bt-side-resize')) fs.appendFileSync(css, CSS);
};

module.exports.translationPanels = pub => require('./signal-translation-panels.cjs')(pub,edit);
