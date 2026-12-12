const fs = require('node:fs');
const path = require('node:path');

// 桌宠：AI 做的桌宠包（ZIP 里的 pet.json + 图集）可以自带动作和右键菜单，导入后也能在个性化里自己改。
// pet.json 新增（都可以不写）：
//   "actions": [{ "id": "dance", "label": "跳个舞", "row": 9, "seconds": 2, "say": ["看我转圈！"], "food": 0, "energy": -5 }]
//     id 用 pat / feed / play / rest 时是改内置动作的名字、动作行和台词
//   "menu": ["pat", "dance", "-", "feed", "rest"]      右键菜单的顺序，"-" 是分隔线
// 图集：每格 192×208、每行 8 格，标准 9 / 11 行，自定义动作可以放在后面的行，最多 16 行。
function edit(file, pairs) {
  // Windows 上取出来的文件是 CRLF 换行：统一成 LF 再找（多行的匹配才对得上）
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to, what] of pairs) {
    if (s.includes(to)) continue;
    if (!s.includes(from)) throw Error(path.basename(file) + ' changed shape (' + what + '); update tools/prepare-pet-actions.cjs');
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}

const CLEAN = `
  // pet.json 里的自定义动作和右键菜单：只留认得的字段，长度和数量都有上限
  const BUILT_IN=['pat','feed','play','rest'];
  function cleanBehavior(raw,rows=9){
    if(!raw||typeof raw!=='object')return null;
    const text=(v,max)=>typeof v==='string'?v.replace(/[\\u0000-\\u001f\\u007f]/g,'').trim().slice(0,max):'';
    const num=(v,min,max,fallback)=>Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback;
    const actions=[],ids=new Set();
    for(const a of Array.isArray(raw.actions)?raw.actions.slice(0,24):[]){
      const id=text(a?.id,32);
      if(!/^[\\w-]{1,32}$/.test(id)||id==='inbox'||ids.has(id))continue;
      const builtIn=BUILT_IN.includes(id),label=text(a.label,16);
      if(!builtIn&&!label)continue;
      const row=Number.isInteger(a.row)&&a.row>=0&&a.row<rows?a.row:(builtIn?undefined:3);
      const say=(Array.isArray(a.say)?a.say:[a.say]).map(x=>text(x,40)).filter(Boolean).slice(0,8);
      const item={id};if(label)item.label=label;if(row!==undefined)item.row=row;if(say.length)item.say=say;
      if(!builtIn){item.seconds=num(a.seconds,.5,10,1.5);const food=num(a.food,-50,50,0),energy=num(a.energy,-50,50,0);if(food)item.food=Math.round(food);if(energy)item.energy=Math.round(energy);}
      ids.add(id);actions.push(item);
    }
    const menu=[];
    for(const v of Array.isArray(raw.menu)?raw.menu.slice(0,32):[]){
      const id=text(v,32);
      if(id==='-'){if(menu.length&&menu[menu.length-1]!=='-')menu.push('-');}
      else if((BUILT_IN.includes(id)||ids.has(id))&&!menu.includes(id))menu.push(id);
    }
    while(menu[menu.length-1]==='-')menu.pop();
    const click=text(raw.click,32),out={actions,menu};
    if(click&&click!=='pat'&&(BUILT_IN.includes(click)||ids.has(click)))out.click=click;
        for(const key of ['idle','drag'])if(Number.isInteger(raw[key])&&raw[key]>=0&&raw[key]<rows)out[key]=raw[key];
    if(raw.roam===true)out.roam=true;
    return actions.length||menu.length||out.click||out.roam||out.idle!=null||out.drag!=null?out:null;
  }
`;

const EDITOR = `
      // 填过的 OpenAI 密钥存进指挥舱首页「AI 密钥」（加密保存），桌宠的 AI 形象、AI 动作以后都直接用
      async function rememberOpenAi(key){
        try{
          const r=await window.bt.aiKeySave({provider:'openai',name:'OpenAI（桌宠）',key,model:''});
          if(!r?.ok)throw Error(r?.error||'没有保存成功');
          savedOpenAi=(await window.bt.aiKeys()).find(k=>k.provider==='openai')||{mask:''};
          return true;
        }catch(e){feedback.textContent='密钥没有保存：'+e.message;return false;}
      }
      // 右键菜单：每一项的名字、做哪个动作、说什么，可以排顺序、删掉、加新动作（保存后生效）
      const ROW_NAMES=['待机','向右跑','向左跑','挥手','跳跃','第 6 行','睡觉','奔跑','吃东西'];
      const BUILT_IN_LABELS={pat:'摸摸头',feed:'喂小鱼',play:'玩毛线球',rest:'打个盹'};
      const BUILT_IN_ROWS={pat:3,feed:8,play:4,rest:6};
      function petMenuEditor(){
        const asset=selectedAsset;if(!asset)return null;
        // 内置的奶橘 / 柯基 / 蜜桃兔：复制一份到「我的桌宠」，就能随便加动作、改菜单
        if(asset.breed||!draft.petSkin){
          const copy=btn('复制成我的桌宠，自由加动作',()=>{
            const mine={id:crypto.randomUUID(),name:asset.name,png:asset.png,rows:asset.rows||9};
            staged.set(mine.id,mine);library.push({id:mine.id,name:mine.name});adopt(mine);
            feedback.textContent='已复制成「'+mine.name+'」，现在可以加动作、改右键菜单，保存后生效。';
          });
          return el('details',{class:'pet-ai pet-menu',open:true},el('summary',{text:'右键菜单和动作'}),
            el('p',{class:'muted',text:'内置桌宠先复制成自己的，就能加新动作、改名字和台词、排菜单顺序。'}),el('div',{class:'appearance-actions'},copy));
        }
        const rowsNow=()=>Math.max(9,Math.min(16,selectedAsset.rows||9)),rows=rowsNow();
        const behavior=asset.behavior||{actions:[],menu:[]};
        const byId=new Map((behavior.actions||[]).map(a=>[a.id,a]));
        let order=(behavior.menu||[]).filter(id=>id!=='-');
        if(!order.length)order=['pat','feed','play','rest',...(behavior.actions||[]).filter(a=>!BUILT_IN_LABELS[a.id]).map(a=>a.id)];
        const entries=order.map(id=>({id,...(byId.get(id)||{})}));
        let clickId=behavior.click||'pat';
        function commit(redraw){
          const actions=entries.map(e=>{const a={...e};if(BUILT_IN_LABELS[e.id]){if(a.label===BUILT_IN_LABELS[e.id])delete a.label;if(a.row===BUILT_IN_ROWS[e.id])delete a.row;}return a;});
          if(!entries.some(e=>e.id===clickId))clickId='pat';
          const next=PetLibrary.cleanBehavior({...behavior,actions,menu:entries.map(e=>e.id),click:clickId},rowsNow());
          selectedAsset={...selectedAsset,behavior:next||{actions:[],menu:[]}};staged.set(selectedAsset.id,selectedAsset);
          feedback.textContent='右键菜单已修改，保存后生效。';if(redraw)draw();
        }
        const rowOptions=()=>Array.from({length:rows},(_,i)=>el('option',{value:String(i),text:ROW_NAMES[i]||('第 '+(i+1)+' 行')}));
        const list=el('div',{class:'pet-menu-list'},...entries.map((e,i)=>{
          const name=el('input',{type:'text',maxlength:16,value:e.label||BUILT_IN_LABELS[e.id]||'','aria-label':'菜单名字',oninput:ev=>{e.label=ev.target.value.trim();commit();}});
          const motion=el('select',{'aria-label':'做哪个动作',onchange:ev=>{e.row=Number(ev.target.value);commit();}},...rowOptions());
          motion.value=String(Number.isInteger(e.row)?e.row:(BUILT_IN_ROWS[e.id]??3));
          const line=el('input',{type:'text',maxlength:40,value:(e.say||[])[0]||'',placeholder:BUILT_IN_LABELS[e.id]?'说的话（不填用默认）':'说的话（可不填）','aria-label':'说的话',oninput:ev=>{e.say=ev.target.value.trim()?[ev.target.value.trim()]:[];commit();}});
          const move=(d)=>{const j=i+d;if(j<0||j>=entries.length)return;[entries[i],entries[j]]=[entries[j],entries[i]];commit(true);};
          const up=btn('↑',()=>move(-1)),down=btn('↓',()=>move(1)),drop=btn('删除',()=>{entries.splice(i,1);commit(true);});
          up.disabled=i===0;down.disabled=i===entries.length-1;up.title='上移';down.title='下移';
          return el('div',{class:'pet-menu-row'},name,motion,line,el('span',{class:'pet-menu-move'},up,down,drop));
        }));
        const newId=()=>'a'+Math.random().toString(36).slice(2,10);
        // 左键点它做什么：菜单里任意一项（默认摸摸头）
        const clickSel=el('select',{'aria-label':'左键点它',onchange:e=>{clickId=e.target.value;commit();}},
          ...entries.map(e=>el('option',{value:e.id,text:e.label||BUILT_IN_LABELS[e.id]||e.id})));
        if(!entries.some(e=>e.id==='pat'))clickSel.prepend(el('option',{value:'pat',text:BUILT_IN_LABELS.pat}));
        clickSel.value=clickId;
        function preset(key,title){
          const sel=el('select',{'aria-label':title},el('option',{value:'',text:'默认'}),
            ...Array.from({length:rows},(_,i)=>el('option',{value:String(i),text:entries.find(e=>e.row===i)?.label||'图集动作 '+(i+1)})));
          sel.value=behavior[key]??'';
          sel.onchange=()=>{behavior[key]=sel.value===''?null:Number(sel.value);commit(false);};
          return label(title,sel);
        }
        const roam=el('input',{type:'checkbox','aria-label':'空闲时全屏漫游'});
        roam.checked=!!behavior.roam;
        roam.onchange=()=>{behavior.roam=roam.checked;commit(false);};
        const clicker=label('左键点击',clickSel);
        const add=btn('添加菜单项',()=>{entries.push({id:newId(),label:'新动作',row:3,seconds:1.5});commit(true);});
        // 做新动作：模板（免费、马上出来）或 AI 画（用自己的 OpenAI 密钥）。做好的动作接到图集后面，自动加进右键菜单
        async function grow(make,label,controls){
          controls.forEach(c=>c.disabled=true);save.disabled=true;
          try{
            const res=await make();
            selectedAsset={...selectedAsset,png:res.png,rows:res.rows};
            entries.push({id:newId(),label:label.slice(0,16),row:res.row,seconds:2});commit(true);
            feedback.textContent='新动作「'+label.slice(0,16)+'」已加进右键菜单，保存后生效。';
          }catch(e){feedback.textContent='没做成：'+e.message;}
          finally{controls.forEach(c=>c.disabled=false);save.disabled=false;}
        }
        const kinds=el('select',{'aria-label':'动作模板'},...Object.entries(PetLibrary.motions).map(([k,v])=>el('option',{value:k,text:v})));
        const fromTemplate=btn('用模板做新动作',()=>grow(()=>PetLibrary.addMotion(selectedAsset,kinds.value),PetLibrary.motions[kinds.value],[fromTemplate,kinds]));
        const wish=el('input',{type:'text',maxlength:60,placeholder:'例如，展开翅膀绕屏飞行','aria-label':'AI 动作描述'});
        // 密钥：用指挥舱首页「AI 密钥」里保存的 OpenAI 密钥；没有就在这里填一次，自动存进去，以后不用再填
        const aiKey=savedOpenAi?null:el('input',{type:'password',autocomplete:'off',placeholder:'OpenAI API 密钥','aria-label':'AI 动作密钥'});
        const fromAi=btn('AI 画动作',async()=>{
          const text=wish.value.trim(),model=selectedModel(),service=providerChoice.value;
          if(model===null)return;
          if(aiKey&&!providerChoice.value){
            const key=aiKey.value.trim();
            if(!key){feedback.textContent='请填写 OpenAI API 密钥，填一次就会保存在指挥舱里。';return;}
            if(!await rememberOpenAi(key))return;
          }
          feedback.textContent='AI 正在画 8 帧动作，可能要一两分钟，按你的 API 账号计费…';
          grow(()=>PetLibrary.addAiMotion(selectedAsset,text,service,model),text||'新动作',[fromAi,wish,...(aiKey?[aiKey]:[])]);
        },'primary');
        const full=rowsNow()>=16;if(full){fromTemplate.disabled=fromAi.disabled=true;}
        const makers=el('div',{class:'pet-menu-make'},
          el('div',{class:'appearance-actions'},el('b',{text:'做新动作'}),kinds,fromTemplate),
          el('div',{class:'appearance-actions'},el('b',{text:'AI 画动作'}),wish,aiKey,fromAi),
          el('p',{class:'muted',text:full?'图集已经有 16 行动作，不能再加新的了。':'动作名含「绕屏」或「喷火」可触发特效。待机图会发给所选服务，按账号计费。'},!full&&savedOpenAi?el('span',{class:'pet-saved-key',hidden:!!activeImage,text:'使用指挥舱里保存的 OpenAI 密钥（'+savedOpenAi.mask+'）。'}):null));
        const hidden=Object.keys(BUILT_IN_LABELS).filter(id=>!entries.some(e=>e.id===id));
        const restore=hidden.length?btn('加回内置动作',()=>{for(const id of hidden)entries.push({id});commit(true);}):null;
        return el('details',{class:'pet-ai pet-menu',open:true},el('summary',{text:'右键菜单和动作'}),
          el('p',{class:'muted',text:'关闭漫游时，桌宠会留在你放置的位置。'}),
          clicker,preset('idle','待机'),preset('drag','拖动'),label('空闲时全屏漫游',roam),
          el('h4',{text:'右键菜单'}),el('p',{class:'muted',text:'依次设置菜单名称、对应动作和台词。台词留空时使用默认内容。'}),list,el('div',{class:'appearance-actions'},add,restore),makers);
      }
`;

module.exports = function preparePetActions(ui) {
  edit(path.join(ui, 'pet-library.js'), [
    ["  function canvas(w,h){", CLEAN + fs.readFileSync(path.join(__dirname, 'assets', 'pet-motions.js'), 'utf8') + "  function canvas(w,h){", 'cleanBehavior + motions'],
    ["      if(bitmap.width!==1536 || ![1872,2288].includes(bitmap.height))throw Error('支持 8×9 或 8×11 的标准 Codex 宠物图集。');",
     "      if(bitmap.width!==1536 || bitmap.height%208 || bitmap.height/208<9 || bitmap.height/208>16)throw Error('支持每行 8 格、9～16 行的宠物图集（每格 192×208）。');", 'pack size'],
    ["      return skin(meta.displayName||meta.id,atlas);",
     "      const behavior=cleanBehavior(meta,rows);\n      return {...skin(meta.displayName||meta.id,atlas),rows,...(behavior?{behavior}:{})};", 'pack behavior'],
    ["    if(!key.trim())throw Error('请输入自己的 OpenAI API 密钥。');\n", "    // 密钥可以不填：主程序用首页「AI 密钥」里保存的 OpenAI 密钥\n", 'portrait key optional'],
    ["  return {photo,portrait,builtin,breeds,pack,get,commit,list};", "  return {photo,portrait,builtin,breeds,pack,get,commit,list,cleanBehavior,motions:MOTIONS,addMotion,addAiMotion};", 'export'],
  ]);
  edit(path.join(ui, 'personalize.js'), [
    ["        const key=JSON.stringify([p.pet,p.name,p.size,p.left,id,quiet]);",
     "        const behavior=asset?.behavior?JSON.stringify(asset.behavior):'';\n        const key=JSON.stringify([p.pet,p.name,p.size,p.left,id,quiet,behavior,(asset?.png||'').length,(asset?.png||'').slice(-64)]);", 'update key'],
    ["        const ok=await window.bt.configurePet(p.pet,p.name,p.size,p.left,lastSkin===id?null:(asset?.png||''),quiet);",
     "        // 同一只桌宠加了新动作，图集变了也要重发（以前只在换桌宠时发图）\n        const png=asset?.png||'',samePng=lastSkin===id&&lastPetPng===png;\n        const ok=await window.bt.configurePet(p.pet,p.name,p.size,p.left,samePng?null:png,quiet,behavior);", 'configure'],
    ["        if(ok){lastSettings=key;lastSkin=p.pet?id:null;}", "        if(ok){lastSettings=key;lastSkin=p.pet?id:null;lastPetPng=p.pet?png:'';}", 'remember png'],
    ["  let saved=load(), updateTimer, revision=0, lastSettings='', lastSkin=null;", "  let saved=load(), updateTimer, revision=0, lastSettings='', lastSkin=null, lastPetPng='';", 'png state'],
    ["        if(staged.size)await PetLibrary.commit(staged.values(),[]);",
     "        if(selectedAsset&&staged.has(selectedAsset.id))currentAsset=selectedAsset=staged.get(selectedAsset.id);\n        if(staged.size)await PetLibrary.commit(staged.values(),[]);", 'save'],
    ["            try{if(bmp.width!==768||![936,1144].includes(bmp.height))throw Error('桌宠图集尺寸无效。');}\n            finally{bmp.close();}\n            asset={id:crypto.randomUUID(),name:String(embedded.name||next.name).slice(0,48),png:embedded.png};",
     "            let rows=9;\n            try{if(bmp.width!==768||bmp.height%104||bmp.height/104<9||bmp.height/104>16)throw Error('桌宠图集尺寸无效。');rows=bmp.height/104;}\n            finally{bmp.close();}\n            const behavior=PetLibrary.cleanBehavior(embedded.behavior,rows);\n            asset={id:crypto.randomUUID(),name:String(embedded.name||next.name).slice(0,48),png:embedded.png,rows,...(behavior?{behavior}:{})};", 'theme import'],
    ["{petAsset:{name:selectedAsset.name,png:selectedAsset.png}}", "{petAsset:{name:selectedAsset.name,png:selectedAsset.png,...(selectedAsset.behavior?{behavior:selectedAsset.behavior}:{})}}", 'theme export'],
    ["      function adopt(asset){", EDITOR + "      function adopt(asset){", 'editor'],
    ["            el('p',{class:'muted',text:'左键摸摸，拖动挪位置，右键喂食、玩耍或休息。'}),ai,",
     "            el('p',{class:'muted',text:'左键摸摸，拖动挪位置，右键喂食、玩耍或休息。'}),petMenuEditor(),ai,", 'editor place'],
    ["    try{library=await PetLibrary.list();", "    let savedOpenAi=null;\n    try{savedOpenAi=(await window.bt.aiKeys?.()||[]).find(k=>k.provider==='openai')||null;}catch{}\n    try{library=await PetLibrary.list();", 'saved key'],
    ["      const secret=el('input',{type:'password',autocomplete:'off',placeholder:'OpenAI API 密钥','aria-label':'图像 API 密钥'});",
     "      const secret=el('input',{type:'password',autocomplete:'off',placeholder:savedOpenAi?'已用指挥舱保存的密钥（'+savedOpenAi.mask+'），不用填':'OpenAI API 密钥（填一次就保存）','aria-label':'图像 API 密钥'});", 'portrait key field'],
    ["        if(!file||!secret.value.trim()){feedback.textContent='请先选择参考照片并填写密钥。';return;}",
     "        if(!file||(!secret.value.trim()&&!savedOpenAi)){feedback.textContent='请先选择参考照片并填写密钥。';return;}\n        if(secret.value.trim()&&!await rememberOpenAi(secret.value.trim()))return;", 'portrait key check'],
    ["          const pending=PetLibrary.portrait(file,secret.value);secret.value='';",
     "          const pending=PetLibrary.portrait(file,'');secret.value='';", 'portrait use saved'],
    ["        el('p',{class:'muted',text:'点击上传后，照片将发送给 OpenAI，按你的 API 账号计费。密钥仅用于本次生成。'}),",
     "        el('p',{class:'muted',text:'点击上传后，照片将发送给 OpenAI，按你的 API 账号计费。密钥保存在指挥舱首页「AI 密钥」里（加密），以后不用再填。'}),", 'portrait note'],
  ]);
  const css = path.join(ui, 'personalize.css');
  let c = fs.readFileSync(css, 'utf8').replace(/\r\n/g, '\n');
  if (!c.includes('.pet-menu-row')) {
    c += `
/* 桌宠右键菜单编辑：一行一项（名字 / 动作 / 说的话 / 排序删除） */
.pet-menu-list { display:grid; gap:6px; margin:8px 0 }
.pet-menu-row { display:grid; grid-template-columns:minmax(80px,1fr) minmax(86px,.8fr) minmax(120px,1.6fr) auto; gap:6px; align-items:center }
.appearance-fields .pet-menu-row input, .pet-menu-row select { width:100%; max-width:none; min-width:0; min-height:32px; border-radius:10px; border:1px solid var(--g-edge-2); background:var(--reading-surface); color:var(--g-ink); padding:3px 8px; font:inherit; font-size:12.5px }
.pet-menu-move { display:flex; gap:4px }
.pet-menu-make { display:grid; gap:8px; margin-top:12px; padding-top:10px; border-top:1px solid var(--g-edge-2) }
.pet-menu-make .appearance-actions > b { min-width:5.5em; font-weight:600; color:var(--g-ink-2) }
.pet-menu-make input, .pet-menu-make select { min-height:32px; border-radius:10px; border:1px solid var(--g-edge-2); background:var(--reading-surface); color:var(--g-ink); padding:3px 9px; font:inherit; font-size:12.5px }
.appearance-fields .pet-menu-make input[type=text] { flex:1; min-width:12em; max-width:none }
:root[data-theme] body .pet-menu-move .btn { min-width:0; height:30px; padding:0 9px; font-size:12px }
`;
    fs.writeFileSync(css, c);
  }
};
