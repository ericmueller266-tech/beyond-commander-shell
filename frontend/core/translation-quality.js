    // The source itself may say "I can't do that" / "抱歉我做不到"; a faithful translation of it is not a refusal.
    const SOURCE_INABILITY = /做不到|办不到|做不了|帮不了|处理不了|无法|不能|不可以|没办法|没法|不行|不会|抱歉|对不起|不好意思|遗憾|sorry|can'?t|cannot|unable|won'?t/i;
    function isRefusal(text, source) {
        if (!text || text.length > 500) return false;
        if (!REFUSAL_PATTERNS.some(re => re.test(text))) return false;
        return !(typeof source === 'string' && SOURCE_INABILITY.test(source));
    }
    // An AI channel sometimes answers the message instead of translating it.
    const ANSWER_OPENERS = /^(?:sure|certainly|of course|absolutely|here(?:'s| is| are)|i(?:'d| would) be happy|i can help|as an ai|okay[,!]? here|好的[，,]?\s*(?:以下|这是)|当然[，,]?\s*(?:可以|以下)|以下是|这是(?:翻译|译文))/i;
    const SOURCE_OPENERS = /^(?:好的|好|当然|没问题|可以|行|嗯|ok|okay|sure|yes|是的|对)/i;
    function translatedOpener(out,src) {
    // A stand-alone affirmation may precede a sentence. Require a boundary
    // on both sides, and never accept an opener that drops that sentence.
    const intro=/^[“"'‘「『\s]*(?:绝对|絕對|肯定|确实|確實)(?:的)?(?:[，,。.!！、\s…—-]+|$)/u.exec(src);
    if(intro){
        const lead=/^(?:absolutely|certainly|of course|sure)(?:[，,。.!！、\s…—-]+|$)/i.exec(out);
        if(!lead || /[\p{L}\p{N}]/u.test(src.slice(intro[0].length))!==/[\p{L}\p{N}]/u.test(out.slice(lead[0].length)))return false;
    }else{
        const match = /^[“"'‘「『\s]*(我(?:们)?|你(?:们)?|他(?:们)?|她(?:们)?)[，,\s]*(?:当然|自然是|肯定|确实|绝对)/u.exec(src);
        if (!match) return false;
        const subject = ({我:'i',我们:'we',你:'you',你们:'you',他:'he',她:'she',他们:'they',她们:'they'})[match[1]];
        const lead = /^(?:of course|certainly|absolutely|sure)[,，\s]+(i|we|you|he|she|they)\b/i.exec(out);
        if(!lead||lead[1].toLowerCase()!==subject)return false;
    }
    if(/\b(?:help|assist)\b/i.test(out)&&!/帮|协助|援助/.test(src))return false;
    if(/\btranslat(?:e|ion)\b/i.test(out)&&!/翻译|译文/.test(src))return false;
    return !/\bprovide\b/i.test(out)||/提供/.test(src);
}
function modelPreface(out,src){
    return (/\bhere(?:['’]s| is| are)\s+(?:(?:the|your|a)\s+)?(?:english\s+)?translations?\b/i.test(out)&&!/翻译|译文|translation/i.test(src))||
        (/\bas an ai\b/i.test(out)&&!/作为.{0,4}(?:AI|人工智能)|as an ai/i.test(src));
}
function looksLikeAnswer(text, source) {
        if (!text || typeof source !== 'string') return false;
        const out = text.trim(), src = source.trim();
        if (modelPreface(out,src) || (ANSWER_OPENERS.test(out) && !SOURCE_OPENERS.test(src) && !translatedOpener(out,src))) return true;
        const han = (src.match(/[\u3400-\u9fff]/g) || []).length, ratio = han > src.length / 2 ? 6 : 3.5;
        return out.length > 160 && out.length > src.length * ratio;
    }
