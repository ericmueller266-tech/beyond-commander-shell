const BT_DIAGNOSTIC_URLS={openai:'https://api.openai.com/v1/chat/completions',anthropic:'https://api.anthropic.com/v1/messages',gemini:'https://generativelanguage.googleapis.com/v1beta/models',deepl:'https://api-free.deepl.com/v2/translate',groq:'https://api.groq.com/openai/v1/chat/completions',openrouter:'https://openrouter.ai/api/v1/chat/completions',deepseek:'https://api.deepseek.com/chat/completions',together:'https://api.together.xyz/v1/chat/completions',fireworks:'https://api.fireworks.ai/inference/v1/chat/completions',mistral:'https://api.mistral.ai/v1/chat/completions',cohere:'https://api.cohere.com/v2/chat',venice:'https://api.venice.ai/api/v1/chat/completions'};
function diagnosticRequest(provider,profile={}){
 const system='Translate the user text into English. Output only the translation.',user='Hello',model=normalizeModel(provider,profile.model||''),apiFormat=normalizeAPIFormat(provider,profile.apiFormat||'chat');
 if(isCustomProvider(provider)){const p=normalizeCustomProfile(provider,profile);return{...buildCustomRequest(p,system,user),provider,apiFormat:p.apiFormat,customChannel:provider,timeout:15000};}
 let url=BT_DIAGNOSTIC_URLS[provider],headers={'Content-Type':'application/json'},body,method='POST';const key=String(profile.key||'');
 if(provider==='google')return{provider,method:'GET',url:'https://translate.googleapis.com/translate_a/single?'+new URLSearchParams({client:'gtx',sl:'auto',tl:'en',dt:'t',q:user}),headers:{},timeout:15000};
 if(!url)throw Error('请选择可检测的翻译通道');if(!key.trim())throw Error('请先填写此通道的密钥');if(key.length>4096||/[\r\n\u0000]/u.test(key))throw Error('密钥格式无效');
 if(provider==='deepl'){if(!key.endsWith(':fx'))url='https://api.deepl.com/v2/translate';headers.Authorization='DeepL-Auth-Key '+key;body={text:[user],target_lang:'EN'};}
 else if(provider==='anthropic'){headers['x-api-key']=key;headers['anthropic-version']='2023-06-01';body={model,max_tokens:100,system,messages:[{role:'user',content:user}],stream:false};}
 else if(provider==='gemini'){url+='/'+encodeURIComponent(model.replace(/^models\//,''))+':generateContent';headers['x-goog-api-key']=key;body={systemInstruction:{parts:[{text:system}]},contents:[{role:'user',parts:[{text:user}]}]};}
 else if(provider==='openai'&&apiFormat==='responses'){url='https://api.openai.com/v1/responses';headers.Authorization='Bearer '+key;body={model,instructions:system,input:user,store:false,stream:false};}
 else if(provider==='venice'){headers.Authorization='Bearer '+key;body=veniceBody(model,system,user);}
 else{headers.Authorization='Bearer '+key;body={model,messages:[{role:'system',content:system},{role:'user',content:user}],stream:false};}
 return{provider,apiFormat,url,method,headers,data:JSON.stringify(body),timeout:15000};
}
function diagnosticResult(request,status,raw,elapsedMs){
 let data;try{data=JSON.parse(raw);}catch{}
 const common={elapsedMs:Math.max(0,Math.round(elapsedMs)),status};
 if(status<200||status>=300){const code=String(data?.error?.code||data?.error?.type||'').toLowerCase();let kind='service',message='服务暂不可用，请稍后重试';if(status===401){kind='authentication';message='密钥无效或认证方式不匹配';}else if(status===402&&request.provider==='venice'){kind='quota';message='Venice AI 额度不足，请检查服务商余额';}else if(status===403){kind='permission';message='服务拒绝访问，请检查模型权限、地区或服务商限制';}else if(status===404){kind='not-found';message='接口路径或模型不存在，请核对地址和模型 ID';}else if(status===429){kind=/insufficient_quota|billing|credit/.test(code)?'quota':'rate-or-quota';message=kind==='quota'?'服务商返回额度不足，请检查余额':'服务商返回限流或额度不足，请检查服务商控制台';}return{ok:false,code:kind,message,...common};}
 function modelWarning(request,data) {
    if (request.provider==='google'||request.provider==='deepl') return;
    let id;
    try { id=JSON.parse(request.data).model; } catch {}
    const requested=id||request.requestedModel, actual=data?.model;
    const valid=v=>typeof v==='string' && /^[a-zA-Z0-9._:/@+-]{1,200}$/.test(v);
    const family=v=>v.toLowerCase().replace(/^(?:models\/|openai\/|anthropic\/)|[-_]20[0-9]{2}-?(?:0[1-9]|1[0-2])-?(?:0[1-9]|[12][0-9]|3[01])$/g,'');
    if (valid(requested)&&valid(actual)&&family(requested)!==family(actual))
        return '模型不匹配（请求 '+requested+'，实际返回 '+actual+'）';
}
 const warning=modelWarning(request,data);if(warning)return{ok:false,code:'model-mismatch',message:warning,...common};
 if(TC.incompleteOutput(data))return{ok:false,code:'invalid-output',message:'服务可访问，但返回格式或内容不符合所选协议',...common};
 try{let text;if(request.provider==='venice')text=veniceText(data);else if(request.customChannel)text=extractCustomText(data,request.apiFormat);else if(request.provider==='google')text=data?.[0]?.map(x=>x[0]||'').join('');else if(request.provider==='deepl')text=data?.translations?.[0]?.text;else if(request.provider==='anthropic')text=data?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n');else if(request.provider==='gemini')text=data?.candidates?.[0]?.content?.parts?.filter(x=>!x.thought).map(x=>x.text||'').join('\n');else if(request.provider==='cohere')text=data?.message?.content?.filter(x=>x.type==='text').map(x=>x.text).join('\n');else if(request.apiFormat==='responses')text=responseText(data);else text=data?.choices?.[0]?.message?.content;if(typeof text!=='string'||!text.trim())throw Error();return{ok:true,code:'ready',message:'连接成功，模型已返回有效内容',preview:text.trim().slice(0,120),...common};}catch{return{ok:false,code:'invalid-output',message:'服务可访问，但返回格式或内容不符合所选协议',...common};}
}
async function runChannelDiagnostic(provider,profile,transport){
 const start=Date.now();let request;try{request=diagnosticRequest(provider,profile);request.requestedModel=String(profile?.model||"").trim();}catch(e){return{ok:false,code:'configuration',message:e.message,elapsedMs:0};}
 try{const result=await transport(request);if(typeof result.text!=='string'||result.text.length>131072)return{ok:false,code:'response-size',message:'检测响应过大，请核对接口',elapsedMs:Date.now()-start};return diagnosticResult(request,result.status,result.text,Date.now()-start);}catch(e){const timeout=e?.name==='TimeoutError'||e?.name==='AbortError'||e?.code==='timeout';return{ok:false,code:timeout?'timeout':'network',message:timeout?'连接检测超时，请检查网络或接口':'连接失败，请检查服务地址、证书和网络',elapsedMs:Date.now()-start};}
}
