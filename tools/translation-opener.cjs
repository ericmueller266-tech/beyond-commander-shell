'use strict';
// Chinese allows the subject before 当然. An English translation may front
// the adverb, but it should still preserve the speaker and not introduce a preamble.
function translatedOpener(out,src) {
    const match = /^[“"'‘「『\s]*(我(?:们)?|你(?:们)?|他(?:们)?|她(?:们)?)[，,\s]*(?:当然|自然是|肯定|确实|绝对)/u.exec(src);
    if (!match) return false;
    const subject = ({我:'i',我们:'we',你:'you',你们:'you',他:'he',她:'she',他们:'they',她们:'they'})[match[1]];
    const lead = /^(?:of course|certainly|absolutely|sure)[,，\s]+(i|we|you|he|she|they)\b/i.exec(out);
    return !!lead && lead[1].toLowerCase()===subject &&
        !/\b(?:i|we)(?:['’]d|['’]m|['’]re| can| will| would| am| are)?\s*(?:be )?(?:happy to |glad to )?(?:help|translate|assist|provide)\b|\b(?:here(?:['’]s| is)|the translation|as an ai)\b/i.test(out);
}
function guard(text,signal) {
    const start='function looksLikeAnswer(';
    const before=signal?'ANSWER_OPENERS.test(o)&&!SOURCE_OPENERS.test(src)':'ANSWER_OPENERS.test(out) && !SOURCE_OPENERS.test(src)';
    if(text.split(before).length!==2 || text.split(start).length!==2)throw Error('answer guard changed');
    return text.replace(signal?'export '+start:start,()=>translatedOpener.toString()+'\n'+(signal?'export ':'')+start)
        .replace(before,before+' && !translatedOpener('+(signal?'o':'out')+',src)');
}
function signalService(text) {
    const anchor='const e=new Error(\'AI 两次都没有按翻译回答';
    if (!text.includes(anchor)||!text.includes('translateOnce({...input,strict:true}')) throw Error('strict retry changed');
    return guard(text,true).replace('translateOnce({...input,strict:true}', 'translateOnce({...input,context:[],strict:true}')
        .replace(/(catch\(e\)\{deadline\.throwIfAborted\(\);note\(trail,input\.provider\+'（严格重试）',netReason\(e,'网络到不了这个服务'\)\);)\}/,
          "$1const failure=new Error('翻译重试失败，请检查网络与通道设置后重试。');failure.trailed=true;throw failure;}");
}
function uiErrors(text) {
    const line='  return text.replace(';
    if(text.split(line).length!==2)throw Error('UI errors changed');
    return text.replace(line,"  if(text.startsWith('翻译失败，原文保留：AI 两次都没有按翻译回答，没有替换。')) return '两次翻译结果均未通过核对，已保留原文。请重试或更换翻译通道。';\n"+line);
}
module.exports={guard,signalService,uiErrors,translatedOpener};
