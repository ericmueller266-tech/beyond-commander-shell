'use strict';
// 仅对两份可信本机构建中的消息收集函数计时。页面使用相同的节点，顺序交替，避免将初始化和排版成本计入。
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

function scanner(dir, name) {
  const source = fs.readFileSync(path.join(dir,'contentscript/wbx-translate.js'),'utf8');
  function section(start, end) {
    const i = source.indexOf(start), j = source.indexOf(end,i);
    assert(i>=0 && j>i,'找不到构建片段 '+start);
    return source.slice(i,j);
  }
  const helpers = section('const asElement = n =>','const value = el =>');
  const scan = section('const UI_LABEL = /','const ioTargets = new Set()');
  return `window.${name} = (() => { ${helpers} ${scan} return genericTexts; })();`;
}

async function compare() {
  assert.equal(process.argv.length,4,'需依次提供旧、新构建的 patch 目录');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({offline:true});
    await page.addScriptTag({content:scanner(process.argv[2],'previous')});
    await page.addScriptTag({content:scanner(process.argv[3],'current')});
    const results = await page.evaluate(() => {
      let seed = 749;
      const random = n => (seed = (Math.imul(1664525,seed)+1013904223)>>>0)%n;
      const container = document.createElement('main');
      document.body.append(container);
      for(const scan of [previous,current]) {
        container.innerHTML='<div id="wa-crm-panel">CRM</div><div data-crm-overlay>Overlay</div><div id="wa-crm-toggle">Toggle</div><div data-tr-owned>Own</div><button>Action</button><div>Message</div>';
        const read = allow => scan(container,allow).map(n=>n.textContent).join('|');
        if(read(false)!=='Message'||read(true)!=='Action|Message')throw Error('面板或按钮过滤不一致');
        container.append('Direct text');
        const found=scan(container);
        if(found.length!==1 || found[0]!==container)throw Error('列表直属文本和子消息重复');
        container.replaceChildren();
      }
      const add = parent => {
        const el = document.createElement('div');
        el.textContent = 'Text '+random(1000);
        parent.append(el);
        return el;
      };
      const rows=Array.from({length:200},()=>add(container));
      function compareRows(){
        const a=previous(container),b=current(container);
        if(a.length!==b.length||a.some((n,i)=>n!==b[i]))throw Error('缓存的历史消息列表已失效');
      }
      compareRows(); compareRows();
      // Alerts-only scans must neither subscribe every plain row to viewport
      // updates nor suppress regular context queries or newly arrived Han.
      const alerts=()=>current(container,false,true);
      if(alerts().length || current(container).length!==rows.length)throw Error('关闭气泡时仍观察全部英文行或丢失普通上下文');
      rows[100].firstChild.data='好';
      if(!alerts().includes(rows[100]))throw Error('同步替换单字中文后未恢复警示扫描');
      rows[100].textContent='OK';
      if(alerts().length)throw Error('替换回英文后未更新缓存');
      rows[100].append('附加中文');
      if(!alerts().includes(rows[100]))throw Error('追加正文未恢复警示扫描');
      rows[100].lastChild.remove();compareRows();
      rows[1].firstChild.data=''; compareRows();
      rows[2].setAttribute('aria-hidden','true'); compareRows();
      rows[3].remove(); compareRows();
      rows[4].appendChild(document.createElement('div')).textContent='Nested'; compareRows();
      container.replaceChildren();
      for(let i=0;i<60;i++) {
        const anchor = add(container);
        const nodes = [container];
        for(let j=0;j<100;j++) {
          const node = add(nodes[random(nodes.length)]);
          if(random(10)===0)node.dataset.trOwned='1';
          nodes.push(node);
        }
        const a = previous(container), b = current(container);
        if(!a.length || a[0]!==anchor || a.length!==b.length || a.some((n,k)=>n!==b[k]))throw Error('嵌套收集顺序或结果不同 '+i);
        container.replaceChildren();
      }
      const fragments=[];
      for (const length of [50,250,500]){
        const row=document.createElement('div');
        container.append(row);
        for(let i=0;i<length;i++){
          const span=document.createElement('span');
          span.textContent='Part '+i;
          row.append(span);
        }
        const samples=[[],[]];
        for(let i=0;i<6;i++){
          for(const k of i%2?[1,0]:[0,1]){
            const start=performance.now(), found=(k?current:previous)(container);
            if(found.length!==1||found[0]!==row)throw Error('分段正文没有合并');
            if(i)samples[k].push(performance.now()-start);
          }
        }
        const stamp=add(row);
        const expected=[...row.children];
        for(const fn of [previous,current]){
          const found=fn(container);
          if(found.length!==expected.length||found.some((n,i)=>n!==expected[i])||found.at(-1)!==stamp)
            throw Error('独立块被并入正文');
        }
        fragments.push({length,samples});
        container.replaceChildren();
      }
      return {fragments,lists:[100,1000,5000].map(rows=>{
        const items = Array.from({length:rows},()=>add(container));
        void container.offsetHeight;
        const sample = fn=>{
          const t = performance.now(), found = fn(container), elapsed = performance.now()-t;
          if(found.length!==rows || found.some((n,i)=>n!==items[i]))throw Error('缺失或错位 '+rows);
          return elapsed;
        };
        const times = [[],[]];
        for(let i=0;i<=5;i++){
          for(const k of i%2 ? [1,0] : [0,1]){
            const t = sample(k ? current : previous);
            if(i)times[k].push(t);
          }
        }
        container.replaceChildren();
        const median = a=>[...a].sort((a,b)=>a-b)[2];
        return {行数:rows,旧版中位毫秒:median(times[0]),新版中位毫秒:median(times[1]),各次毫秒:times};
      })};
    });
    console.log(JSON.stringify({浏览器:browser.version(),嵌套等价组数:60,结果:results}));
  } finally { await browser.close(); }
}
compare().catch(e=>{console.error(e);process.exitCode=1;});
