const fs = require('node:fs');
const path = require('node:path');

// Signal 网页端「译文发送检查」：
// 1. 不再误判：译文里单独的「$4349」算美元（原文写「美元 / 美金 / 美刀」都对得上）；C$ / A$ 仍分别算加元 / 澳元。
// 2. 不再卡死：发现原文和译文的数字、金额、单位可能不一致时，第一次按发送提示具体哪里不一样，
//    核对无误再按一次（30 秒内）就发出去；以前只能去改输入框，否则一直发不出去。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-review-relax.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
// Only consume a converted number once. An unrelated 一 in 一定 cannot
// explain a new order number, and 八点 cannot explain a change to 9.
function convertedNumbers(source, added) {
  const digits='零一二三四五六七八九', units={十:10,百:100,千:1000,万:10000,亿:100000000};
  const available=new Map(), hours=new Map();
  for(const match of source.matchAll(/[零〇一二两三四五六七八九十百千万亿]+/gu)){
    const raw=match[0].replaceAll('两','二').replaceAll('〇','零');
    if(raw==='一' && /^一[定起直样般下些切]/u.test(source.slice(match.index,match.index+2)))continue;
    let value='';
    if(!/[十百千万亿]/u.test(raw))value=Array.from(raw,c=>digits.indexOf(c)).join('');
    else{
      let total=0,part=0,digit=0,small=10000,large=Infinity;
      for(const c of raw){
        const scale=units[c];
        if(!scale){digit=digits.indexOf(c);continue;}
        if(scale<10000){
          if(scale>=small || !digit && (scale!==10 || part)) {total=NaN;break;}
          part+=(digit||1)*scale;
          small=scale;
        }else{
          if(scale>=large || !part&&!digit){total=NaN;break;}
          total+=(part+digit)*scale;
          part=0;small=10000;large=scale;
        }
        digit=0;
      }
      // A trailing colloquial digit in 二百三 can mean tens, not units.
      if(!Number.isSafeInteger(total+part+digit) || /[百千万亿][一二三四五六七八九]$/u.test(raw))continue;
      value=String(total+part+digit);
    }
    available.set(value,(available.get(value)||0)+1);
    if(/[点點时時]/u.test(source.charAt(match.index+raw.length)))hours.set(value,(hours.get(value)||0)+1);
  }
  return added.every(value=>{
    const hour=/^([01]?\d|2[0-3]):00$/.exec(value);
    if(hour){
      value=String(Number(hour[1]));
      if(!hours.get(value))return false;
      hours.set(value,hours.get(value)-1);
    }
    const count=available.get(value);
    if(!count)return false;
    available.set(value,count-1);
    return true;
  });
}
module.exports = function signalReviewRelax(app) {
  edit(path.join(app, 'public/translation-productivity.js'), [
    ["['USD', /美元|美金|US\\s*\\$|\\bUSD\\b|\\bUS dollars?\\b/gi]",
     "['USD', /美元|美金|美刀|US\\s*\\$|(?<![A-Za-z$])\\$(?=\\s*\\d)|\\bUSD\\b|\\b(?:US )?dollars?\\b(?<!Canadian dollars?|Australian dollars?)/gi]"],
    // 数字：「4,349」和「4349」算同一个数；原文用汉字写的数（八点、两千）在译文里变成阿拉伯数字，不算多出来的数字
    ["  const before=(source.match(re)||[]).sort(), after=(target.match(re)||[]).sort();",
     "  const norm=v=>/^\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?$/.test(v)?v.replace(/,/g,''):v;\n  const before=(source.match(re)||[]).map(norm).sort(), after=(target.match(re)||[]).map(norm).sort();"],
    ["   const missing=difference(before,after),added=difference(after,before);\n",
    "   const missing=difference(before,after),added=difference(after,before);\n"+convertedNumbers.toString()+"\n   if(!missing.length&&label.startsWith('数字')&&convertedNumbers(source,added))return;\n"],
  ]);
  edit(path.join(app, 'public/workspace-tools.js'), [
    [" function reviewGuard(){if(!needsReview())return false;toast('译文未通过发送检查，请检查输入框',true);return true;}",
     " // 发现可能不一致：第一次按发送提示具体哪里不一样；30 秒内再按一次就当用户已核对，照常发出\n" +
     " function reviewGuard(){if(!needsReview())return false;const r=currentReview();if(r.warnedAt&&Date.now()-r.warnedAt<30000){r.checked=true;return false;}r.warnedAt=Date.now();toast((r.warnings[0]||'译文和原文可能不一致')+'。核对无误，再按一次发送就会发出',true);return true;}"],
    ["manualReady:()=>chineseAllowed()&&!busy&&!composing&&Date.now()>=imeUntil&&!productivity.isOpen()&&!reviewGuard(),",
     "manualReady:()=>chineseAllowed()&&!busy&&!composing&&Date.now()>=imeUntil&&!productivity.isOpen()&&!needsReview(),"],
  ]);
};
