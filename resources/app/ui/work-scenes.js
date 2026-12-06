'use strict';
const WorkScenes = (() => {
  const cards = {overview: '工作区总览',secUnread:'待处理',secAll:'全部窗口'};
  const tools = {btnCapture:'收进窗口',btnTheme:'切换深浅色',btnHealth:'体检'};
  const ids = Object.keys(cards);
  const fresh = name => ({name, order:[...ids], half:[], hidden:[], hideTools:[], quiet:false});
  function clean(value) {
    const names=new Set();
    const scenes=[];
    for (const item of (Array.isArray(value?.items)?value.items:[]).slice(0,12)) {
      if (!item || typeof item.name!=='string') continue;
      const name=item.name.trim().slice(0,24);
      if(!name||names.has(name))continue;
      names.add(name);
      const choices=(field,keys)=>[...new Set((Array.isArray(item[field])?item[field]:[]).filter(id=>keys.includes(id)))];
      const order=[...new Set([...choices('order',ids),...ids])];
      const hidden=choices('hidden',ids);
      scenes.push({name,order,hidden:hidden.length===ids.length?[]:hidden,half:choices('half',ids),hideTools:choices('hideTools',Object.keys(tools)),quiet:item.quiet===true});
    }
    if(!scenes.length)scenes.push(fresh('默认'));
    const active=scenes.some(s=>s.name===value?.active)?value.active:scenes[0].name;
    return {items:scenes,active};
  }
  function apply(value,switchTo) {
    const home=document.querySelector('.home-in');
    if(!home)return;
    const scene=value.items.find(s=>s.name===value.active)||value.items[0];
    const custom=scene.half.length || scene.hidden.length || scene.order.some((id,i)=>id!==ids[i]);
    home.classList.toggle('custom-layout',!!custom);
    scene.order.forEach((id,i)=>{
      const node=id==='overview'?home.querySelector('.overview'):document.getElementById(id);
      node.style.order=String(i+1);node.classList.toggle('card-half',scene.half.includes(id));
      node.classList.toggle('scene-hidden',scene.hidden.includes(id));
    });
    for(const id of Object.keys(tools))document.getElementById(id)?.classList.toggle('scene-hidden',scene.hideTools.includes(id));
    document.documentElement.toggleAttribute('data-quiet-pet',scene.quiet);
    let picker=home.querySelector('.scene-switch');
    if(value.items.length===1){picker?.remove();return;}
    if(!picker){picker=el('label',{class:'scene-switch'},el('span',{text:'工作场景'}),el('select',{'aria-label':'切换工作场景'}));home.prepend(picker);}
    const sel=picker.querySelector('select');
    sel.replaceChildren(...value.items.map(s=>el('option',{text:s.name,value:s.name})));sel.value=scene.name;
    sel.onchange=()=>switchTo(sel.value);
  }
  function editor(value,change,feedback) {
    const s=value.items.find(item=>item.name===value.active);
    const selected=el('select',{'aria-label':'编辑的场景'},...value.items.map(item=>el('option',{text:item.name,value:item.name})));
    selected.value=s.name;selected.onchange=()=>{value.active=selected.value;change();};
    const name=el('input',{type:'text',maxlength:24,'aria-label':'场景名称',placeholder:'场景名称'});
    function withName(action) {
      const text=name.value.trim();
      if(!text||value.items.some(item=>item.name===text)){feedback.textContent='请输入一个未使用的场景名称。';return;}
      action(text);value.active=text;change();
    }
    const actions=el('div',{class:'appearance-actions'},selected,name,btn('复制为新场景',()=>{
      if(value.items.length>=12){feedback.textContent='最多可保存 12 个场景。';return;}
      withName(text=>value.items.push({...structuredClone(s),name:text}));
    }),btn('改名',()=>withName(text=>s.name=text)));
    if(value.items.length>1)actions.append(btn('删除此场景',()=>{value.items=value.items.filter(item=>item!==s);value.active=value.items[0].name;change();}));
    function toggle(list,id){const pos=list.indexOf(id);if(pos<0)list.push(id);else list.splice(pos,1);}
    function move(id,to){const from=s.order.indexOf(id);if(from<0||to<0||to>=s.order.length||to===from)return;s.order.splice(from,1);s.order.splice(to,0,id);change();}
    const rows=el('div',{class:'scene-cards'});
    let dragged=null;
    s.order.forEach((id,index)=>{
      const visible=el('input',{type:'checkbox',checked:!s.hidden.includes(id),'aria-label':'显示'+cards[id],onchange:()=>{
        if(!visible.checked && s.hidden.length===ids.length-1){visible.checked=true;feedback.textContent='首页至少保留一张卡片。';return;}
        toggle(s.hidden,id);change();
      }});
      const width=el('select',{'aria-label':cards[id]+'宽度',onchange:()=>{toggle(s.half,id);change();}},
        el('option',{value:'full',text:'整行'}),el('option',{value:'half',text:'半行'}));width.value=s.half.includes(id)?'half':'full';
      const up=btn('↑',()=>move(id,index-1)),down=btn('↓',()=>move(id,index+1));
      up.disabled=index===0;down.disabled=index===ids.length-1;
      up.setAttribute('aria-label','上移'+cards[id]);down.setAttribute('aria-label','下移'+cards[id]);
      const row=el('div',{class:'scene-card',ondragover:e=>{if(dragged)e.preventDefault();},ondrop:e=>{e.preventDefault();if(dragged)move(dragged,index);}},
        el('span',{class:'scene-grip',text:'⠿',draggable:'true',title:'拖动调整顺序',ondragstart:e=>{dragged=id;e.dataTransfer.setData('text/plain',id);},ondragend:()=>{dragged=null;}}),
        el('label',{},visible,cards[id]),width,up,down);rows.append(row);
    });
    const toolbar=el('div',{class:'appearance-actions'},el('b',{text:'工具栏'}));
    for(const [id,text] of Object.entries(tools))toolbar.append(el('label',{},el('input',{type:'checkbox',checked:!s.hideTools.includes(id),onchange:()=>{toggle(s.hideTools,id);change();}}),text));
    return el('div',{class:'set-sec'},el('h4',{text:'工作场景与首页布局'}),actions,rows,toolbar,
      el('label',{},el('input',{type:'checkbox',checked:s.quiet,onchange:e=>{s.quiet=e.target.checked;change();}}),'隐藏桌宠提醒圆点'));
  }
  return {clean,apply,editor};
})();
