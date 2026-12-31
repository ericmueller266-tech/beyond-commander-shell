// Keep private fields out of the host's title, selection, search and send text.
const briefRows=new WeakMap();
// All rows for a zone show the same minute. Retain only the formatted text,
// never a customer, DOM node or Intl object for each row in a rolling list.
const briefTimes=new Map();
let briefMinute;
function briefTime(zone) {
  if(!zone)return '';
  const date=new Date(),minute=Math.floor(date.getTime()/60000);
  if(minute!==briefMinute){briefTimes.clear();briefMinute=minute;}
  const cacheable=typeof zone==='string' && zone.length<=128;
  if(cacheable && briefTimes.has(zone))return briefTimes.get(zone);
  try{
    const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const city=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,timeZoneName:'longGeneric'}).formatToParts(date).find(x=>x.type==='timeZoneName')?.value.replace(/时间$/,'');
    const time=(city?city+' ':'')+clock.format(date);
    if(cacheable && briefTimes.size<64)briefTimes.set(zone,time);
    return time;
  }catch{return '';}
}
function contactBrief(anchor,key,notes,zone,copy,valid) {
  if(!anchor?.parentElement)return;
  const note=typeof notes==='string'?notes:'';
  const time=briefTime(zone);
  let current=briefRows.get(anchor);
  if(!key||(!note.trim()&&!time)){current?.host.remove();briefRows.delete(anchor);return;}
  if(current?.host.isConnected&&current.key===key&&current.note===note&&current.host.previousElementSibling===anchor){
    if(current.clock.textContent!==time)current.clock.textContent=time;
    const hidden=!time;
    if(current.clock.hidden!==hidden)current.clock.hidden=hidden;
    return;
  }
  current?.host.remove();
  const host=document.createElement('div');
  host.dataset.trOwned='1';host.dataset.contactBrief='1';
  host.style.cssText='display:block;min-width:0;max-width:100%;flex-basis:100%;overflow:hidden;line-height:18px;margin:2px 0;text-align:start';
  const shadow=host.attachShadow({mode:'closed'});
  const row=document.createElement('div');
  row.style.cssText='display:flex;align-items:center;gap:6px;color:inherit;font:12px/18px system-ui;white-space:nowrap;min-width:0';
  const clock=document.createElement('span');
  clock.style.cssText='color:light-dark(#12668c,#78cdf7);font-weight:600;flex:none';
  clock.textContent=time;clock.hidden=!time;
  row.append(clock);
  if(note.trim()){
    const button=document.createElement('button');
    button.type='button';button.title='点击复制完整备注';
    button.style.cssText='background:none;border:0;padding:0 2px;color:inherit;font:inherit;cursor:copy;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:start;opacity:.88';
    const display='⧉ '+note.replace(/\s+/g,' ').trim();
    button.textContent=display;
    for(const type of ['pointerdown','mousedown','pointerup','mouseup','keydown','keyup'])button.addEventListener(type,e=>e.stopPropagation());
    button.onclick=async e=>{
      e.preventDefault();e.stopPropagation();
      if(!e.isTrusted||!host.isConnected||!valid(key,note))return;
      try{await copy(note);button.textContent='已复制';}catch{button.textContent='复制失败';}
      setTimeout(()=>{button.textContent=display;},1300);
    };
    row.append(button);
  }
  shadow.append(row);anchor.after(host);
  briefRows.set(anchor,{host,key,note,clock});
}
