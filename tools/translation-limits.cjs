// Only render fixed labels. Service bodies, endpoints and credentials stay out of the UI.
function limitMessage(provider, detail, seconds) {
    const names={openai:'OpenAI',local:'微软',edge:'微软',google:'谷歌',deepl:'DeepL',gemini:'Gemini',anthropic:'Claude',venice:'Venice'};
    const name=Object.hasOwn(names,provider)?names[provider]:String(provider).startsWith('custom:')?'自定义通道':'当前通道';
    const quota=/insufficient_quota|billing|credit|balance|额度不足/.test(detail);
    const rate=/rate_limit|too_many_requests|requests_per_minute|tokens_per_minute|限制请求频率/.test(detail);
    const wait=seconds>0&&seconds<=86400?'，'+Math.ceil(seconds)+' 秒后再试':'，请稍后再试';
    const tokens=/tokens_per_minute|单分钟 Token 过多/i.test(detail);
    return name+' HTTP 429 · '+(quota?'服务商提示额度不足，请检查计费账户':tokens?'单分钟 Token 过多（可减少上下文或精简提示词）'+wait:rate?'请求过于频繁'+wait:'上游限制请求，原因未明确'+wait);
}
function draftFailure(provider,e,clean) {
    const text=String(e?.message||'');
    const prefix='翻译失败，原文保留：';
    if(e?.code==='translation-rate-limit'||/\b429\b/.test(text)){
        const seconds=Number(e.retryAfter)||Number(/(?:剩余 |（|，)(\d+) 秒/.exec(text)?.[1]);
        return prefix+(text.includes('暂停请求')?'本次未发送，仍在等待重试。':'')+limitMessage(provider,text,seconds);
    }
    return clean(prefix+text);
}
function requestLimits(){
    const held=new Map();
    function check(route,res,manual=false){
        const now=Date.now();
        // This key lives only inside this page's private map. Never return or log it.
        if(typeof route!=='string')route=JSON.stringify([route.provider,route.url||'',route.model||'',route.key||'']);
        for(const [k,v] of held)if(v.until<=now)held.delete(k);
        if(res?.status===429){
            let detail='';
            try {
                const err=JSON.parse(res.responseText)?.error;
                detail=[err?.code,err?.type,err?.status].filter(x=>typeof x==='string').join(' ').toLowerCase();
            }catch{}
            const headers=res.responseHeaders||res.headers;
            const header=name=>typeof headers==='string'
                ?new RegExp('^'+name+':[ \\t]*([^\\r\\n]+)','im').exec(headers)?.[1]
                :headers?.get?.(name.toLowerCase())??headers?.[name.toLowerCase()]??headers?.[name]??Object.entries(headers||{}).find(([k])=>k.toLowerCase()===name.toLowerCase())?.[1];
            const value=String(header('Retry-After')??'').trim();
            const date=header('Date');
            const billing=/insufficient_quota|billing|credit|balance/.test(detail);
            const seconds=/^\d+(?:\.\d+)?$/.test(value)?Math.ceil(Number(value)):
                /[a-z]/i.test(value)?(Date.parse(value)-(date?Date.parse(date):now))/1000:NaN;
            function reset(name){
                const raw=String(header(name)??'').trim().toLowerCase();
                if(raw.length>128)return 0;
                let ms=0,offset=0;
                for(const m of raw.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)){
                    if(m.index!==offset)return 0;
                    offset+=m[0].length;
                    ms+=Number(m[1])*({ms:1,s:1000,m:60000,h:3600000})[m[2]];
                }
                return offset===raw.length?Math.min(ms,billing?300000:60000):0;
            }
            const ms=Math.max(reset('x-ratelimit-reset-requests'),reset('x-ratelimit-reset-tokens'),
                Number.isFinite(seconds)?Math.max(1,Math.min(billing?300:60,seconds))*1000:0)||2000;
            if(!held.has(route)&&held.size>=64)held.delete(held.keys().next().value);
            const prev=manual?null:held.get(route), until=Math.max(prev?.until??0,now+ms);
            const kind=billing?'billing':/tokens_per_minute/.test(detail)?'tokens_per_minute':/rate_limit|too_many_requests|requests_per_minute/.test(detail)?'rate_limit':'';
            held.set(route,{until,kind:prev?.until>now+ms?prev.kind:kind});
        }
        if(manual && res?.status>=200 && res.status<300)held.delete(route);
        return manual && !res ? undefined : held.get(route);
    }
    return check;
}
module.exports={limitMessage,draftFailure,requestLimits};
