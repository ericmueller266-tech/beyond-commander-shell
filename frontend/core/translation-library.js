// Persistent chat preferences and explicit human corrections. No network calls.
const BT_TONES=[['custom','跟随自定义提示词'],['natural','自然简短'],['formal','商务正式'],['faithful','忠实直译']];
const BT_COLORS=[['blue','蓝色'],['green','绿色'],['purple','紫色'],['orange','橙色'],['pink','粉色'],['teal','青色']];
const btObject=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const btProvider=v=>typeof v==='string'&&(/^(off|google|edge|local|hymt|openai|anthropic|gemini|deepl|groq|openrouter|deepseek|together|fireworks|mistral|cohere|venice)$/.test(v)||/^custom:[0-9a-f-]{36}$/i.test(v));
// #include core/translation-preferences.js
function tonePrompt(prompt,tone){
 const rules={natural:'Use natural, concise everyday wording. Preserve the original meaning and facts. Do not add greetings, promises or extra questions.',formal:'Use clear, professional and polite business wording. Preserve the original facts, intent and required output format.',faithful:'Translate faithfully. Preserve meaning, numbers, names, links and level of certainty. Do not embellish or add information.'};
 if(!rules[tone])return prompt;const out=String(prompt||'')+'\n\nStyle preference: '+rules[tone];if(out.length>12000)throw Error('自定义提示词过长，无法加入语气设置，请缩短后重试');return out;
}
function validateToneBudget(prompts,tone){for(const lane of ['draft','bubble','reverse','reply'])tonePrompt(prompts?.[lane]||'',tone);}
function contextSignature(context=[]){if(!context.length)return '';const text=JSON.stringify(context);let h=0xcbf29ce484222325n;for(let i=0;i<text.length;i++)h=BigInt.asUintN(64,(h^BigInt(text.charCodeAt(i)))*0x100000001b3n);return 'context:'+h.toString(16);}
function correctionFor(workbench,{scope,lane,to,source,variant},exactOnly=false){
 const same=workbench.memory.filter(row=>row.scope===scope&&row.lane===lane&&row.to===to&&row.source===source);
 const exact=same.find(row=>row.variant===variant);
 if(exact||exactOnly)return exact||null;
 return same.sort((a,b)=>(b.updated||0)-(a.updated||0))[0]||null;
}
function rememberCorrection(workbench,record){
 // 回退命中只供读取，不能用它的 ID 覆盖另一语境的修订。
 const old=correctionFor(workbench,record,true),row={...record,id:old?.id||record.id||crypto.randomUUID(),updated:Date.now()};
 return normalizeWorkbench({...workbench,memory:[row,...workbench.memory.filter(r=>r.id!==row.id)]});
}
function labelFor(workbench,scope,fallback='当前账号'){
 const own=workbench.labels?.[scope];if(own)return own;let n=0;for(const char of String(scope))n=(n*31+char.charCodeAt(0))>>>0;return{title:fallback,color:BT_COLORS[n%BT_COLORS.length][0]};
}
function applyLibraryState(config,state){
 const profiles=Object.fromEntries(state.items.map(row=>[row.id,structuredClone(row.profile)])),pending={...config.workbench.pendingShared};
 for(const id of Object.keys(pending)){if(profiles[id]&&libraryProfileSignature(profiles[id])===libraryProfileSignature(config.profiles[id]))delete pending[id];else if(config.profiles[id])profiles[id]=structuredClone(config.profiles[id]);}
 const ids=[...new Set([...state.items.map(r=>r.id),...(config.workbench.sharedIds||[]).filter(id=>pending[id])])],removed=(config.workbench.sharedIds||[]).filter(id=>!ids.includes(id)),nextProfiles={...config.profiles,...profiles};for(const id of removed)delete nextProfiles[id];
 const off=p=>{const v={...p};for(const lane of ['draft','bubble','reverse'])if(removed.includes(v[lane]))v[lane]='off';return v;};
 const wb={...config.workbench,sharedIds:ids,sharedVersions:{...Object.fromEntries(Object.entries(config.workbench.sharedVersions||{}).filter(([id])=>pending[id])),...Object.fromEntries(state.items.map(r=>[r.id,r.revision]))},pendingShared:pending,sharedRevision:state.revision};if(removed.length){wb.defaults=off(wb.defaults);wb.defaultsByScope=Object.fromEntries(Object.entries(wb.defaultsByScope).map(([k,p])=>[k,off(p)]));wb.chats=Object.fromEntries(Object.entries(wb.chats).map(([k,p])=>[k,off(p)]));}
 const next={...off(config),profiles:nextProfiles,workbench:wb,savedKeys:(config.savedKeys||[]).filter(row=>!removed.includes(row.provider))};
 return{next,changed:JSON.stringify(next)!==JSON.stringify(config),affectsActive:['draft','bubble','reverse'].some(lane=>config[lane]!==next[lane]||JSON.stringify(config.profiles[config[lane]])!==JSON.stringify(next.profiles[next[lane]]))};
}
function libraryProfileSignature(profile={}){return JSON.stringify(Object.fromEntries([['name',''],['key',''],['model',''],['apiFormat','chat'],['baseUrl',''],['addressMode','auto'],['authMode','auto']].map(([k,v])=>[k,profile?.[k]??v])));}
async function flushPendingProfiles(config,library){
 const versions=library.versions(),changes=Object.entries(config.workbench.pendingShared||{}).filter(([id,row])=>config.profiles[id]&&(versions[id]||0)===row.baseRevision).map(([id,row])=>({id,baseRevision:row.baseRevision,profile:config.profiles[id]}));
 if(changes.length)await library.mutate(changes);
}
// The transport is fixed by the host: Signal's local API or the extension background.
function validateLibrarySnapshot(state){
 if(state?.version!==1||!Number.isSafeInteger(state.revision)||state.revision<0||!Array.isArray(state.items)||state.items.length>200)throw Error('统一库返回格式错误');
 const ids=new Set();for(const row of state.items){if(!row||typeof row.id!=='string'||!(/^(openai|anthropic|gemini|deepl|groq|openrouter|deepseek|together|fireworks|mistral|cohere|venice)$/.test(row.id)||/^custom:[0-9a-f-]{36}$/i.test(row.id))||ids.has(row.id)||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>state.revision||!row.profile||typeof row.profile!=='object'||Array.isArray(row.profile))throw Error('统一库条目无效');ids.add(row.id);for(const [k,max]of [['name',60],['key',4096],['model',200],['baseUrl',2048],['apiFormat',20],['authMode',20],['addressMode',20]])if(typeof row.profile[k]!=='string'||row.profile[k].length>max||/[\u0000-\u001f\u007f]/u.test(row.profile[k]))throw Error('统一库通道字段无效');}
 return state;
}
class TranslationLibraryClient{
 constructor(transport,minimumRevision=0){this.transport=transport;this.minimumRevision=minimumRevision;this.state={version:1,revision:0,items:[]};this.connected=false;this.lastError='尚未连接统一通道库';this.pending=Promise.resolve();}
 async pull(){try{const state=validateLibrarySnapshot(await this.transport({op:'read'}));if(state.revision<this.minimumRevision)throw Error('统一库版本回退，已保留本页配置，请检查面板存储位置');this.minimumRevision=state.revision;this.state=state;this.connected=true;this.lastError='';return state;}catch(e){this.connected=false;this.lastError=e.message||'统一通道库未连接';throw e;}}
 versions(){return Object.fromEntries(this.state.items.map(row=>[row.id,row.revision]));}
 profiles(){return Object.fromEntries(this.state.items.map(row=>[row.id,structuredClone(row.profile)]));}
 async put(id,profile,baseRevision=this.versions()[id]||0){return this.mutate([{id,baseRevision,profile}]);}
 async remove(id){return this.mutate([{id,baseRevision:this.versions()[id]||0,profile:null}]);}
 async importProfiles(profiles){return this.mutate(Object.entries(profiles).map(([id,profile])=>({id,baseRevision:this.versions()[id]||0,profile})));}
 async mutate(changes){const run=async()=>{try{const state=validateLibrarySnapshot(await this.transport({op:'mutate',changes}));if(state.revision<this.minimumRevision)throw Error('统一库保存返回无效');this.minimumRevision=state.revision;this.state=state;this.connected=true;this.lastError='';return state;}catch(e){this.lastError=e.message||'统一库保存失败';throw e;}};const work=this.pending.then(run,run);this.pending=work.catch(()=>{});return work;}
}
