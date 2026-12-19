function cityCondition(code){
  if(!Number.isInteger(code))return '天气未知';
  if(code<4)return ['☀️ 晴','🌤️ 基本晴','⛅ 多云','☁️ 阴'][code];
  if(code<50)return '🌫️ 雾';
  if(code>=95)return '⛈️ 雷暴';
  if((code>=71&&code<=77)||code>=85)return '🌨️ 雪';
  if(code>=80)return '🌦️ 阵雨';
  return code<60?'🌧️ 毛毛雨':'🌧️ 雨';
}
function cityViews(host,lat,lon){
  if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
  const sites=[["巴塞罗那",41.38,2.17,"https://www.skylinewebcams.com/en/webcam/espana/cataluna/barcelona/playa-sant-sebastia.html"],
    ["马德里",40.42,-3.7,"https://www.skylinewebcams.com/en/webcam/espana/comunidad-de-madrid/madrid/puerta-del-sol-tio-pepe.html"],
    ["巴黎",48.86,2.35,"https://www.skylinewebcams.com/en/webcam/france/ile-de-france/paris/paris-tour-eiffel.html"],
    ["伦敦",51.51,-0.13,"https://www.skylinewebcams.com/en/webcam/united-kingdom/england/london/london-abbey-road.html"],
    ["罗马",41.9,12.49,"https://www.skylinewebcams.com/en/webcam/italia/lazio/roma/roma-skyline.html"],
    ["威尼斯",45.44,12.34,"https://www.skylinewebcams.com/en/webcam/italia/veneto/venezia/piazza-san-marco.html"],
    ["阿姆斯特丹",52.37,4.9,"https://www.skylinewebcams.com/en/webcam/netherlands/north-holland/amsterdam/amsterdam-dam-square.html"],
    ["柏林",52.52,13.4,"https://www.skylinewebcams.com/en/webcam/deutschland/hauptstadtregion-berlin-brandenburg/berlin/brandenburg-gate.html"],
    ["布拉格",50.08,14.42,"https://www.skylinewebcams.com/en/webcam/czech-republic/prague/prague/prague.html"],
    ["维也纳",48.21,16.37,"https://www.skylinewebcams.com/en/webcam/austria/vienna/vienna/skyline.html"],
    ["雅典",37.98,23.73,"https://www.skylinewebcams.com/en/webcam/ellada/atiki/athina/athens.html"],
    ["纽约",40.71,-74.01,"https://www.skylinewebcams.com/en/webcam/united-states/new-york/new-york/new-york-skyline.html"],
    ["迈阿密",25.76,-80.19,"https://www.skylinewebcams.com/en/webcam/united-states/florida/miami/miami.html"],
    ["东京",35.68,139.69,"https://www.skylinewebcams.com/en/webcam/japan/kanto/tokyo/tokyo-skyline.html"],
    ["悉尼",-33.87,151.21,"https://www.skylinewebcams.com/en/webcam/australia/new-south-wales/sydney/sydney.html"],
    ["迪拜",25.2,55.27,"https://www.skylinewebcams.com/en/webcam/united-arab-emirates/dubai/dubai/dubai.html"],
    ["布宜诺斯艾利斯",-34.6,-58.38,"https://www.skylinewebcams.com/en/webcam/argentina/buenos-aires/buenos-aires/buenos-aires.html"],
    ["都柏林",53.35,-6.26,"https://www.skylinewebcams.com/en/webcam/ireland/leinster/dublin/dublin-o-connell-street.html"],
    ["苏黎世",47.38,8.54,"https://www.skylinewebcams.com/en/webcam/schweiz/canton-zurigo/zurich/train-station.html"]];
  const rad=Math.PI/180;
  const near=sites.map(([name,x,y,url])=>{
    const a=Math.sin((x-lat)*rad/2)**2+Math.cos(x*rad)*Math.cos(lat*rad)*Math.sin((y-lon)*rad/2)**2;
    return {name,url,km:Math.round(12742*Math.asin(Math.sqrt(Math.min(1,a))))};
  }).sort((a,b)=>a.km-b.km)[0];
  const panel=document.createElement('div');
  panel.style.cssText='display:grid;gap:6px;padding:10px 12px;border-radius:14px;background:rgba(77,140,240,.09);font-size:13px;line-height:1.5';
  host.append(panel);
  function add(tag,text){
    const el=document.createElement(tag);el.textContent=text;panel.append(el);return el;
  }
  function link(){
    const a=add('a','查看实时实景 · '+near.name+(near.km>12?'（约 '+near.km+' 公里）':''));
    a.style.cssText='color:inherit;font-weight:600;text-decoration:underline';
    a.href=near.url;a.target='_blank';a.rel='noopener noreferrer';
  }
  function draw(){
    panel.replaceChildren();
    if(near.km<=12)link();
    else{
      const ask=add('button','查看实时实景');
      ask.type='button';ask.className='crm-btn secondary';
      ask.onclick=()=>{
        panel.replaceChildren();
        add('span','没有当前位置公开摄像头，是否查看最近位置的摄像头？');
        link();
        const cancel=add('button','暂不查看');cancel.type='button';cancel.onclick=draw;
        note();
      };
    }
    note();
  }
  function note(){add('small','仅限已收录的公开景点，按城市中心估算。画面时间以来源页为准。');}
  draw();
}
