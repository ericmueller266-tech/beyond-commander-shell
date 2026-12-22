/* Beyond Translator · background error log (UI 5.10). Only errors from Beyond's own modules are kept,
   in chrome.storage.local['bt:log:后台'] (last 200), exported from the chat page's 翻译 panel. */
(function () {
  'use strict';
  const KEY = 'bt:log:后台', VERSION = '5.13.6';
  let buf = [], timer = null;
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
const red = btPrivacy.summary;
  const own = s => /bt-[a-z-]+\.js|beyond-shell/.test(String(s || ''));
  async function flush() {
    clearTimeout(timer); timer = null;
    const add = buf; buf = [];
    if (!add.length) return;
    try { const cur = (await chrome.storage.local.get(KEY))[KEY]; await chrome.storage.local.set({ [KEY]: (Array.isArray(cur) ? cur : []).concat(add).slice(-200).map(btPrivacy.log) }); } catch {}
  }
  function log(level, msg) { buf.push({ t: Date.now(), l: level, m: red(msg), v: VERSION }); if (buf.length > 100) buf.splice(0, buf.length - 100); if (!timer) timer = setTimeout(flush, 3000); }
  self.addEventListener('error', e => { if (own(e.filename) || own(e.error && e.error.stack)) log('error', (e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno); });
  self.addEventListener('unhandledrejection', e => { const st = e.reason && e.reason.stack; if (own(st)) log('error', '未处理的异常：' + ((e.reason && e.reason.message) || e.reason) + '\n' + String(st).slice(0, 400)); });
  self.btLog = log;
})();
