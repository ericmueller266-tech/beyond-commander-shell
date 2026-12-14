const fs = require('node:fs');
const path = require('node:path');

// 客户反馈（WhatsApp）：翻译的消息多时，打开聊天 / 关掉再打开，不停在最底部的新消息，而是停在上面。
// 网站打开聊天时先滚到最底部，随后我们往每条消息下面加译文、译文出来后又变高，内容整体变高而滚动位置不动，画面就被挤到上面。
// 现在：聊天原本停在最底部（离底部 60 像素以内）时，译文加进来 / 变高后把它重新贴到底部；往上翻看旧消息时不动。
const MARK = '/* BT_TRANSLATION_BOTTOM_V1 */';
const BLOCK = MARK + `
;(() => {
  const stick = new WeakMap();
  const gap = s => s.scrollHeight - s.scrollTop - s.clientHeight;
  const scroller = el => {
    for (let n = el && el.parentElement; n && n !== document.body; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY;
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
    }
    return null;
  };
  // scroll 可能在下一批译文撑高之后才送达。不能把前一次自动贴底误认为用户向上翻。
  document.addEventListener('scroll', e => {
    const s=e.target;
    if(!s || s.nodeType!==1)return;
    const prev=stick.get(s), top=s.scrollTop;
    const pinned=gap(s)<8 || (!!prev?.pinned && top>=prev.top-1);
    stick.set(s,{top,pinned});
  }, { capture:true, passive:true });
  const heights=new WeakMap();
  const pin = rows => {
    const changes=new Map();
    for(const row of rows){
      if(!row.isConnected)continue;
      // 鼠标停在这条消息上（要点赞、回复、点译文按钮）时它变高变矮，不能把整个聊天拉到底，不然按钮会跳走
      if(row.matches(':hover')||row.parentElement?.matches(':hover')){heights.set(row,row.offsetHeight);continue;}
      const s=scroller(row);
      if(!s)continue;
      const h=row.offsetHeight,old=heights.get(row)||0;
      heights.set(row,h);
      const a=changes.get(s)||{height:0,above:0};
      a.height+=h-old;
      if(row.getBoundingClientRect().bottom<=s.getBoundingClientRect().top)a.above+=h-old;
      changes.set(s,a);
    }
    for(const [s,{height,above}] of changes){
      const prev=stick.get(s);
      // 只有本来就停在最底下时才跟着贴底（以前离底 60 像素内都算，会把稍微往上翻一点的人拉回底部）
      const pinned=prev ? prev.pinned && (s.scrollTop>=prev.top-1 || gap(s)<8) : gap(s)-height<8;
      if(pinned && gap(s)>1)s.scrollTop=s.scrollHeight;
      else if(!pinned&&above&&prev&&Math.abs(s.scrollTop-prev.top)<1&&s.scrollTop>1&&getComputedStyle(s).overflowAnchor==='none'){
        s.scrollTop=Math.max(0,s.scrollTop+above);
      }
      stick.set(s,{pinned,top:s.scrollTop});
    }
  };
  const sizes=new ResizeObserver(list=>pin(list.map(x=>x.target)));
  const seen = new WeakSet();
  new MutationObserver(list => {
    const added=[];
    const watch=row=>{if(seen.has(row))return;seen.add(row);sizes.observe(row);added.push(row);};
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList.contains('ct-row')) watch(n); else if (n.querySelector) n.querySelectorAll('.ct-row').forEach(watch);
    }
    pin(added);
  }).observe(document, { childList: true, subtree: true });
})();
/* /BT_TRANSLATION_BOTTOM_V1 */`;

module.exports = function translationKeepBottom(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8');
  if (!s.includes(MARK)) s = s.replace(/\s*$/, '\n' + BLOCK + '\n');
  fs.writeFileSync(file, s);
};
