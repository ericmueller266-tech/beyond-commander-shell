// Only fixed categories can be copied from an exception. Old records go
// through the same projection as new ones, including untrusted extra fields.
function diagnosticPrivacy() {
    const pick=(value,pattern,other='')=>typeof value==='string' && pattern.test(value) ? value : other;
    const provider=v=>pick(v,/^(?:openai|anthropic|gemini|deepseek|cohere|venice|fireworks|local|edge|google|deepl|hymt|off|ai|custom)$/,'custom');
    const language=v=>pick(v,/^[a-z]{2,3}(?:-[A-Z][a-zA-Z]{1,3})?$/,'?');
    const version=v=>pick(v,/^\d{1,6}(?:\.\d{1,6}){0,4}$/);
    const count=v=>Number.isSafeInteger(v)&&v>=0?v:0;
    function summary(value) {
        const s=String(value??'');
        if (/^\[已隐藏 \d+ 字(?: 含中文)?\]$/.test(s)) return s;
        if (/^(?:用户(?:同意|选择不)改用(?:微软|谷歌)|(?:腾讯混元|微软翻译|谷歌翻译|AI 通道)不可用，询问是否改用(?:微软|谷歌)|\[(?:draft|reverse|bubble)\] 选的=(?:local|edge|hymt|google|ai|custom|openai) 实际用=(?:edge|google|hymt|ai|local))$/.test(s)) return s;
        if(s.includes('本机引擎')) return '本机引擎';
        const reason=s.match(/翻译服务返回 [45]\d\d|翻译接口拒绝（[45]\d\d）|翻译超时|本机引擎|连不上|严格重试|模型没有翻译|超时|限流|额度不足|网络错误|连接失败|HTTP [45]\d\d|TimeoutError|TypeError|SyntaxError/);
        if (reason) {
            const channel=s.match(/^(openai|anthropic|gemini|deepseek|微软免费|谷歌免费|腾讯混元)：/);
            return (channel?.[0]||'')+reason[0];
        }
        return '[已隐藏 '+s.length+' 字'+(/[\u3400-\u9fff]/.test(s)?' 含中文':'')+']';
    }
    function log(e) {
        return {t:count(e?.t),v:version(e?.v),l:pick(e?.l,/^(?:error|warn|info|提示|中文外发|翻译失败|翻译通道|翻译参数|网站结构异常|客户资料)$/,'其他'),m:summary(e?.m)};
    }
    function failure(e) {
        return {t:count(e?.t),v:version(e?.v),lane:pick(e?.lane,/^(?:draft|reverse|bubble)$/,'?'),
            mode:e?.mode==='reply'?'reply':'translate',provider:provider(e?.provider),to:language(e?.to),
            han:e?.han===true,len:count(e?.len),outcome:pick(e?.outcome,/^(?:失败|超时|所选通道没成，用户同意后改用后备通道成功)$/,'失败'),
            trail:Array.isArray(e?.trail)?e.trail.slice(0,12).map(summary):[]};
    }
    return {log,failure,summary,provider,language,version};
}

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

function change(s,from,to) {
    if (typeof from==='string' ? !s.includes(from) : !from.test(s))
        throw Error('Missing diagnostic hook '+from);
    return s.replace(from,()=>to);
}
function diagnostic(s) {
    s=change(s,'request=diagnosticRequest(provider,profile);','request=diagnosticRequest(provider,profile);request.requestedModel=String(profile?.model||"").trim();');
    return change(s,'try{let text;if(request.provider',modelWarning.toString()+
        "\n const warning=modelWarning(request,data);if(warning)return{ok:false,code:'model-mismatch',message:warning,...common};\n try{let text;if(request.provider");
}
const projection='const btPrivacy=('+diagnosticPrivacy.toString()+')();\n';
function logger(s) {
    s=change(s,/const (?:btRedact|red) = s => [^\n]+/,projection+'const '+(s.includes('const btRedact =')?'btRedact':'red')+' = btPrivacy.summary;');
    return change(s,'.concat(add).slice(-200)', '.concat(add).slice(-200).map(btPrivacy.log)');
}
function web(s) {
    s=logger(diagnostic(s));
    s=change(s,'.concat(add).slice(-300)', '.concat(add).slice(-300).map(btPrivacy.failure)');
    for(const [start,end,type] of [['async function btExportLog()', 'if (!n)', 'log'],['async function btExportFailures()', 'if (!n)', 'failure']]){
        const a=s.indexOf(start), b=s.indexOf(end,a);
        if(a<0 || b<0)throw Error(start);
        const old=s.slice(a,b);
        let body=change(old,'for (const e of v)','for (const e of v.map(btPrivacy.'+type+'))');
        body=change(body,/k\.slice\([78]\)/,"(k.endsWith('·客户')?'客户':k.endsWith('后台')?'后台':'翻译')");
        body=body.replace(/cfg\.(draft|bubble|reverse)\b/g,'btPrivacy.provider($&)').replace('cfg.lang','btPrivacy.language(cfg.lang)')
            .replace('cfg.sendMode',"(SEND_MODES.find(m=>m[0]===cfg.sendMode)?.[0]||'?')").replace('navigator.userAgent',"(navigator.userAgent.match(/Chrome\\/[0-9.]+/)?.[0]||'Chromium')");
        s=change(s,old,body);
    }
    // Accessibility labels can contain a complete message after a fixed prefix.
    s=change(s,/const KEEP_LABEL = [^\n]+/,"const KEEP_LABEL = /^(?:message|send|chat|conversation|thread|reply|composer|textbox|messages|消息|发送|聊天|回复|輸入|傳送|訊息)$/i;");
    s=change(s,/const mask = v => String\(v\).replace\([^\n]+/,"const mask = v => /^(?:true|false|auto|ltr|rtl|textbox|button|main|list|listitem|application|row|grid|dialog|send|chat|message|msg-container|composer|contenteditable|plaintext-only)$/i.test(v) ? v : btRedact(v);");
    s=change(s,/location\.hostname \+ location\.pathname\.replace\([^\n]+?, '.*?'\)\.slice\(0, 60\)/,'location.hostname');
    s=change(s,"console.warn('[BT-HEALTH]', code, text);","console.warn('[BT-HEALTH]', code, btRedact(text));");
    return change(s,"console.warn('[BT-HEALTH] check failed', e);","console.warn('[BT-HEALTH] check failed', btRedact(e));");
}
function guard(s) {
    s=change(s,'host: location.hostname, path: location.pathname, surface:', 'host: location.hostname, surface:');
    return change(s,'editor: ed ? ed.outerHTML.slice(0, 300) : null, quote: q','editor: ed ? ed.tagName : null, quote: !!q');
}
function crm(s) {
    return change(logger(s),"console.log('[BT-CRM]', { site: CRM_SITE, key: key, label: label });",
        "console.log('[BT-CRM]', { site: CRM_SITE, hasKey: !!key, hasLabel: !!label });");
}
function failures(s) {
    s=change(s,'const clean=',projection+'const clean=');
    s=change(s,'return{t:now,','return btPrivacy.failure({t:now,');
    s=change(s,'trail:steps};','trail:steps});');
    s=change(s,'read(store).concat(entry).slice(-MAX)','read(store).concat(entry).slice(-MAX).map(btPrivacy.failure)');
    s=change(s,'const rows=read(store),','const rows=read(store).map(btPrivacy.failure),');
    return change(s,"'版本：'+build,'导出时间：'+now.toLocaleString('zh-CN'),'账号标记：'+account,'当前设置：'+settings",
        "'版本：'+btPrivacy.version(build),'导出时间：'+now.toLocaleString('zh-CN')");
}
function server(s) {
    s=change(s,"console.error('LAN initialization failed:',e.message)","console.error('LAN initialization failed')");
    return change(s,"console.error('  [bridge] failed to start:', err.message)","console.error('  [bridge] failed to start')");
}
function service(s) {
    return change(s,/console\.warn\('\[translate\] '[^;]+\);/,"console.warn('[translate] 不支持可选参数，已去掉重发');");
}
module.exports={service,server,diagnostic,guard,crm,logger,web,failures,diagnosticPrivacy,modelWarning};
