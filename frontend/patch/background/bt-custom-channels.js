(()=>{
const CUSTOM_PROTOCOLS=[['chat','OpenAI 兼容 · Chat Completions'],['responses','OpenAI 兼容 · Responses'],['anthropic','Claude 兼容 · Messages'],['gemini','Gemini · GenerateContent']];
const NEW_CUSTOM_CHANNEL='__new_custom_channel__';
const isCustomProvider=id=>typeof id==='string'&&/^custom:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
function customProviderOptions(profiles){return Object.entries(profiles||{}).filter(([id])=>isCustomProvider(id)).map(([id,p])=>[id,String(p?.name||'自定义通道').slice(0,60)]);}
function newCustomProfile(profiles){const rows=customProviderOptions(profiles),names=new Set(rows.map(x=>x[1]));let n=rows.length+1;while(names.has('自定义通道 '+n))n++;return{id:'custom:'+crypto.randomUUID(),profile:{name:'自定义通道 '+n,baseUrl:'',apiFormat:'chat',authMode:'auto',key:'',model:''}};}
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
function buildCustomRequest(profile,system,user){
 const p=normalizeCustomProfile(profile.provider,profile);let body;
 if(p.apiFormat==='responses')body={model:p.model,instructions:system,input:user,store:false,stream:false};
 else if(p.apiFormat==='anthropic')body={model:p.model,max_tokens:4096,system,messages:[{role:'user',content:user}],stream:false};
 else if(p.apiFormat==='gemini')body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:user}]}]};
 else body={model:p.model,messages:[{role:'system',content:system},{role:'user',content:user}],stream:false};
 return{method:'POST',url:p.url,headers:customHeaders(p),data:JSON.stringify(body),customChannel:p.provider};
}
function extractCustomText(data,protocol){
 if(data?.status==='incomplete'||data?.stop_reason==='max_tokens'||data?.candidates?.[0]?.finishReason==='MAX_TOKENS'||data?.choices?.[0]?.finish_reason==='length')throw Error('模型输出未完成，请重试或更换模型');
 if(protocol==='responses')return data?.output?.filter(x=>x.type==='message'&&x.role==='assistant').flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text||'').join('\n');
 if(protocol==='anthropic')return data?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n');
 if(protocol==='gemini')return data?.candidates?.[0]?.content?.parts?.filter(x=>!x.thought).map(x=>x.text||'').join('');
 const content=data?.choices?.[0]?.message?.content;return Array.isArray(content)?content.filter(x=>x.type==='text'||x.type==='output_text').map(x=>x.text||'').join('\n'):content;
}
function customCacheParts(profile){let h=0xcbf29ce484222325n;for(const c of profile.url+'\n'+profile.apiFormat)h=BigInt.asUintN(64,(h^BigInt(c.codePointAt(0)))*0x100000001b3n);return['custom:'+h.toString(16)];}
function customSettingsFields({parent,make,model,format}){
 const nameLabel=make('label','通道名称',parent),name=make('input',null,nameLabel);name.maxLength=60;name.setAttribute('aria-label','自定义通道名称');
 const urlLabel=make('label','接口地址 · Base URL 或完整接口 URL',parent),url=make('input',null,urlLabel);url.type='url';url.placeholder='https://api.example.com/v1';url.autocomplete='off';url.spellcheck=false;url.maxLength=2000;url.setAttribute('aria-label','自定义接口地址');
 const modeLabel=make('label','地址类型',parent),mode=make('select',null,modeLabel);mode.setAttribute('aria-label','地址类型');for(const [v,t]of [['auto','自动补齐协议路径'],['full','已填写完整接口 URL']])make('option',t,mode).value=v;
 const authLabel=make('label','认证类型',parent),auth=make('select',null,authLabel);auth.setAttribute('aria-label','认证类型');for(const [v,t]of [['auto','按协议自动选择'],['bearer','Authorization: Bearer'],['api-key','api-key 请求头'],['x-api-key','x-api-key 请求头'],['x-goog-api-key','x-goog-api-key 请求头'],['none','不使用认证']])make('option',t,auth).value=v;
 const preview=make('p',null,parent);preview.className='key-state custom-endpoint-preview';preview.style.cssText='grid-column:1/-1;overflow-wrap:anywhere';preview.setAttribute('aria-live','polite');
 let active=false;
 function update(){if(!active)return;try{preview.textContent='实际请求地址：'+customEndpoint(url.value.trim(),format.value,model.value.trim().replace(/^models\//,''),mode.value);}catch(e){preview.textContent=e.message;}}
 mode.addEventListener('change',update);url.addEventListener('input',update);model.addEventListener('input',update);format.addEventListener('change',update);
 return{
  paint(provider,p){active=isCustomProvider(provider);for(const e of [nameLabel,urlLabel,modeLabel,authLabel,preview]){e.hidden=!active;e.style.display=active?'':'none';}name.value=p?.name||'';url.value=p?.baseUrl||'';auth.value=p?.authMode||'auto';mode.value=p?.addressMode||'auto';update();},
  read(provider,p,validate){if(!isCustomProvider(provider))return p;const next={...p,name:name.value.trim(),baseUrl:url.value.trim(),addressMode:mode.value,authMode:auth.value};return validate?normalizeCustomProfile(provider,next):next;}
 };
}

globalThis.BTCustomChannels={isCustomProvider,normalizeCustomProfile,customHeaders};
})();
