'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');

function adapter(dir){
  const code=fs.readFileSync(path.join(dir,'../contentscript/wbx-translate.js'),'utf8');
  const start=code.indexOf('const pofWhole = new WeakSet()');
  const end=code.indexOf('function pofText(el)',start);
  assert(start>=0 && end>start);
  return code.slice(start,end);
}

(async()=>{
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({offline:true});
    const results=await page.evaluate(async sources=>{
      // Keep visibility independent of sibling identity. A cache must never
      // decide that a recycled or newly visible row still has its old text.
      const list=document.createElement('ul');
      list.id='conversation-message-list';
      document.body.append(list);
      let reads=0,counts=0;
      const children=Object.getOwnPropertyDescriptor(Element.prototype,'children').get;
      const count=Object.getOwnPropertyDescriptor(Element.prototype,'childElementCount').get;
      Object.defineProperty(list,'children',{configurable:true,get(){reads++;return children.call(list);}});
      Object.defineProperty(list,'childElementCount',{configurable:true,get(){counts++;return count.call(list);}});
      const make=i=>{
        const li=document.createElement('li');
        li.dataset.num=i;
        li.textContent='Line '+i;
        li.style.height='22px';
        return li;
      };
      const near=new WeakSet();
      const scans=sources.map(source=>{
        const scan=new Function('nearScreen','genericTexts','paintedBubble','outermostMessages',
          source+'\nreturn pofTexts;')(n=>near.has(n),li=>li.textContent.trim()?[li]:[],()=>false,set=>set);
        return ()=>[...scan(list)].map(n=>n.dataset.num).join(',');
      });
      const rows=Array.from({length:700},(_,i)=>make(i));
      list.append(...rows);
      near.add(rows[1]);near.add(rows[3]);
      const expect=value=>{for(const scan of scans)if(scan()!==value)throw Error('stale list or changed order');};
      expect('1,3');
      const warm=reads,before=counts;
      for(let i=0;i<20;i++)scans[0]();
      const extra=reads-warm,countReads=counts-before;
      delete list.children;
      delete list.childElementCount;
      near.delete(rows[1]);near.add(rows[2]);expect('2,3');
      rows[2].textContent='';expect('3');
      rows[2].textContent='Changed';expect('2,3');
      list.prepend(rows[3]);expect('3,2');
      rows[2].remove();expect('3');
      const replacement=make(701);
      near.add(replacement);
      rows[3].replaceWith(replacement);expect('701');
      await Promise.resolve();
      list.prepend(rows[2]);await Promise.resolve();expect('2,701');
      list.replaceChildren(rows[2]);expect('2');
      list.replaceChildren(...rows);expect('2,3');
      const groups=[];
      if(scans.length===2){
        for(const size of [700,5000]){
          list.replaceChildren(...rows,...Array.from({length:size-700},(_,i)=>make(1000+i)));
          expect('2,3');
          const elapsed=[[],[]];
          for(let k=0;k<10;k++)for(const j of k%2?[1,0]:[0,1]){
            const at=performance.now();
            for(let i=0;i<100;i++)if(scans[j]()!=='2,3')throw Error('inconsistent range');
            elapsed[j].push(+(performance.now()-at).toFixed(2));
          }
          groups.push([size,elapsed]);
        }
      }
      return {extra,countReads,groups};
    },process.argv.slice(2).map(adapter));
    console.log('::notice::POF repeated reads and times '+JSON.stringify(results));
    assert.equal(results.extra,0,'stable long POF lists must not enumerate live children again');
    assert(results.countReads<=20,'read the long-list cutoff at most once per scan');
    console.log('PASS POF dynamic visibility, text and direct-child changes');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
