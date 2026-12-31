// One buffer per caller. A contact log cannot opt into translation-only
// details, and only the fixed codes below can pass the redaction step.
function createDiagnosticLog(storage,btLogKey,BT_UI_VERSION,sendCodes=false){
    let btLogBuf = [], btLogTimer = null;
    const btPrivacy=(function diagnosticPrivacy() {
    const pick=(value,pattern,other='')=>typeof value==='string' && pattern.test(value) ? value : other;
    const provider=v=>pick(v,/^(?:openai|anthropic|gemini|deepseek|cohere|venice|fireworks|local|edge|google|deepl|hymt|off|ai|custom)$/,'custom');
    const language=v=>pick(v,/^[a-z]{2,3}(?:-[A-Z][a-zA-Z]{1,3})?$/,'?');
    const version=v=>pick(v,/^\d{1,6}(?:\.\d{1,6}){0,4}$/);
    const count=v=>Number.isSafeInteger(v)&&v>=0?v:0;
    function summary(value) {
        const s=String(value??'');
        if (/^\[已隐藏 \d+ 字(?: 含中文)?\]$/.test(s)) return s;
        if (/^(?:用户(?:同意|选择不)改用(?:微软|谷歌)|(?:腾讯混元|微软翻译|谷歌翻译|AI 通道)不可用，询问是否改用(?:微软|谷歌)|\[(?:draft|reverse|bubble)\] 选的=(?:local|edge|hymt|google|ai|custom|openai) 实际用=(?:edge|google|hymt|ai|local))$/.test(s)) return s;
        if(sendCodes){
            if (/^plain-rejected:rev-(?:gesture|context|surface|edit|thread|visible|policy)$/.test(s)) return s;
            if (/^(?:plain-rejected|translated-rejected|untrusted-input-cancel):(?:no-draft|el|visible|safe|epoch|rev|mark|config|url|text|raw|unusable)$/.test(s)) return s;
        }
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
    })();
    const btRedact = btPrivacy.summary;
    function btLog(level, msg) {
        btLogBuf.push({ t: Date.now(), l: level, m: btRedact(msg), v: BT_UI_VERSION });
        if (btLogBuf.length > 100) btLogBuf.splice(0, btLogBuf.length - 100);
        if (!btLogTimer) btLogTimer = setTimeout(btLogFlush, 3000);
    }
    async function btLogFlush() {
        clearTimeout(btLogTimer); btLogTimer = null;
        const add = btLogBuf; btLogBuf = [];
        if (!add.length) return;
        try { const cur = (await storage.get(btLogKey))[btLogKey]; await storage.set({ [btLogKey]: (Array.isArray(cur) ? cur : []).concat(add).slice(-200).map(btPrivacy.log) }); } catch {}
    }
    const btOwnStack = s => /wbx-[a-z-]+\.js|bt-[a-z-]+\.js|chrome-extension:\/\//.test(String(s || ''));
    addEventListener('error', e => { if (btOwnStack(e.filename) || btOwnStack(e.error?.stack)) btLog('error', (e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno + (e.error?.stack ? '\n' + String(e.error.stack).slice(0, 400) : '')); });
    addEventListener('unhandledrejection', e => { if (btOwnStack(e.reason?.stack)) btLog('error', '未处理的异常：' + (e.reason?.message || e.reason) + '\n' + String(e.reason.stack).slice(0, 400)); });
    addEventListener('pagehide', () => { btLogFlush(); });
    function clearBuffer(){btLogBuf=[];}
    return {btPrivacy,btLog,btRedact,btLogFlush,clearBuffer};
}
