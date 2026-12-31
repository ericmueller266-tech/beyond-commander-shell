'use strict';

const CITY_UI = `
 // 客户所在地：当地动态（时间、预警、地震、新闻）
 const cityBox=el('div',undefined,body);cityBox.className='followup-city';
 let cityRevision=0;
 function invalidateCity(){cityRevision++;cityBox.replaceChildren();}
 button('当地动态：时间、预警、地震、新闻',body,async()=>{
  const city=(s.data.fields.city||'').trim();if(!city){cityBox.textContent='请先在“城市”里填客户告诉你的城市';return;}
  const request=++cityRevision;
  const fresh=()=>request===cityRevision&&current===s&&state.activeId===s.id&&cityBox.isConnected&&(s.data.fields.city||'').trim()===city;
  cityBox.textContent='查询中…';
  let v;try{v=await api('/api/local-info?city='+encodeURIComponent(city),{signal:AbortSignal.timeout(30000)});}catch(e){if(fresh())cityBox.textContent=e.message||'暂时查不到';return;}
  if(!fresh())return;
  if(v.tz&&!s.data.fields.timezone&&[...tz.options].some(o=>o.value===v.tz)){s.data.fields.timezone=v.tz;tz.value=v.tz;change(s);void save(s);setHeaderFields(s.data.fields,false);clock();}
  const zone=s.data.fields.timezone||v.tz||undefined;
  const when=ms=>{try{return new Date(ms).toLocaleString('zh-CN',{timeZone:zone,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});}catch{return '';}};
  cityBox.replaceChildren();
  el('div','📍 '+v.place,cityBox).className='fc-place';
  if(v.weather)el('div','天气：'+v.weather.temp+' °C'+(v.weather.desc?' · '+v.weather.desc:'')+(v.days?'　'+v.days.map(x=>x.day+' '+Math.round(x.min)+'~'+Math.round(x.max)+'°C'+(x.desc?' '+x.desc:'')).join('，'):''),cityBox);
  const head=t=>{el('div',t,cityBox).className='fc-h';};
  const line=(t,c)=>{el('div',t,cityBox).className=c||'';};
  const link=(t,href,c)=>{const a=el('a',t,cityBox);a.href=href;a.target='_blank';a.rel='noopener noreferrer';a.className='fc-link'+(c?' '+c:'');};
  head('极端天气');
  if(v.us&&v.alerts){if(!v.alerts.length)line('美国国家气象局：当前没有预警','fc-ok');for(const a of v.alerts)line('⚠ '+a.title+(a.until?'（到 '+when(a.until)+'）':'')+(a.area?' · '+a.area.slice(0,80):''),'fc-warn');}
  else if(v.forecastWarn){if(!v.forecastWarn.length)line('未来三天预报里没有极端天气','fc-ok');for(const w of v.forecastWarn)line('⚠ '+w,'fc-warn');line('（按天气预报提示，不是当地官方预警）','fc-small');}
  else line('暂时查不到','fc-small');
  head('地震（最近 7 天，300 公里内，4 级以上）');
  if(!v.quakes)line('暂时查不到','fc-small');else if(!v.quakes.length)line('没有','fc-ok');
  for(const q of v.quakes||[])link(q.mag.toFixed(1)+' 级 · '+q.place+' · 距离约 '+q.km+' 公里 · '+when(q.time),q.url,q.mag>=6?'fc-warn':'');
  cityViews(cityBox,v.lat,v.lon);
  head('当地新闻（最近 7 天）');
  if(!v.news)line('暂时查不到','fc-small');else if(!v.news.length)line('没有找到','fc-small');
  for(const n of v.news||[])link((n.zh||n.title)+(n.source?' — '+n.source:'')+(n.time?' · '+when(n.time):''),n.link);
  line('数据来自 Open-Meteo、美国地质调查局、美国国家气象局和 Google 新闻；只发送城市名和坐标。','fc-small');
 });
`;
const CITY_CSS = `
/* 客户跟进：当地动态 */
.followup-city{display:grid;gap:3px;margin:6px 0;font-size:12px;line-height:1.55}
.followup-city:empty{display:none}
.followup-city .fc-place{font-weight:600}
.followup-city .fc-h{margin-top:6px;font-weight:600;color:var(--text-dim)}
.followup-city .fc-warn{color:#c2410c}
.followup-city .fc-ok,.followup-city .fc-small{color:var(--text-dim)}
.followup-city .fc-small{font-size:11px}
.followup-city .fc-link{color:inherit;text-decoration:none;display:block}
.followup-city .fc-link:hover{text-decoration:underline}
`;

module.exports = {CITY_UI,CITY_CSS};
