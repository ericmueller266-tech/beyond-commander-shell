'use strict';
// Chinese allows the subject before 当然. An English translation may front
// the adverb, but it should still preserve the speaker and not introduce a preamble.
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
function guard(text) {
    const start='function looksLikeAnswer(';
    const before='ANSWER_OPENERS.test(o)&&!SOURCE_OPENERS.test(src)';
    if(text.split(before).length!==2 || text.split(start).length!==2)throw Error('answer guard changed');
    const result='o';
    return text.replace('export '+start,()=>translatedOpener.toString()+'\n'+modelPreface.toString()+'\n'+('export ')+start)
        .replace(before,'modelPreface('+result+',src) || ('+before+' && !translatedOpener('+result+',src))');
}
function signalService(text) {
    const anchor='const e=new Error(\'AI 两次都没有按翻译回答';
    if (!text.includes(anchor)||!text.includes('translateOnce({...input,strict:true}')) throw Error('strict retry changed');
    return guard(text).replace('translateOnce({...input,strict:true}', 'translateOnce({...input,context:[],strict:true}')
        .replace(/(catch\(e\)\{deadline\.throwIfAborted\(\);note\(trail,input\.provider\+'（严格重试）',netReason\(e,'网络到不了这个服务'\)\);)\}/,
          "$1const failure=new Error('翻译重试失败，请检查网络与通道设置后重试。');failure.trailed=true;throw failure;}");
}
function uiErrors(text) {
    const line='  return text.replace(';
    if(text.split(line).length!==2)throw Error('UI errors changed');
    return text.replace(line,"  if(text.startsWith('翻译失败，原文保留：AI 两次都没有按翻译回答，没有替换。')) return '两次翻译结果均未通过核对，已保留原文。请重试或更换翻译通道。';\n"+line);
}
module.exports={guard,signalService,uiErrors,translatedOpener};
