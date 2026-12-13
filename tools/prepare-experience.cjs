'use strict';
const fs=require('node:fs'),path=require('node:path');
// 只在同一次输入法提交中忽略重复通知，不保留输入内容。
function compositionFilter(){
  let lastTarget=null,lastType='',lastSignature=0,lastTime=-Infinity,reset;
  return e=>{
    if(!e.data || e.isComposing || (e.type==='input' && !['insertText','insertFromComposition'].includes(e.inputType)))return 0;
    const length=Array.from(e.data).length;
    // 等长的不同输入（例如中文后紧接标点）也应分别计数。仅在去重窗口内比较指纹。
    let signature=0;
    for(let i=0;i<e.data.length;i++)signature=signature*65537+e.data.charCodeAt(i)>>>0;
    const duplicate=lastTarget===e.target && lastType!==e.type && lastSignature===signature &&
      e.timeStamp>=lastTime && e.timeStamp-lastTime<30;
    clearTimeout(reset);
    lastTarget=duplicate?null:e.target;
    reset=setTimeout(()=>{lastTarget=null;lastSignature=0;},30);
    lastType=e.type;lastSignature=signature;lastTime=e.timeStamp;
    return duplicate?0:length;
  };
}

// 媒体和正文常在一个容器内，只剔除非正文子节点，保留图注。
function voiceBody(el){
  const skip='img,video,audio,time,button,[role="button"],[hidden],[aria-hidden="true"],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i],[data-tr-owned]';
  const attachment='[class*="attachment" i]';
  const caption='[class*="caption" i],figcaption';
  const lines=[];
  let current='';
  function flush(force=false){
    if(force||current.trim())lines.push(current.trim());
    current='';
  }
  function walk(node,inAttachment){
    if(node.nodeType===3){
      if(!inAttachment)current+=node.nodeValue;
      return;
    }
    if(node.nodeType!==1 || node.matches(skip))return;
    const css=getComputedStyle(node);
    if(css.display==='none'||css.visibility==='hidden'||css.visibility==='collapse'||css.contentVisibility==='hidden')return;
    const isCaption=node.matches(caption);
    const suppress=!isCaption && (inAttachment||node.matches(attachment));
    if(node.localName==='br'){if(!suppress)flush(true);return;}
    const block=isCaption||['block','flex','grid','list-item','table-row','flow-root'].includes(css.display);
    if(block)flush();
    for(const child of node.childNodes)walk(child,suppress);
    if(block)flush();
  }
  if(el.closest(skip))return '';
  walk(el,false);flush();
  return lines.join(String.fromCharCode(10)).trim();
}
module.exports=function prepare(directory){
  function modify(file,pairs){
    const p=path.join(directory,file);
    let s=fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
    for(const [a,b] of pairs){
      if(!s.includes(a))throw Error(file+' missing anchor '+a);
      s=s.replace(a,b);
    }
    new (require('node:vm').Script)(s,{filename:file});
    fs.writeFileSync(p,s);
  }
  fs.appendFileSync(path.join(directory,'ui/personalize.css'),
    fs.readFileSync(path.join(__dirname,'assets/settings-controls.css'),'utf8'));
  fs.appendFileSync(path.join(directory,'ui/glass.css'),`
:root { --rim: 2px; }
body:not(.win-max):not(.no-round):not(.menu-window)::before {
  background:linear-gradient(135deg,var(--g-a2),var(--g-a1)); opacity:.34;
}
body:not(.win-max):not(.no-round):not(.menu-window)::after,
body:not(.win-max):not(.no-round):not(.menu-window) .app::after { display:none; }
.modal :is(.pet-ai,.ai-key-proxy) > summary { display:flex; align-items:center; justify-content:space-between; min-height:32px; font-size:13px; color:var(--g-ink,var(--ink)); font-weight:600; cursor:pointer; list-style:none }
.modal :is(.pet-ai,.ai-key-proxy) > summary::after { content:""; width:7px; height:7px; margin-right:6px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg) }
.modal :is(.pet-ai,.ai-key-proxy)[open] > summary::after { transform:rotate(225deg) }
:root body .modal .ai-key-proxy input:not(:focus) { border:1px solid var(--g-edge-2,var(--line-2)); background:var(--reading-canvas,var(--fill)); color:var(--g-ink,var(--ink)); border-radius:10px }
.modal .pet-ai[open] > summary { margin-bottom:6px }
.modal .pet-ai .setrow { min-height:48px; padding-block:7px }
.modal .pet-ai h4 { margin:16px 0 4px }
.modal .pet-ai .muted { margin-bottom:8px; overflow-wrap:anywhere }
.modal .pet-ai .appearance-actions { row-gap:8px }
.modal .pet-ai .appearance-actions input[type=password] { flex:1 1 148px; min-width:0; max-width:100% }
.modal .pet-ai .pet-menu-make input[type=text] { min-width:0; flex:2 1 180px }
.modal .pet-ai .pet-menu-make { gap:12px }
.modal .pet-ai .pet-menu-row { grid-template-columns:minmax(0,1fr) minmax(0,.9fr) minmax(0,1.55fr) auto; gap:8px }
:root body .modal .pet-menu-row :is(select,input[type=text]) { min-width:0; width:100%; max-width:100%; box-sizing:border-box }
.modal .appearance-fields,.modal .appearance-fields .set-sec { min-width:0; grid-template-columns:minmax(0,1fr) }
.modal .modal-actions:has(.feedback) { align-items:center; flex-wrap:wrap }
.modal-actions .feedback { margin:0 auto 0 0; min-width:0; flex:1 1 180px; font-size:12px; line-height:1.5; max-height:4.5em; overflow:auto; overflow-wrap:anywhere; color:var(--g-ink-2,var(--ink-2)) }
.modal-actions .feedback:empty { display:none }
@media(max-width:650px){
 .modal .pet-ai .pet-menu-row { grid-template-columns:repeat(2,minmax(0,1fr)); padding:8px 0; border-bottom:1px solid var(--line) }
 .modal .pet-menu-move { justify-content:flex-end }
 .modal-actions .feedback { flex-basis:100% }
}
.pet-ai textarea { font:inherit; line-height:1.6; box-sizing:border-box; width:100%; padding:9px; resize:vertical; color:inherit; background:var(--reading-surface); border:1px solid var(--g-edge-2); border-radius:8px; }
`);
  modify('patch/inject/bt-runtime.js',[
    ["if (any) post({ id: 0, op: 'hello'",`if(any && TOP && !globalThis.__petCountInstalled){
    globalThis.__petCountInstalled=true;
    // Only the IME busy flag crosses the bridge. Never send composition text.
    let imeBusy=false,imeLast=0;
    function imeState(active){
      const now=performance.now();
      if(active===imeBusy&&(!active||now-imeLast<1000))return;
      imeBusy=active;imeLast=now;
      post({id:0,op:'imeState',data:{active}});
    }
    for(const name of ['compositionstart','compositionupdate','compositionend']){
      document.addEventListener(name,e=>{
        // Chromium may mark the final compositionend untrusted after a trusted start.
        if(name==='compositionend'){if(imeBusy)imeState(false);}
        else if(e.isTrusted&&document.hasFocus())imeState(true);
      },true);
    }
    window.addEventListener('blur',()=>imeState(false));
    window.addEventListener('pagehide',()=>imeState(false));
    let count=0,timer;
    const committed=(${compositionFilter.toString()})();
    const composing=new WeakSet();
    const record=e=>{
      const el=e.target;
      if(!document.hasFocus()||!el?.matches?.('textarea,[contenteditable=true],[contenteditable=""]')||
         el.closest('[autocomplete="one-time-code"],[autocomplete*="password"],[aria-secret=true]'))return;
      if(e.type==='input'){
        if(!e.isTrusted)return;
        if(e.isComposing){composing.add(el);return;}
      }else{
        // Chromium 有时仅将前面的组合输入标为可信。未见真实输入时不接受合成的结束事件。
        const seen=composing.delete(el);
        if(!seen&&!e.isTrusted)return;
      }
      const length=committed(e);
      if(!length)return;
      count=Math.min(500,count+length);
      if(!timer)timer=setTimeout(()=>{post({id:0,op:'petTyping',data:{count}});count=0;timer=null;},1500);
    };
    document.addEventListener('input',record,true);
    document.addEventListener('compositionend',record,true);
  }
  if (any) post({ id: 0, op: 'hello'`]
  ]);
  modify('ui/app.js',[
    ["    {id:'moveLeft',label:'向左移动'", "    {id:'manageTab',label:'标签管理',sub:[{id:'moveLeft',label:'向左移动'"],
    ["{id:'pinIcon',label:'更改图标…',icon:I.image},", "{id:'pinIcon',label:'更改图标…',icon:I.image}]},"],
    ["    aiKeysChip(), scanChip());",`    aiKeysChip(), scanChip());
  for(const chip of $('engines').children){
    if(chip.classList.contains('ok')&&!chip.classList.contains('ai-keys-chip'))chip.classList.add('engine-ready');
    if(!chip.classList.contains('ok')&&!chip.classList.contains('ai-keys-chip')&&chip.querySelector('span')?.textContent==='未连接')chip.classList.add('engine-attention');
  }`],
    ["    open && w.tabId === S.activeId ? { id: 'repairInput'",`    open && !w.ordinary && ['chrome','ads','bit'].includes(w.type) ? { id:'reloadPatch',icon:I.gear,label:'重新载入补丁' } : null,
    open && w.tabId === S.activeId ? { id: 'repairInput'`],
    ["  else if (id === 'repairInput')",`  else if (id === 'reloadPatch') {
    const target=navState?.active;
    if(!target || S.activeId!==w.tabId || navState.tabId!==w.tabId){status('请先切换到这个窗口，等网页打开后再试。');return;}
    if(!await confirmBox('重新载入补丁？',[el('p',{text:'将刷新「'+nm(w)+'」当前标签页，未发送的文字可能丢失。请先保存输入内容。其他标签页不受影响。'})],'重新载入'))return;
    try{
      if(await api.nav('reloadPatch',{tabId:w.tabId,target}))status('正在刷新当前网页并重新载入补丁…');
      else status('未刷新。请确认当前标签页没有切换，且补丁已启用。');
    }catch{status('网页暂时没有响应，请稍后重试。');}
  }
  else if (id === 'repairInput')`],
    ["$('modalTitle').textContent = title;", "if(title instanceof Node)$('modalTitle').replaceChildren(title);else $('modalTitle').textContent=title;"],
    ["async function bitSettings() {",`function clientEntry(text,launch){
  const button=btn(text,async()=>{
    if(button.disabled)return;
    button.disabled=true;
    try{await launch()}catch{status('打开失败，请检查客户端是否正在运行。')}finally{button.disabled=false}
  });
  const row=el('span',{},el('span',{text:text.slice(2).trim()}),button);
  row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap';
  return row;
}
async function bitSettings() {`],
    ["openModal('比特浏览器', [url.node", "openModal(clientEntry('打开比特浏览器',()=>api.bitEditor()), [url.node"],
    ["openModal('AdsPower', [url.node", "openModal(clientEntry('打开 AdsPower',()=>api.openAdsClient()), [url.node"],
    ["if (ev.key === 'Escape' && !$('modalRoot').hidden) closeModal(null);",
     "if (ev.key === 'Escape' && !ev.isComposing && !$('modalRoot').hidden && !(CSS.supports('selector(select:open)') && document.querySelector('#modalBody select:open'))) closeModal(null);"],
    ["const action = await ctxMenu(tab.pinId ? [",`const structure={id:'structure',label:'导出当前页面结构（不含正文）',enabled:tab.id===navState?.active};
  const action = await ctxMenu(tab.pinId ? [structure,`],
    ["[{id:'pin',label:'固定标签页'}]", "[structure,{id:'pin',label:'固定标签页'}]"],
    ["if (action==='moveLeft')",`if(action==='structure'){
    const data=await request('structure');
    if(typeof data!=='string'||!data.startsWith('{'))return status('无法导出，请选中已加载的网页重试');
    const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
    const a=document.createElement('a');a.download='页面结构.json';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);return;
  }
  if (action==='moveLeft')`]
  ]);
  modify('patch/contentscript/wbx-translate.js',[
    ['const original = el => {',`${voiceBody.toString()}
    const original = el => {
        if(location.hostname==='voice.google.com' && el?.closest?.('gv-text-message-item,gv-message-item'))return clean(voiceBody(el));`],
    ['const EXTRA_TEXT = \'gv-text-message-item .content,',`const EXTRA_TEXT = 'gv-text-message-item .text,gv-message-item .message-text,gv-text-message-item [class*="caption" i],gv-message-item [class*="caption" i],gv-message-item figcaption,gv-text-message-item figcaption,gv-text-message-item .content,`],
    ["if (!pofWhole.has(el) && ", "if (location.hostname!=='voice.google.com' && !pofWhole.has(el) && "],
    ["if (!pofWhole.has(el) && ", "if (!(location.hostname==='voice.google.com' && el.matches(EXTRA_TEXT)) && !pofWhole.has(el) && "],
    ['if (!(el.closest(EXTRA_ROW) || inGeneric)) return false;',`if (!(el.closest(EXTRA_ROW) || inGeneric)) return false;
            if(location.hostname==='voice.google.com'){
                const row=el.closest('gv-text-message-item,gv-message-item');
                if(!row || el===row || (el.closest('[class*="attachment" i]')&&!el.closest('[class*="caption" i],figcaption')) || el.closest('time,button,[role="button"],[hidden],.cdk-visually-hidden,.visually-hidden,.sr-only,[class*="timestamp" i]'))return false;
                const box=el.getBoundingClientRect();
                if(box.width<=2 || box.height<=2 || getComputedStyle(el).visibility==='hidden')return false;
                // 一个消息正文仅插入一份译文，图注已由外层正文合并。
                const parentBody=el.parentElement?.closest('.content,.message-text,.text');
                if(parentBody && row.contains(parentBody) && parentBody.matches(EXTRA_TEXT) && !parentBody.closest('[class*="attachment" i]'))return false;
                if(!voiceBody(el))return false;
                if(!el.innerText?.trim())return false;
            }`]
  ]);
  modify('ui/pet-library.js',[
    ['function portrait(file,key)',"function portrait(file,key,style='',model='')"],
    ['generatePetPortrait(key.trim(),png)','generatePetPortrait(key.trim(),png,style,model)'],
    ["+' · Q版'", "+(style?' · 定制':' · Q版')"]
  ]);
  modify('ui/personalize.js',[
    ['let savedOpenAi=null;',`let customImages=[],activeImage='',description='';
    try{customImages=(await window.bt.aiKeys?.()||[]).filter(k=>k.provider==='custom'&&k.apiFormat==='chat');}catch{}
    const modelStore='cmd:pet-image-models:v1',petModelChoices=new Map();
    const services=['',...customImages.map(k=>'@saved:'+k.id)];
    try{
      const last=JSON.parse(localStorage.getItem(modelStore)||'{}');
      if(services.includes(last.service))activeImage=last.service;
      for(const s of services)if(typeof last.models?.[s]==='string')petModelChoices.set(s,last.models[s]);
    }catch{}
    let savedOpenAi=null;`],
    ["localStorage.setItem(key,JSON.stringify(draft));saved=draft;",`localStorage.setItem(key,JSON.stringify(draft));saved=draft;
        const remembered=[...petModelChoices].filter(([,m])=>m.length<=200&&!/\\s/.test(m)&&!m.includes('://'));
        localStorage.setItem(modelStore,JSON.stringify({service:activeImage,models:Object.fromEntries(remembered)}));`],
    ["const secret=el('input'",`const providerChoice=el('select',{'aria-label':'桌宠图像服务'},
        el('option',{value:'',text:'OpenAI'}),
        ...customImages.map(k=>el('option',{value:'@saved:'+k.id,text:k.name,title:k.name+' · '+k.model+' · '+k.baseUrl})));
      providerChoice.value=activeImage;
      const modelSelect=el('select',{'aria-label':'桌宠图像模型'});
      const modelInput=el('input',{type:'text',maxlength:200,placeholder:'服务商提供的模型 ID','aria-label':'自定义图像模型 ID'});
      const manualRow=label('自定义模型 ID',modelInput);
      function showModels(){
        providerChoice.title=providerChoice.selectedOptions[0]?.title||'OpenAI';
        const profile=customImages.find(k=>'@saved:'+k.id===activeImage);
        const ids=profile?[...new Set(customImages.filter(k=>k.baseUrl===profile.baseUrl).map(k=>k.model).filter(Boolean))]:['gpt-image-2.5-sunburst','gpt-image-2.6-sunburst'];
        const current=petModelChoices.get(activeImage)||'';
        modelSelect.replaceChildren(el('option',{value:'',text:profile?'跟随密钥 · '+profile.model:'自动选择'}),
          ...ids.map(m=>el('option',{value:m,text:m})),el('option',{value:'@manual',text:'手动输入模型 ID…'}));
        modelSelect.value=current&&!ids.includes(current)?'@manual':current;
        modelInput.value=modelSelect.value==='@manual'?current:'';
        manualRow.hidden=modelSelect.value!=='@manual';
        modelSelect.title=modelSelect.selectedOptions[0].text;
      }
      function selectedModel(){
        const value=modelSelect.value==='@manual'?modelInput.value.trim():modelSelect.value;
        if(modelSelect.value==='@manual'&&(!value||/\\s/.test(value)||value.includes('://'))){
          feedback.textContent='请填写服务商提供的图像模型 ID。';modelInput.focus();return null;
        }
        return value;
      }
      modelSelect.onchange=()=>{
        manualRow.hidden=modelSelect.value!=='@manual';
        modelSelect.title=modelSelect.selectedOptions[0].text;
        petModelChoices.set(activeImage,manualRow.hidden?modelSelect.value:modelInput.value.trim());
        if(!manualRow.hidden)modelInput.focus();
      };
      modelInput.oninput=()=>petModelChoices.set(activeImage,modelInput.value.trim());
      showModels();
      const effect=el('textarea',{maxlength:600,rows:3,placeholder:'效果描述，例如水彩写实、自然比例、待机时收起翅膀。留空使用默认 Q 版。','aria-label':'桌宠效果描述'});
      effect.value=description;effect.oninput=()=>description=effect.value;
      providerChoice.onchange=()=>{
        activeImage=providerChoice.value;showModels();
        const actionKey=fields.querySelector('[aria-label="AI 动作密钥"]');
        for(const input of [secret,actionKey])if(input){input.hidden=!!activeImage;if(activeImage)input.value='';}
        const hint=fields.querySelector('.pet-saved-key');
        if(hint)hint.hidden=!!activeImage;
      };
      const secret=el('input'`],
    ["const reference=el('input'",`secret.hidden=!!activeImage;
      const reference=el('input'`],
    ['!secret.value.trim()&&!savedOpenAi','!activeImage&&!secret.value.trim()&&!savedOpenAi'],
    ["const file=reference.files[0];","const file=reference.files[0],model=selectedModel(),service=activeImage;if(model===null)return;"],
    ["PetLibrary.portrait(file,'')","PetLibrary.portrait(file,service,description.trim(),model)"],
    ["const fromAi=btn(","if(aiKey)aiKey.hidden=!!activeImage;\n        const fromAi=btn("],
    ['正在生成 Q 版形象','正在生成桌宠形象'],
    ['用 AI 按照片重绘 Q 版形象','AI 定制形象与风格'],
    ['点击上传后，照片将发送给 OpenAI','参考照片会发给所选服务。自定义接口需支持 /images/edits 和透明 PNG'],
    ["el('div',{class:'appearance-actions'},secret,reference", "effect,el('div',{class:'appearance-actions'},secret,reference"],
    ['petMenuEditor(),ai,', "label('图像与动作服务',providerChoice),label('图像模型',modelSelect),manualRow,el('p',{class:'muted',text:'形象与动作共用此模型。手动指定后，生成失败不会自动切换模型。'}),petMenuEditor(),ai,"],
    [",\n        feedback);\n    }\n    draw();",");\n    }\n    draw();"],
    ["openModal('个性化',fields,[btn","openModal('个性化',fields,[feedback,btn"],
    ["importPet('导入宠物包','pack','.zip'),",`importPet('导入宠物包','pack','.zip'),btn('导出桌宠和动作',async()=>{
                try{
                  const asset=selectedAsset;
                  if(!asset?.png)throw Error('请先选择桌宠');
                  const image=new Image();image.src=asset.png;await image.decode();
                  const atlas=document.createElement('canvas');atlas.width=1536;atlas.height=image.height*2;
                  const ctx=atlas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0,atlas.width,atlas.height);
                  const png=await new Promise(resolve=>atlas.toBlob(resolve,'image/png'));
                  const meta={displayName:asset.name||draft.name,spritesheetPath:'spritesheet.png',...PetLibrary.cleanBehavior(asset.behavior,image.height/104)};
                  const zip=fflate.zipSync({'pet.json':new TextEncoder().encode(JSON.stringify(meta)),'spritesheet.png':new Uint8Array(await png.arrayBuffer())},{level:0});
                  const url=URL.createObjectURL(new Blob([zip],{type:'application/zip'}));
                  const a=document.createElement('a');a.download='桌宠.zip';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
                }catch(e){feedback.textContent='导出失败：'+e.message;}
              }),`]
  ]);
};

module.exports.compositionFilter=compositionFilter;
module.exports.voiceBody=voiceBody;
