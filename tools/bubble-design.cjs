// Shared by Signal Web and the isolated desktop/browser translator.
module.exports = function bubbleDesign(getConfig, save, refresh, web=false) {
  const presets=[['海洋蓝','#1551d5','#0773bd','#ffffff','#d4eaff'],['暮光紫','#4643c4','#8845c9','#fffaff','#e8d9ff'],['松石绿','#007a7a','#04624c','#ffffff','#c3f4e7']];
  const hex=v=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v);
  const image=v=>typeof v==='string'&&v.length<45000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(v);
  const clamp=(v,max,fallback=0)=>Number.isFinite(v)?Math.max(0,Math.min(max,Math.round(v))):fallback;
  const style=document.createElement('style');
  style.dataset.trOwned='1';
  const normalize=(v,i)=>{
    const a=presets[0][i?3:1],b=presets[0][i?4:2];
    return {a:hex(v?.a)?v.a:a,b:hex(v?.b)?v.b:b,fill:clamp(v?.fill,3),angle:clamp(v?.angle,359,135),
      p:clamp(v?.p,90,i?26:10),photo:image(v?.photo)?v.photo:'',ba:clamp(v?.ba,80,12),
      tr:hex(v?.tr)?v.tr:'',btn:hex(v?.btn)?v.btn:''};
  };
  const get=()=>getConfig().bubbleDesign||{};
  function apply(){
    const state=get(),mode=clamp(state.mode,2);
    let css=`
#ct-ui #ct-appearance{width:min(362px,calc(100vw - var(--bt-rail-w,0px) - 24px));padding:16px;border-radius:20px;overflow:auto;max-height:calc(100vh - 30px)}
html .ct-row[data-bt-side]{min-width:0;opacity:1;padding:0;margin:7px 0 0;border:0;display:block;white-space:normal}
html .ct-row[data-bt-side]>span{border-inline-start:2px solid currentColor;padding-inline-start:9px;white-space:pre-wrap}
html [data-bt-side] .bt-ops{position:static!important;display:flex!important;align-items:center;gap:4px!important;white-space:nowrap;flex-flow:row nowrap!important;justify-content:flex-start;margin:6px 0 0!important;width:max-content;max-width:100%;opacity:1!important;direction:ltr;box-sizing:border-box;pointer-events:auto}
html [data-bt-side] .bt-ops button{all:unset!important;box-sizing:border-box!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;font:500 12px/1.1 "Segoe UI","Microsoft YaHei",sans-serif!important;cursor:pointer!important;height:26px!important;min-width:0!important;gap:4px!important;padding:0 6px!important;border-radius:8px!important;white-space:nowrap!important;background:color-mix(in srgb,currentColor 11%,transparent)!important;color:var(--bt-op-color,inherit)!important;opacity:var(--bt-op-alpha)!important}
html [data-bt-side] .bt-ops button:hover,html [data-bt-side] .bt-ops button:focus-visible{opacity:1!important;background:color-mix(in srgb,currentColor 22%,transparent)!important}
html [data-bt-side] .bt-ops svg{width:15px!important;height:15px!important;display:block!important;pointer-events:none}
html [data-bt-side] .bt-ops span{display:${mode===1?'inline':'none'}!important;font:inherit!important;pointer-events:none}
html [data-bt-side] .bt-ops.bt-small button span{display:none!important}
html [data-bt-side] .bt-ops.bt-small button{padding-inline:3px!important}
html .module-message__container:has(.ct-row[data-bt-side]) .module-message__metadata--inline{float:inline-end!important;margin-top:-20px!important;width:max-content!important}
html [data-bt-wa] .ct-row[data-bt-side] .bt-ops,html .module-message__container .ct-row[data-bt-side] .bt-ops{padding-inline-end:var(--bt-reserve,0px)}
`;
    if(mode===2)css+='@media(hover:hover){html body [data-bt-side]:not(:hover):not(:focus-within) .bt-ops:not(:hover){opacity:0!important}}';
    for(const i of [0,1]){
      const x=normalize(state[i],i),side=i?'in':'out';
      const target=web?'.msg-row.'+(i?'incoming':'outgoing')+' .bubble': ':is([data-bt-paint="'+side+'"]:has(.ct-row[data-bt-side="'+side+'"]),.ct-row[data-bt-paint="'+side+'"])';
      const row='[data-bt-side="'+side+'"]';
      const alpha=Math.round((100-x.p)*2.55).toString(16).padStart(2,'0');
      if(x.fill===3&&!x.photo)x.fill=0;
      const photo=x.fill===3&&x.photo;
      const bg=photo?'linear-gradient(#08162d80,#08162d80),url("'+x.photo+'") center/cover no-repeat':x.fill===2?'linear-gradient('+x.angle+'deg,'+x.a+alpha+','+x.b+alpha+')':x.a+alpha;
      const bright=c=>c.slice(1).match(/../g).reduce((s,h,j)=>s+[.213,.715,.072][j]*(parseInt(h,16)/255)**2.2,0);
      const light=(bright(x.a)+bright(x.fill===2?x.b:x.a))/2>.21;
      const color=photo?'white':light?'#14243e':'white';
      if(x.fill){
        const wa='html body [data-bt-wa][data-bt-paint="'+side+'"]:has(.ct-row[data-bt-side="'+side+'"])';
        css+=wa+' [data-bt-original],'+wa+' [data-bt-original] span,'+wa+' [data-bt-clock],'+wa+' [data-bt-clock] span{color:inherit!important}';
        css+=wa+' :is([data-icon="tail-in"],[data-icon="tail-out"],[data-icon="tail-in-rtl"],[data-icon="tail-out-rtl"]){visibility:hidden!important}';
        if(!photo)css+=wa+'::before{background:transparent!important}';
        const paint=photo?'background:transparent!important;isolation:isolate!important;position:relative!important;':'background:'+bg+'!important;';
        css+='html body .ct-row[data-bt-paint="'+side+'"]{padding:8px 10px!important}';
        css+='html body '+target+'{'+paint+'color:'+color+'!important;border-radius:18px!important}';
        if(photo)css+='html body '+target+'::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1;background:'+bg+'!important;opacity:'+(1-x.p/100)+'}';
        css+='html body '+target+' :is(.module-message__text,.module-message__metadata,.module-timestamp,.msg-text){color:inherit!important}';
        if(x.p>=42)css+='html body '+target+'{color:light-dark(#14243e,#fff)!important}';
      }
      css+='html '+row+'{--bt-op-alpha:'+(1-x.ba/100)+';--bt-op-color:'+(x.btn||'inherit')+';color:inherit!important}';
      if(x.tr)css+='html body '+row+'>:first-child{color:'+x.tr+'!important}';
    }
    // Paint only the translation. The surrounding native bubble and its
    // timestamp retain their own theme and contrast.
    const tint={
      sea:['#e0f2fe','#0369a1','#0c3550','#102f46','#38bdf8','#e0f2fe'],
      mint:['#dcfce7','#047857','#064e3b','#083b32','#34d399','#dcfce7'],
      amber:['#fef3c7','#b45309','#713f12','#422a12','#fbbf24','#fef3c7']
    }[getConfig().translationTint];
    if(Array.isArray(tint)){
      const paint=i=>'html body :is(.ct-row,.message-translation)[data-bt-side]>:first-child:not(.bt-ops){display:block;padding:6px 9px;border-radius:8px;overflow-wrap:anywhere;background:'+tint[i]+'!important;border:1px solid '+tint[i+1]+'!important;color:'+tint[i+2]+'!important}';
      css+=paint(0)+'@media(prefers-color-scheme:dark){'+paint(3)+'}';
    }
    style.textContent=css;
    if(!style.isConnected)(web?document.head:document.getElementById('ct-ui')||document.head)?.append(style);
    for(const ops of document.querySelectorAll('[data-bt-side] .bt-ops'))fit(ops);
  }
  function clock(row){
    return row.closest('.module-message__container')?.querySelector('.module-message__metadata--inline')||
      row.closest('[data-bt-wa]')?.querySelector('[data-bt-clock]');
  }
  function fit(ops){
    const row=ops.parentElement;if(!row||!ops.isConnected)return;
    const meta=clock(row);
    const reserve=meta?Math.ceil(meta.getBoundingClientRect().width)+9:0;
    ops.style.setProperty('--bt-reserve',reserve+'px');
    const required=reserve+ops.children.length*(clamp(get().mode,2)===1?60:31);
    ops.style.width=required+'px';
    const small=ops.clientWidth<required-1;
    ops.classList.toggle('bt-small',small);
  }
  let resize;
  function observe(row){
    resize??=new ResizeObserver(entries=>{
    for(const {target} of entries){
      const ops=target.matches('.module-message__metadata--inline,[data-bt-clock]')?target.closest('.module-message__container,[data-bt-wa]')?.querySelector('.bt-ops'):target.querySelector('.bt-ops');
      if(ops)fit(ops);
    }
    });
    resize.observe(row);
    const meta=clock(row);
    if(meta)resize.observe(meta);
  }
  function decorate(row,ops,incoming,bubble){
    row.dataset.btSide=incoming?'in':'out';
    if(bubble&&!web)bubble.dataset.btPaint=row.dataset.btSide;
    if(!ops.classList.contains('bt-ops')){
      ops.classList.add('bt-ops');
      for(const b of ops.querySelectorAll('button')){
        const label=b.textContent;
        const [name,d]=label.includes('复制')?['复制','M9 9h12v12H9zM5 15H3V3h12v2']:label.includes('修正')?['修正','M4 16L16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4']:label.includes('回复')?['回复','M10 4q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9M19 2v6m-3-3h6']:['刷新','M20 10a8 8 0 1 0-1 7M20 4v6h-6'];
        b.title=label;b.setAttribute('aria-label',label);
        const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
        svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');path.setAttribute('d',d);path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8');path.setAttribute('fill','none');path.setAttribute('stroke-linejoin','round');svg.append(path);
        const span=document.createElement('span');span.textContent=name;b.replaceChildren(svg,span);
      }
      observe(row);
    }
    fit(ops);
  }
  function panel(host,close){
    const root=document.createElement('div');host.append(root);
    if(web){root.style.cssText='width:min(320px,100%);max-height:70vh;overflow:auto';if(!root.attachShadow)return}
    const shadow=root.attachShadow({mode:'open'});
    const el=(tag,parent,text,cls)=>{
      const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;parent.append(n);return n;
    };
    el('style',shadow,`
:host{display:block;color:var(--b-text,var(--text-primary,inherit));font:14px/1.4 "Segoe UI","Microsoft YaHei",sans-serif}
*{box-sizing:border-box}section{display:grid;gap:12px;padding:4px 1px}
button,input{appearance:none;color:inherit;font:inherit;font-size:13px;background:var(--b-surface,var(--bg-input,#edf4ff));border:1px solid var(--b-line,#bdd0ed);padding:7px 9px;border-radius:11px;min-width:0}
button{display:flex;justify-content:center;align-items:center;gap:5px;cursor:pointer}
button:hover,button:focus-visible,input:focus-visible{outline:2px solid var(--b-accent,#2572ed);outline-offset:1px}
.line,.seg{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap}
.seg{padding:4px;background:var(--b-subtle,#eaf1fb);border-radius:13px}
.seg button{flex:1;white-space:nowrap;padding:6px 3px;background:none;border:none;color:var(--b-text-2,#426187)}
.seg .on{background:var(--b-surface,#fff);box-shadow:0 2px 6px #1944781c;color:var(--b-accent-text,#1761d5);font-weight:600}
i{width:18px;height:18px;border-radius:6px;box-shadow:inset 0 0 0 1px #7588ac40}
strong{font-size:16px}small{font-size:13px;color:var(--b-accent-text,#3684fc)}
input[type=range]{height:5px;border:none;border-radius:8px;width:100%;padding:0;margin:6px 0}
input::-webkit-slider-thumb{appearance:none;width:16px;height:16px;background:white;border:4px solid #2678f5;border-radius:50%;box-shadow:0 2px 5px #1553a336}
.picker{display:grid;grid-template-columns:repeat(7,1fr);gap:7px;padding:10px;border:1px solid #90a8d855;border-radius:14px}.picker button{min-height:26px}.picker input{grid-column:span 4}.picker .apply{grid-column:span 3}
.primary,.apply{background:linear-gradient(115deg,#2066f5,#009cfa);color:white;border:none}
hr{border:none;border-top:1px solid #8ba4c442;margin:2px 0}
`);
    const box=el('section',shadow);
    let side=0;
    function commit(state,persist=true){
      getConfig().bubbleDesign=state;apply();refresh();if(persist)save();
    }
    function render(){
      box.replaceChildren();
      const cfg=getConfig(),state={0:normalize(get()[0],0),1:normalize(get()[1],1),mode:clamp(get().mode,2)};
      const x=state[side];
      const update=()=>{commit(state);render()};
      const line=title=>{const l=el('div',box,null,'line');if(title)el('span',l,title);return l};
      const btn=(p,t,fn,cls)=>{const b=el('button',p,t,cls);b.type='button';b.onclick=fn;return b};
      const seg=(names,current,cb)=>{
        const l=el('div',box,null,'seg');
        return names.map((name,k)=>btn(l,name,()=>cb(k),current===k?'on':''));
      };
      const range=(key,name,max)=>{
        const out=el('small',line(name)),r=el('input',box);r.type='range';r.max=max;r.value=x[key];r.setAttribute('aria-label',name);
        const paint=()=>{out.textContent=r.value+'%';r.style.background='linear-gradient(to right,#267aff 0 '+r.value*100/max+'%,#c8d7ed66 0)'};
        paint();r.oninput=()=>{x[key]=+r.value;paint();commit(state,false)};r.onchange=()=>commit(state);
      };
      const chip=(l,key,label)=>{
        const b=btn(l,x[key]?.toUpperCase()||'自适应',()=>{
          box.querySelector('.picker')?.remove();
          const pop=el('div',box,null,'picker');l.after(pop);
          const choose=c=>{x[key]=c;update()};
          for(const c of ['#ffffff','#d4eaff','#a3e8de','#e7dcff','#ffe5ed','#ffe8c3','#cbd5e1','#152341','#1857dc','#056060','#6538c1','#ad3168','#a04a23','#475569']){
            const sw=btn(pop,'',()=>choose(c));sw.style.background=c;sw.title=c;
          }
          const input=el('input',pop);input.maxLength=7;input.value=x[key]||'#FFFFFF';
          const ok=btn(pop,'应用',()=>{const v='#'+input.value.replace(/^#/,'');if(hex(v))choose(v);else{input.style.borderColor='#db345d';input.select()}},'apply');
          input.onkeydown=e=>{if(e.key==='Enter')ok.click()};
          if(key==='tr'||key==='btn')btn(pop,'自适应',()=>choose('')).style.gridColumn='span 4';
          btn(pop,'收起',()=>pop.remove()).style.gridColumn='span 3';input.select();
        });
        b.title=label;const dot=el('i',b);dot.style.background=x[key]||'linear-gradient(135deg,#fff 50%,#435678 50%)';b.prepend(dot);
      };
      const title=line();el('strong',title,'气泡外观');
      btn(title,'恢复默认',()=>{cfg.fontColor='';commit({});render()});
      seg(presets.map(p=>p[0]),-1,k=>{
        for(const i of [0,1])Object.assign(state[i],{fill:2,a:presets[k][i?3:1],b:presets[k][i?4:2]});
        update();
      }).forEach((b,k)=>{const dot=el('i',b);dot.style.background='linear-gradient(135deg,'+presets[k][1]+','+presets[k][2]+')';b.prepend(dot)});
      seg(['我的气泡','对方气泡'],side,k=>{side=k;render()});
      seg(['跟随','纯色','渐变','图片'],x.fill,k=>{x.fill=k;update()});
      if(x.fill===1||x.fill===2){
        const l=line();chip(l,'a','起始色');
        if(x.fill===2){chip(l,'b','结束色');btn(l,'↻ '+x.angle+'°',()=>{x.angle=(x.angle+45)%360;update()})}
      }
      if(x.fill===3){
        const l=line(),file=el('input',l);file.hidden=true;file.type='file';file.accept='image/png,image/jpeg,image/webp';
        btn(l,x.photo?'更换图片':'导入图片',()=>file.click());
        if(x.photo){
          const thumb=el('i',l);thumb.style.cssText='width:70px;height:38px;background:center/cover url("'+x.photo+'")';
          btn(l,'移除',()=>{x.photo='';x.fill=0;update()});
        }
        file.onchange=async()=>{
          const f=file.files[0];if(!f)return;
          try{
            if(f.size>12582912||!file.accept.split(',').includes(f.type))throw Error();
            const bitmap=await createImageBitmap(f),canvas=document.createElement('canvas');
            const ratio=Math.min(1,384/Math.max(bitmap.width,bitmap.height));
            canvas.width=Math.max(1,Math.round(bitmap.width*ratio));canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
            canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
            let value=canvas.toDataURL('image/webp',.78);
            if(!image(value))value=canvas.toDataURL('image/webp',.35);
            if(!image(value))throw Error();
            if(file.isConnected){x.photo=value;update()}
          }catch{el('small',l,'请换用较小的 PNG、JPG 或 WebP 图片（最大 12 MB）')}
        };
      }
      if(x.fill)range('p','气泡透明度',90);
      chip(line('译文颜色'),'tr','译文颜色');
      const font=line('译文字号'),size=clamp(cfg.fontSize,28,13)||13;
      btn(font,'−',()=>{cfg.fontSize=Math.max(10,size-1);update()});el('span',font,size+' px');btn(font,'+',()=>{cfg.fontSize=Math.min(28,size+1);update()});
      const fonts=['system','yahei','song'];
      seg(['跟随系统','微软雅黑','宋体'],fonts.indexOf(cfg.fontFamily||'system'),k=>{cfg.fontFamily=fonts[k];update()});
      el('hr',box);el('strong',box,'气泡内按钮');
      seg(['仅图标','图标和文字','悬停显示'],state.mode,k=>{state.mode=k;update()});
      chip(line('按钮颜色'),'btn','按钮颜色');range('ba','按钮透明度',80);
      btn(box,'完成',close,'primary');
    }
    render();
  }
  return {apply,decorate,panel};
};

