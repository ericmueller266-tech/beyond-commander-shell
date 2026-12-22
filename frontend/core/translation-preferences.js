function normalizeChatPreferences(value={},fallback={}){
// #target web desktop
 const source={...fallback,...value},out={};out.translationTint=['sea','mint','amber'].includes(source.translationTint)?source.translationTint:'';
// #endtarget
// #target compat
 const source={...fallback,...value},out={};
// #endtarget
 for(const lane of ['draft','bubble','reverse'])out[lane]=btProvider(source[lane])?source[lane]:'off';
 out.lang=BT_WB_LANGUAGES.some(([code]) => code === source.lang)?source.lang:'en';
 out.tone=BT_TONES.some(([id])=>id===source.tone)?source.tone:'custom';
 out.translationContext=Math.max(0,Math.min(12,Number.isInteger(source.translationContext)?source.translationContext:4));
 return out;
}
function normalizeWorkbench(value={}){
 if(!btObject(value)||(value.version!==undefined&&value.version!==1))throw Error('聊天设置格式错误');
 for(const key of ['defaultsByScope','chats','labels'])if(value[key]!==undefined&&!btObject(value[key]))throw Error('聊天设置字典格式错误');
 const out={version:1,defaults:normalizeChatPreferences(value.defaults),defaultsByScope:{},chats:{},labels:{},memory:[],sharedIds:[],sharedVersions:{},pendingShared:{},sharedRevision:Number.isSafeInteger(value.sharedRevision)&&value.sharedRevision>=0?value.sharedRevision:0};
 for(const [key,prefs]of Object.entries(value.defaultsByScope||{})){if(!key||key.length>2048||['__proto__','constructor','prototype'].includes(key)||Object.keys(out.defaultsByScope).length>=1000)throw Error('工作区设置过多');out.defaultsByScope[key]=normalizeChatPreferences(prefs,out.defaults);}
 for(const [key,row]of Object.entries(value.chats||{})){if(!key||key.length>4096||['__proto__','constructor','prototype'].includes(key)||Object.keys(out.chats).length>=2000)throw Error('聊天设置过多或标识无效');out.chats[key]={...normalizeChatPreferences(row,out.defaults),updated:Number.isFinite(row?.updated)?row.updated:0};}
 for(const [key,row]of Object.entries(value.labels||{})){if(!key||key.length>2048||['__proto__','constructor','prototype'].includes(key)||Object.keys(out.labels).length>=1000||!btObject(row)||typeof row.title!=='string'||row.title.length>40||/[\u0000-\u001f\u007f]/u.test(row.title)||!BT_COLORS.some(([id])=>id===row.color))throw Error('账号标记格式错误');out.labels[key]={title:row.title.trim(),color:row.color};}
 if(!Array.isArray(value.memory??[])||(value.memory?.length||0)>200)throw Error('最多保存 200 条人工修订');const ids=new Set();
 for(const row of value.memory||[]){if(!btObject(row)||typeof row.id!=='string'||!/^[\w-]{1,100}$/.test(row.id)||ids.has(row.id)||typeof row.scope!=='string'||!row.scope||row.scope.length>4096||typeof row.variant!=='string'||row.variant.length>8192||!['draft','bubble','reverse'].includes(row.lane)||!['en','zh-CN','ja','ko','es','fr','de','pt','ru'].includes(row.to)||typeof row.source!=='string'||!row.source.trim()||row.source.length>16000||typeof row.text!=='string'||!row.text.trim()||row.text.length>20000||/[\u0000]/u.test(row.source+row.text))throw Error('人工修订格式错误');ids.add(row.id);out.memory.push({id:row.id,scope:row.scope,lane:row.lane,to:row.to,source:row.source,text:row.text.trim(),variant:row.variant,updated:Number.isFinite(row.updated)?row.updated:0});}
 out.sharedIds=Array.isArray(value.sharedIds)?[...new Set(value.sharedIds.filter(btProvider))].slice(0,200):[];
 for(const [id,revision]of Object.entries(value.sharedVersions||{})){if(!btProvider(id)||!Number.isSafeInteger(revision)||revision<1||Object.keys(out.sharedVersions).length>=200)throw Error('统一库版本记录无效');out.sharedVersions[id]=revision;}
 for(const [id,row]of Object.entries(value.pendingShared||{})){if(!btProvider(id)||!row||!Number.isSafeInteger(row.baseRevision)||row.baseRevision<0||Object.keys(out.pendingShared).length>=200)throw Error('待同步通道记录无效');out.pendingShared[id]={baseRevision:row.baseRevision};}
 // 对接草稿和气泡：以前默认不带上下文（0 条）。升级时把存着的 0 条统一改成 4 条，只改这一次（之后改回 0 就是 0）
 if(value.contextV2!==true){const bump=p=>{if(p&&p.translationContext===0)p.translationContext=4;};bump(out.defaults);Object.values(out.defaultsByScope).forEach(bump);Object.values(out.chats).forEach(bump);}
 out.contextV2=true;
 if(new TextEncoder().encode(JSON.stringify(out)).length>2*1024*1024)throw Error('聊天设置和修订超过 2 MB，请清理旧条目');
 return out;
}
function initWorkbench(value,legacy){return normalizeWorkbench(value||{defaults:normalizeChatPreferences(legacy)});}
function chatPreferences(workbench,scope,chat){return normalizeChatPreferences(workbench.chats?.[chat],workbench.defaultsByScope?.[scope]||workbench.defaults);}
function rememberChat(workbench,scope,chat,prefs,now=Date.now()){
 if(!scope||!chat)return workbench;
 // 仅在用户主动设为新聊天默认时修改工作区默认值。
 const next={...workbench,chats:{...workbench.chats,[chat]:{...normalizeChatPreferences(prefs),updated:now}}};
 const keys=Object.keys(next.chats).sort((a,b)=>next.chats[b].updated-next.chats[a].updated);for(const key of keys.slice(2000))delete next.chats[key];return next;
}
