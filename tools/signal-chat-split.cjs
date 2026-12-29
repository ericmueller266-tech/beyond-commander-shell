const fs = require('node:fs');
const path = require('node:path');

// Signal 网页端聊天记录导出：可以分卷——按天 / 按周 / 按月，或者每卷多少字，一次导出好几个 TXT（打成一个 zip 下载）。
// 每卷开头写清第几卷、日期范围、条数；一条消息不会被拆到两卷里。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, mark] of pairs) {
    if (s.includes(to) || (s.includes(mark) && s.split(from).length !== 2)) continue;   // 已经改过才跳过（标记碰巧在原文里出现过不算）
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/signal-chat-split.cjs: ' + from.slice(0, 60));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const SPLIT = `
// ---- 分卷导出
export const SPLIT_MODES=[['','不分卷'],['day','按天分卷'],['week','按周分卷'],['month','按月分卷'],['chars:50000','每卷约 5 万字'],['chars:100000','每卷约 10 万字'],['chars:200000','每卷约 20 万字']];
function weekKey(day){const d=new Date(day+'T00:00:00Z'),w=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-w);return d.toISOString().slice(0,10)+' 起的一周';}
export function splitChat(messages,id,title,{complete=false,mode=''}={}){
 const rows=exportableMessages(messages,id),timeZone=chatZones.get(id)||Intl.DateTimeFormat().resolvedOptions().timeZone;
 // 同一批导出共用会话时区，日期仍按各条消息的时间戳换算，以保留夏令时边界。
 const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
 function dayKey(ts){
  const p=Object.fromEntries(dateFormat.formatToParts(new Date(ts)).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
 }
 const parts=[];let cur=null;
 const keyOf=m=>{if(!m.timestamp)return '时间未知';const day=dayKey(m.timestamp);return mode==='day'?day:mode==='week'?weekKey(day):day.slice(0,7);};
 const limit=mode.startsWith('chars:')?Number(mode.slice(6)):0;
 for(const m of rows){
  const line=transcriptLine(m,title);
  const key=limit?'':keyOf(m);
  if(!cur||(limit?cur.size+line.length>limit&&cur.lines.length:cur.key!==key)){cur={key,lines:[],size:0,first:m.timestamp||0,last:m.timestamp||0};parts.push(cur);}
  cur.lines.push(line);cur.size+=line.length;if(m.timestamp){cur.first||=m.timestamp;cur.last=m.timestamp;}
 }
 const scope=complete?'桌面端当前可提供的全部记录':'部分记录：更早历史尚未全部读取';
 const safe=title.replace(/[\\\\/:*?"<>|\\x00-\\x1f]/g,'_').slice(0,60);
 const width=String(parts.length).length;
 return parts.map((p,i)=>{
  const first=p.first?dayKey(p.first):'时间未知',last=p.last?dayKey(p.last):first;
  const range=first===last?first:first+' 至 '+last;
  const label=limit?range:p.key;
  return {name:'Signal-'+safe+'-'+String(i+1).padStart(width,'0')+'-'+label.replace(/[^0-9A-Za-z\\u4e00-\\u9fff-]+/g,'_')+'.txt',
   text:'Signal 聊天记录 · '+title+'\\n第 '+(i+1)+' / '+parts.length+' 卷 · '+range+'\\n时区：'+timeZone+'\\n'+scope+'\\n本卷 '+p.lines.length+' 条（全部 '+rows.length+' 条）；附件仅导出名称，不含文件内容。\\n\\n'+p.lines.join('\\n\\n')+'\\n'};
 });
}
// 不压缩的 zip（TXT 文件，够用；不用额外的库）
const crcTable=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(b){let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=crcTable[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
export function zipFiles(files){
 const enc=new TextEncoder(),chunks=[],central=[];let offset=0;
 const now=new Date(),time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1),date=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
 for(const f of files){
  const name=enc.encode(f.name),data=enc.encode('\\uFEFF'+f.text),crc=crc32(data);
  const head=new DataView(new ArrayBuffer(30));
  [[0,0x04034b50,4],[4,20,2],[6,0x0800,2],[8,0,2],[10,time,2],[12,date,2],[14,crc,4],[18,data.length,4],[22,data.length,4],[26,name.length,2],[28,0,2]].forEach(([o,v,s])=>s===4?head.setUint32(o,v,true):head.setUint16(o,v,true));
  chunks.push(new Uint8Array(head.buffer),name,data);
  const cd=new DataView(new ArrayBuffer(46));
  [[0,0x02014b50,4],[4,20,2],[6,20,2],[8,0x0800,2],[10,0,2],[12,time,2],[14,date,2],[16,crc,4],[20,data.length,4],[24,data.length,4],[28,name.length,2],[30,0,2],[32,0,2],[34,0,2],[36,0,2],[38,0,4],[42,offset,4]].forEach(([o,v,s])=>s===4?cd.setUint32(o,v,true):cd.setUint16(o,v,true));
  central.push(new Uint8Array(cd.buffer),name);
  offset+=30+name.length+data.length;
 }
 const size=central.reduce((n,c)=>n+c.length,0),end=new DataView(new ArrayBuffer(22));
 [[0,0x06054b50,4],[4,0,2],[6,0,2],[8,files.length,2],[10,files.length,2],[12,size,4],[16,offset,4],[20,0,2]].forEach(([o,v,s])=>s===4?end.setUint32(o,v,true):end.setUint16(o,v,true));
 return new Blob([...chunks,...central,new Uint8Array(end.buffer)],{type:'application/zip'});
}
export function saveChatSplit(messages,id,title,options){
 const files=splitChat(messages,id,title,options);
 if(files.length<=1)return saveChat(messages,id,title,{...options,format:'txt'}),1;
 const url=URL.createObjectURL(zipFiles(files)),a=document.createElement('a');
 a.href=url;a.download='Signal-'+title.replace(/[\\\\/:*?"<>|\\x00-\\x1f]/g,'_').slice(0,70)+'-'+new Date().toISOString().slice(0,10)+'-分卷.zip';a.click();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
 return files.length;
}
`;

module.exports = function signalChatSplit(app) {
  fs.copyFileSync(path.join(__dirname, '../installer/signal-tests/chat-split.test.mjs'), path.join(app, 'test/chat-split.test.mjs'));
  const pub = path.join(app, 'public');
  edit(path.join(pub, 'chat-export.js'), [
    ['export function installTranscriptCopy(', SPLIT + 'export function installTranscriptCopy(', 'export function saveChatSplit('],
    // Omitting even one edge space makes a single-message selection partial.
    ['if(value.trim()!==bounds.toString().trim())whole=false;', 'if(value!==bounds.toString())whole=false;'],
  ]);
  const hist = path.join(pub, 'history.js');
  let s = fs.readFileSync(hist, 'utf8').replace(/\r\n/g, '\n');
  if (!s.includes('saveChatSplit')) {
    const imp = s.match(/import \{([^}]*)\} from '\.\/chat-export\.js';/);
    if (!imp || !/saveChat/.test(imp[1])) throw Error('history.js changed shape; update tools/signal-chat-split.cjs (import)');
    s = s.replace(imp[0], imp[0].replace(imp[1], imp[1] + ',saveChatSplit,SPLIT_MODES'));
    fs.writeFileSync(hist, s);
  }
  edit(hist, [
    ["  for(const value of ['txt','json']){const option=make('option',value.toUpperCase());option.value=value;format.append(option);}\n",
     "  for(const value of ['txt','json']){const option=make('option',value.toUpperCase());option.value=value;format.append(option);}\n" +
     "  const split=make('select');split.setAttribute('aria-label','分卷');for(const [value,text] of SPLIT_MODES){const option=make('option',text);option.value=value;split.append(option);}\n" +
     "  format.addEventListener('change',()=>{split.hidden=format.value!=='txt';});\n" +
     "  const save=complete=>{if(format.value==='txt'&&split.value){const n=saveChatSplit(messages,id,title,{complete,mode:split.value});status.textContent=n>1?'已分成 '+n+' 卷，打包成一个 zip 下载':'记录不多，只有一卷';}else saveChat(messages,id,title,{complete,format:format.value});};\n",
     "const split=make('select');split.setAttribute('aria-label','分卷')"],
    ["  const partial=button('导出已读取记录',()=>saveChat(messages,id,title,{complete:!hasOlder,format:format.value}));",
     "  const partial=button('导出已读取记录',()=>save(!hasOlder));", "button('导出已读取记录',()=>save(!hasOlder))"],
    ["      if(!closed&&!error)saveChat(messages,id,title,{complete:!hasOlder,format:format.value});",
     "      if(!closed&&!error)save(!hasOlder);", "if(!closed&&!error)save(!hasOlder);"],
    ["  exports.append(format,copy,partial,all);", "  exports.append(format,split,copy,partial,all);", "exports.append(format,split,"],
  ]);
};
