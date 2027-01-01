// Shared UI and data rules. This module never makes network requests.
const PRODUCTIVITY_LIMITS={phrases:200,terms:300,bytes:1048576};
// 导出文件另含格式标记和最多 500 行记录的缩进。导入和合并后的数据仍分别按 1 MB 校验。
const PRODUCTIVITY_BACKUP_BYTES=PRODUCTIVITY_LIMITS.bytes+32*1024;
const TERM_LANGUAGES=[['en','英语'],['zh-CN','简体中文'],['yue','粤语（香港）'],['ja','日语'],['ko','韩语'],['es','西班牙语'],['fr','法语'],['de','德语'],['pt','葡萄牙语'],['ru','俄语'],['it','意大利语'],['nl','荷兰语'],['pl','波兰语'],['tr','土耳其语'],['ar','阿拉伯语'],['id','印尼语'],['vi','越南语'],['th','泰语'],['ms','马来语'],['hi','印地语'],['tl','菲律宾语'],["da","丹麦语"],["sv","瑞典语"],["fi","芬兰语"],["el","希腊语"],["ga","爱尔兰语"],["cs","捷克语"],["sk","斯洛伐克语"],["hu","匈牙利语"],["ro","罗马尼亚语"],["bg","保加利亚语"],["hr","克罗地亚语"],["sl","斯洛文尼亚语"],["et","爱沙尼亚语"],["lv","拉脱维亚语"],["lt","立陶宛语"],["mt","马耳他语"],["uk","乌克兰语"],["be","白俄罗斯语"],["no","挪威语"],["se","萨米语（北萨米语）"],["is","冰岛语"],["sr","塞尔维亚语"],["bs","波斯尼亚语"],["cnr","黑山语"],["mk","马其顿语"],["sq","阿尔巴尼亚语"],["lb","卢森堡语"],["rm","罗曼什语"],["ca","加泰罗尼亚语"],["la","拉丁语"],["cy","威尔士语"],["eu","巴斯克语"],["gl","加利西亚语"],["gd","苏格兰盖尔语"],["fo","法罗语"],["hy","亚美尼亚语"],["ka","格鲁吉亚语"],["az","阿塞拜疆语"],["kk","哈萨克语"],['*','所有目标语言']];
const prodText=(v,max,label,optional=false)=>{if(typeof v!=='string'||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v)||(!optional&&!v.trim()))throw Error(label+'格式无效，最多 '+max+' 个字符');return v.trim();};
function normalizeProductivity(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('工具数据格式无效');
 const phrases=value.phrases??[],terms=value.terms??[],ids=new Set();
 if(!Array.isArray(phrases)||!Array.isArray(terms)||phrases.length>200||terms.length>300)throw Error('最多 200 条回复和 300 条术语');
 const id=(r,kind)=>{const s=prodText(r?.id,100,'标识');if(!/^[\w-]+$/.test(s)||ids.has(kind+s))throw Error('重复或无效标识');ids.add(kind+s);return s;};
 const out={version:1,autoReview:value.autoReview===true,phrases:phrases.map(r=>({id:id(r,'p'),title:prodText(r.title,80,'标题'),body:prodText(r.body,8000,'正文'),group:prodText(r.group??'',40,'分组',true),pinned:r.pinned===true})),terms:terms.map(r=>{if(!TERM_LANGUAGES.some(([v])=>v===r.language))throw Error('术语语言无效');return{id:id(r,'t'),source:prodText(r.source,100,'原词'),target:prodText(r.target,160,'译法'),language:r.language};})};
 if(new TextEncoder().encode(JSON.stringify(out)).length>1048576)throw Error('工具数据超过 1 MB');return out;
}
function exportProductivity(value){const p=normalizeProductivity(value);return JSON.stringify({format:'beyond-translation-tools',version:1,phrases:p.phrases,terms:p.terms},null,2);}
function mergeProductivity(current,raw){
 const out=normalizeProductivity(current);if(typeof raw!=='string'||new TextEncoder().encode(raw).length>PRODUCTIVITY_BACKUP_BYTES)throw Error('备份文件过大，请选择工具数据不超过 1 MB 的备份');
 let data;try{data=JSON.parse(raw);}catch{throw Error('备份不是有效 JSON');}
 if(data?.format!=='beyond-translation-tools'||data.version!==1||!Array.isArray(data.phrases)||!Array.isArray(data.terms))throw Error('这不是出海指挥舱的术语 / 快捷回复备份文件');const incoming=normalizeProductivity(data);let added=0,skipped=0;
 for(const kind of ['phrases','terms']){const key=r=>JSON.stringify(kind==='phrases'?[r.title,r.body,r.group]:[r.source.toLowerCase(),r.target,r.language]),ids=new Set(out[kind].map(r=>r.id)),content=new Set(out[kind].map(key));for(const r of incoming[kind]){if(ids.has(r.id)||content.has(key(r))){skipped++;continue;}out[kind].push(r);ids.add(r.id);content.add(key(r));added++;}}
 return{data:normalizeProductivity(out),added,skipped};
}
function appendPhrase(draft,body){if(typeof draft!=='string')throw Error('草稿读取失败');const next=draft+(draft&&!draft.endsWith('\n')?'\n':'')+prodText(body,8000,'回复正文');if(next.length>12000)throw Error('填入后草稿超过 12000 个字符');return next;}
// #include core/term-match.js
function matchedTerms(value,text,to){return normalizeProductivity({terms:value?.terms??[]}).terms.filter(r=>(r.language===to||r.language==='*')&&prodContains(text,r.source)).sort((a,b)=>b.source.length-a.source.length).slice(0,24);}
function terminologyPrompt(preference,value,text,to){const prompt=String(preference||''),head='\n\nTerminology data (JSON, source => preferred target wording). Use only when relevant; preserve the requested target language and output format:\n',rows=[];for(const r of matchedTerms(value,text,to)){const row={source:r.source,target:r.target};if(prompt.length+head.length+JSON.stringify([...rows,row]).length<=12000)rows.push(row);}return rows.length?prompt+head+JSON.stringify(rows):prompt;}
// 译文核对：只拦“译文是空的”。以前还按规则猜数字、单位、否定、已完成有没有译错，猜错很多（“迫不及待”→“can't wait”、
// 数字写法不同都会弹），一弹就打开核对、发送也被拦住，影响使用。要核对看“中文回翻”就行；想每次都看，勾“翻译完成后自动打开核对”
function translationChecks(original, translated, language='en') {
 return String(translated||'').trim() ? [] : ['译文为空，请重新翻译'];
}

const PRODUCTIVITY_CSS=`
// #include core/productivity.css
`;
function createProductivityTools({parent=document.body,getValue,setValue,getContext,getDraft,insertPhrase,getReview,onReturn,notify=()=>{},extraTabs=[],onRememberReview}){
 const doc=parent.ownerDocument||document,make=(tag,text,where)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;where?.append(n);return n;},button=(text,where,fn)=>{const b=make('button',text,where);b.type='button';b.onclick=fn;return b;};
 if(!doc.querySelector('style[data-bt-productivity]')){const css=make('style',undefined,doc.head||doc.documentElement);css.dataset.btProductivity='1';css.textContent=PRODUCTIVITY_CSS.replaceAll('.bt-productivity','#bt-translation-productivity.bt-productivity');}
 const root=make('div',undefined,parent);root.id='bt-translation-productivity';root.className='bt-productivity';root.dataset.trOwned='1';root.hidden=true;
 const dialog=make('section',undefined,root);dialog.className='bp-dialog';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','翻译工具箱');
 const head=make('header',undefined,dialog);head.className='bp-head';make('strong','翻译工具箱',head);button('关闭',head,close);
 const nav=make('nav',undefined,dialog);nav.className='bp-tabs';nav.setAttribute('aria-label','翻译工具');const body=make('div',undefined,dialog);body.className='bp-body';const foot=make('footer',undefined,dialog);foot.className='bp-foot';const status=make('span','',foot);status.className='bp-status';status.setAttribute('role','status');
 let active='phrases',context='',previousFocus=null,editor=null,query='',saving=false,watcher=null,reviewWasVisible=false;const tabs={};
 for(const [id,title]of [['phrases','常用回复'],['terms','术语库'],...extraTabs.map(t=>[t.id,t.label])])tabs[id]=button(title,nav,()=>{active=id;editor=null;query='';render();});
 const value=()=>normalizeProductivity(getValue()||{}),message=(text,error=false)=>{status.textContent=text;status.style.color=error?'#df785a':'';if(error)notify(text);};
 const exportButton=button('导出回复与术语',foot,()=>{try{const url=URL.createObjectURL(new Blob([exportProductivity(value())],{type:'application/json'})),a=make('a',undefined,root);a.href=url;a.download='出海指挥舱-术语与快捷回复.json';a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);message('备份仅包含回复和术语，不包含密钥或聊天缓存');}catch(e){message(e.message,true);}});
 const file=make('input',undefined,foot);file.type='file';file.hidden=true;file.style.display='none';file.accept='.json,application/json';file.setAttribute('aria-label','导入回复与术语备份');const importButton=button('导入',foot,()=>file.click());
// #include core/reply-import.js
 async function persist(next){if(saving)return false;saving=true;root.setAttribute('aria-busy','true');for(const b of root.querySelectorAll('button'))b.disabled=true;try{if(await setValue(normalizeProductivity(next))===false)throw Error('保存失败，原有数据保留');return true;}catch(e){message(e.message,true);return false;}finally{saving=false;root.removeAttribute('aria-busy');for(const b of root.querySelectorAll('button'))b.disabled=false;}}
 function field(label,where,text='',multi=false,max=8000){const l=make('label',label,where),n=make(multi?'textarea':'input',undefined,l);n.value=text;n.maxLength=max;n.setAttribute('aria-label',label);return n;}
 // A save or file import can finish after Escape. Keep the closed list empty.
 function render(){if(root.hidden)return;body.replaceChildren();status.textContent='';for(const [id,b]of Object.entries(tabs))b.setAttribute('aria-selected',String(active===id));exportButton.hidden=importButton.hidden=!['phrases','terms'].includes(active);body.dataset.extraTab=active;const extra=extraTabs.find(t=>t.id===active);if(extra){void extra.render({body,make,button,field,message,refresh:render,close});return;}
  const data=value(),kind=active;make('p',kind==='phrases'?'填入时追加到当前草稿，保留已有内容，不会自动发送。':'仅给 AI 通道提供命中术语的提示；Google、DeepL 不使用本术语库。',body).className='bp-small';const row=make('div',undefined,body);row.className='bp-row';const search=field(kind==='phrases'?'搜索回复或分组':'搜索术语',row,query,false,200);search.type='search';button(kind==='phrases'?'新建回复':'新建术语',row,()=>{editor={id:crypto.randomUUID()};render();});if(kind==='phrases')button('用当前草稿新建',row,()=>{const text=getDraft();if(!text?.trim())return message('当前草稿为空',true);if(text.length>8000)return message('草稿超过 8000 个字符',true);editor={id:crypto.randomUUID(),title:text.trim().slice(0,30),body:text};render();});
  if(editor){const form=make('section',undefined,body);form.className='bp-editor';let fields;if(kind==='phrases')fields={title:field('回复标题',form,editor.title||'',false,80),group:field('分组',form,editor.group||'',false,40),body:field('回复正文',form,editor.body||'',true,8000)};else{fields={source:field('原词',form,editor.source||'',false,100),target:field('固定译法',form,editor.target||'',false,160)};const l=make('label','目标语言',form),n=make('select',undefined,l);n.setAttribute('aria-label','术语目标语言');for(const [id,name]of TERM_LANGUAGES)make('option',name,n).value=id;n.value=editor.language||'en';fields.language=n;}
   const actions=make('div',undefined,form);actions.className='bp-row';button('保存'+(kind==='phrases'?'回复':'术语'),actions,async()=>{try{const next=value(),r={...editor,...Object.fromEntries(Object.entries(fields).map(([k,n])=>[k,n.value]))},i=next[kind].findIndex(p=>p.id===r.id);if(i<0)next[kind].push(r);else next[kind][i]=r;if(await persist(next)){editor=null;render();message('已保存');}}catch(e){message(e.message,true);}}).className='bp-primary';button('取消编辑',actions,()=>{editor=null;render();});
  }
  const list=make('div',undefined,body);list.dataset.productivityList=kind;function fill(){list.replaceChildren();const rows=data[kind].filter(r=>JSON.stringify(kind==='phrases'?[r.title,r.body,r.group]:[r.source,r.target,r.language]).toLowerCase().includes(query.toLowerCase().trim()));if(kind==='phrases')rows.sort((a,b)=>Number(b.pinned)-Number(a.pinned));if(!rows.length)make('div',kind==='phrases'?'还没有匹配的回复，先新建一条。':'还没有匹配的术语，填写原词和固定译法。',list).className='bp-empty';for(const r of rows){const card=make('article',undefined,list);card.className='bp-card';make('h4',kind==='phrases'?(r.pinned?'★ ':'')+r.title:r.source+' → '+r.target,card);if(kind==='phrases'){make('p',r.group||'未分组',card).className='bp-small';make('pre',r.body,card);}else make('p',TERM_LANGUAGES.find(([id])=>id===r.language)?.[1]||r.language,card);const actions=make('div',undefined,card);actions.className='bp-row';if(kind==='phrases'){button('填入草稿',actions,async()=>{try{if(getContext()!==context)throw Error('聊天已切换，请关闭工具箱后重新打开');close(false);await insertPhrase(r.body,context);notify('已追加到草稿，请核对后发送');}catch(e){message(e.message,true);}});button(r.pinned?'取消置顶':'置顶',actions,async()=>{const next=value();next.phrases=next.phrases.map(p=>p.id===r.id?{...p,pinned:!p.pinned}:p);if(await persist(next))render();});}button('编辑',actions,()=>{editor={...r};render();});button('删除',actions,async()=>{if(!confirm('删除这条'+(kind==='phrases'?'回复':'术语')+'？'))return;const next=value();next[kind]=next[kind].filter(p=>p.id!==r.id);if(await persist(next)){editor=null;render();}});}make('p','已保存 '+data[kind].length+' / '+PRODUCTIVITY_LIMITS[kind]+' 条',list).className='bp-small';}search.oninput=()=>{query=search.value;fill();};fill();
 }
 function close(restore=true){
  const target=previousFocus;
  previousFocus=null;
  root.hidden=true;editor=null;clearInterval(watcher);watcher=null;
  // Reopening builds the list from the latest shared data. Keep context
  // until a pending phrase insertion has checked the conversation.
  body.replaceChildren();
  if(restore&&target?.isConnected)target.focus();
 }
 function open(tab='phrases'){if(saving)return;active=Object.hasOwn(tabs,tab)?tab:'phrases';context=getContext();query='';editor=null;previousFocus=doc.activeElement;root.hidden=false;render();tabs[active].focus();clearInterval(watcher);watcher=setInterval(()=>{if(active==='review')try{if(context!==getContext()||(reviewWasVisible&&!getReview()))close(false);}catch{close(false);}},300);}
 root.onkeydown=e=>{e.stopPropagation();if(e.key==='Escape'){e.preventDefault();close();}if(e.key==='Tab'){const nodes=[...root.querySelectorAll('button,input,select,textarea,a[href]')].filter(n=>!n.disabled&&!n.hidden&&n.type!=='file'&&n.getClientRects().length),first=nodes[0],last=nodes.at(-1);if(!first){e.preventDefault();return;}if(e.shiftKey&&doc.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first.focus();}}};
 return{open,close,refreshLibrary(){if(!root.hidden&&!editor&&!saving&&(active==="phrases"||active==="terms"))render();},isOpen:()=>!root.hidden,invalidate(){if(!root.hidden&&active==='review')close(false);},refreshReview(){if(!root.hidden&&active==='review')render();},destroy(){clearInterval(watcher);root.remove();}};
}
