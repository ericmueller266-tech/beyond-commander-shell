(()=>{
const CUSTOM_PROTOCOLS=[['chat','OpenAI 兼容 · Chat Completions'],['responses','OpenAI 兼容 · Responses'],['anthropic','Claude 兼容 · Messages'],['gemini','Gemini · GenerateContent']];
const isCustomProvider=id=>typeof id==='string'&&/^custom:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
function normalizeCustomProfile(id,p={}){
 if(!isCustomProvider(id)||!p||typeof p!=='object')throw Error('自定义通道标识无效');
 const name=typeof p.name==='string'?p.name.trim():'';if(!name||name.length>60)throw Error('请填写 1–60 个字符的通道名称');
 const apiFormat=p.apiFormat||'chat';if(!CUSTOM_PROTOCOLS.some(([v])=>v===apiFormat))throw Error('请选择支持的接口协议');
 const authMode=p.authMode||'auto';if(!['auto','bearer','api-key','x-api-key','x-goog-api-key','none'].includes(authMode))throw Error('认证类型无效');
 if(typeof p.key!=='string'||p.key.length>4096||/[\r\n\u0000]/.test(p.key))throw Error('API Key 格式无效');const key=p.key.trim();
 if(['bearer','api-key','x-api-key','x-goog-api-key'].includes(authMode)&&!key)throw Error('当前认证类型需要填写 API Key');
 let model=typeof p.model==='string'?p.model.trim():'';if(apiFormat==='gemini')model=model.replace(/^models\//,'');
 if(!model||model.length>200||/[\s\u0000-\u001f\u007f]/u.test(model)||model.includes('://'))throw Error('请填写有效的模型 ID，不能包含空格或接口网址');
 if(typeof p.baseUrl!=='string'||p.baseUrl.length>2000)throw Error('请填写有效的接口地址');
 const addressMode=p.addressMode||'auto';if(!['auto','full'].includes(addressMode))throw Error('地址类型无效');
 const baseUrl=p.baseUrl.trim();const url=customEndpoint(baseUrl,apiFormat,model,addressMode);
 return{provider:id,name,baseUrl,addressMode,apiFormat,authMode,key,model,url};
}
function validateCustomURL(value){
 let url;try{url=new URL(value);}catch{throw Error('接口地址须为完整的 HTTPS 网址');}
 if(url.protocol!=='https:'||url.username||url.password||url.hash||url.href.length>2400)throw Error('自定义接口须使用 HTTPS，地址中不能包含账号、密码或片段');
 const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,'');
 if(!host.includes('.')||host.endsWith('.')||host.endsWith('.localhost')||host.endsWith('.local')||host.endsWith('.internal')||host.endsWith('.lan')||host.includes(':'))throw Error('请使用可公开访问的 HTTPS 接口域名');
 if(/^\d+\.\d+\.\d+\.\d+$/.test(host))throw Error('自定义接口请填写域名地址');
 for(const [k,v]of url.searchParams)if(k!=='api-version'||!/^[-\w.]{1,100}$/.test(v))throw Error('地址查询参数仅支持 api-version，请将 API Key 填入密钥栏');
 return url;
}
function customEndpoint(base,protocol,model,addressMode='auto'){
 const u=validateCustomURL(base),p=u.pathname.replace(/\/+$/,'');
 if(addressMode==='full'&&protocol!=='gemini'){if(!p)throw Error('完整接口地址需要包含接口路径');return u.href;}
 const endings={chat:'/chat/completions',responses:'/responses',anthropic:'/messages'};
 const known=/\/(?:chat\/completions|responses|messages)$|:generateContent$/;
 if(known.test(p)){
  if(protocol==='gemini'){if(!/:generateContent$/.test(p))throw Error('接口地址与 Gemini 协议不一致');}
  else if(!p.endsWith(endings[protocol]))throw Error('接口地址与所选协议不一致');
 }else if(protocol==='gemini'){
  u.pathname=(p||'/v1beta')+(/\/models$/.test(p)?'':'/models')+'/'+encodeURIComponent(model)+':generateContent';
 }else{
  u.pathname=(p?( /\/v\d+(?:beta)?$/.test(p)?p:p+'/v1'):'/v1')+endings[protocol];
 }
 // A full Gemini URL always follows the selected model rather than a stale pasted ID.
 if(protocol==='gemini'&&/:generateContent$/.test(p))u.pathname=p.replace(/\/[^/]+:generateContent$/,'/'+encodeURIComponent(model)+':generateContent');
 return u.href;
}
function customHeaders(profile){
 const h={'Content-Type':'application/json'};
 if(profile.apiFormat==='anthropic')h['anthropic-version']='2023-06-01';
 if(!profile.key||profile.authMode==='none')return h;
 if(['api-key','x-api-key','x-goog-api-key'].includes(profile.authMode))h[profile.authMode]=profile.key;
 else if(profile.authMode==='bearer'||['chat','responses'].includes(profile.apiFormat))h.Authorization='Bearer '+profile.key;
 else if(profile.apiFormat==='anthropic')h['x-api-key']=profile.key;
 else h['x-goog-api-key']=profile.key;
 return h;
}
globalThis.BTCustomChannels={isCustomProvider,normalizeCustomProfile,customHeaders};
})();
