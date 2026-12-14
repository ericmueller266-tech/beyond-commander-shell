const fs = require('node:fs');
const path = require('node:path');

// 指挥舱里被截断（显示成“…”）的文字：鼠标停在上面时显示全文。
// 主界面（app.js）和右键菜单（menu.js）都加。已经有自己提示文字（title）的元素不动。
const MARK = 'BT_OVERFLOW_TITLE_V1';
const code = (scope) => `
// ${MARK}
(()=>{
  const SCOPE=${JSON.stringify(scope)};
  const cut=n=>n.scrollWidth>n.clientWidth+1||(n.scrollHeight>n.clientHeight+2&&getComputedStyle(n).overflowY!=='visible'&&getComputedStyle(n).overflowY!=='auto'&&getComputedStyle(n).overflowY!=='scroll');
  document.addEventListener('mouseover',e=>{
    let n=e.target;
    if(SCOPE&&!n?.closest?.(SCOPE))return;   // 网站自己的内容不动，只管指挥舱加的界面
    for(let i=0;n&&n.nodeType===1&&i<4;i++,n=n.parentElement){
      if(n.hasAttribute('title')&&n.dataset.btAutoTitle===undefined)return;
      if(n.matches('input,textarea,select,[contenteditable="true"],body,html'))return;
      const text=(n.innerText||'').replace(/\\s+\\n/g,'\\n').trim();
      // 自己被截断，或者停在整行（比如菜单项的图标）上、行里的文字被截断
      const inner=!cut(n)&&[...n.children].slice(0,6).some(c=>!c.matches('svg,img,input')&&(c.innerText||'').trim()&&cut(c));
      if(text&&text.length<=1200&&(inner||cut(n))){n.title=text;n.dataset.btAutoTitle='';return;}
      if(n.dataset.btAutoTitle!==undefined){n.removeAttribute('title');delete n.dataset.btAutoTitle;}
    }
  },{passive:true,capture:true});
})();
`;
function append(file, scope) {
  const s = fs.readFileSync(file, 'utf8');
  if (s.includes(MARK)) return;
  fs.writeFileSync(file, s.replace(/\s*$/, '\n') + code(scope));
}
// 指挥舱主界面和右键菜单：全部元素
module.exports = function overflowTitle(uiDir) {
  for (const name of ['app.js', 'menu.js']) append(path.join(uiDir, name), '');
};
// 信号网页端（桥接页面整页都是我们的）
module.exports.web = bridgeDir => append(path.join(bridgeDir, 'public', 'app.js'), '');
// 聊天网页里：只管指挥舱自己加的界面（右侧工具栏、翻译面板、客户跟进等）
module.exports.patch = patchDir => append(path.join(patchDir, 'contentscript', 'wbx-translate.js'),
  '[data-tr-owned],#ct-ui,#bt-rail,#bt-rail-menu,#bt-dock,#bt-more-tools,#wa-crm-panel,#wa-crm-toggle,[data-crm-overlay]');
