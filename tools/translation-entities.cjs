'use strict';
function addresses(text, visit) {
    return text.replace(/https?:\/\/[^\s<>"“”。，、；！？]+|(?<![a-z0-9_.+-])[a-z0-9_.+-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}|(?<![a-z0-9_.@-])(?:www\.(?:[a-z0-9-]+\.)*[a-z0-9-]+|(?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:[/?#][^\s<>"“”。，、；！？]*)?/gi, value=>{
        let body=value.replace(/[.,!?;:'）】\]}]+$/u,'');
        if(body.endsWith(')')){
            const extra=body.split(')').length-body.split('(').length;
            if(extra>0)body=body.replace(/\)+$/,s=>s.slice(Math.min(extra,s.length)));
        }
        return visit(body)+value.slice(body.length);
    });
}
// Context markers must never expand into another message's addresses.
function isolate(text,context=[],instruction='') {
    let prefix='__BT_URL_';
    const all=[text,...context,instruction].join('\n');
    while(all.includes(prefix))prefix='_'+prefix;
    const links=[];
    const mask=value=>addresses(value,address=>prefix+(links.push(address)-1)+'__');
    const skip=!/\p{Script=Han}/u.test(text)&&!/\p{L}/u.test(addresses(text,()=>''));
    const wire=mask(text), count=links.length;
    const restore=value=>{
        if(!links.length)return value;
        const out=value.replace(new RegExp(prefix+'(\\d+)__','g'),(token,i)=>i<count?links[i]:token);
        if(out.includes(prefix))throw Error('链接或邮箱占位符异常，请核对原文后重试');
        return out;
    };
    return {text:wire,context:context.map(mask),instruction:mask(instruction),restore,skip};
}
function replace(source,anchor,value) {
    if(source.split(anchor).length!==2)throw Error('Translation entry changed: '+anchor);
    return source.replace(anchor,()=>value);
}
const helpers=addresses+'\n'+isolate+'\n';
function web(source){
    const anchor="const instruction=webInstruction(which,text,to,customPrompt==='reply'?'reply':'translate');";
    source=replace(source,'    function request(text, to, laneName',helpers+'    function request(text, to, laneName');
    source=replace(source,anchor,anchor+`
        const safe=isolate(text,contextMessages,instruction);
        if(customPrompt!=='reply' && safe.skip)return {promise:Promise.resolve(text),cancel(){}};`);
    source=replace(source,'            tasks.set(taskKey, task);',`            Object.assign(task,{text:safe.text,contextMessages:safe.context,instruction:safe.instruction,restore:safe.restore,original:text});
            tasks.set(taskKey, task);`);
    return replace(source,'        recordDelivery(task,error);',`        if (!error && task.restore) {
            try { out=task.restore(out); } catch(e) { error=e; }
            task.text=task.original;
        }
        recordDelivery(task,error);`);
}
function signal(source){
    return helpers+replace(source,'try{return await translateTracked(input,fetcher,signal,trail);}',`try{
   if(typeof input?.text!=='string'||!input.text.trim()||input.text.length>16000||
      !Array.isArray(input.context??[])||input.context?.some(x=>typeof x!=='string'||x.length>4000)||typeof (input.prompt??'')!=='string')
     return await translateTracked(input,fetcher,signal,trail);
   const safe=isolate(input.text,input.context??[],input.prompt??'');
   if(safe.skip && (input.mode??'translate')==='translate')return input.text;
   const result=await translateTracked({...input,text:safe.text,context:safe.context,prompt:safe.instruction},fetcher,signal,trail);
   return safe.restore(result);
 }`);
}
function entityDifference(source,translation) {
    if(!source || source===translation)return '';
    function collect(value){
        const items=[];
        const plain=addresses(value,v=>{items.push([v,v]);return ' ';});
        const money={USD:'$',CNY:'¥',RMB:'¥',EUR:'€',GBP:'£'};
        // Keep leading zeros in identifiers. Strip grouping only in complete
        // triples, and keep the last decimal separator in mixed formats.
        const number=/([+-]?)\s*(?:(USD|CNY|RMB|EUR|GBP|[$¥€£])\s*)?([+-]?\d{1,3}(?:[,.'’ \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|[+-]?\d+(?:[.,]\d+)?)(?:\s*(USD|CNY|RMB|EUR|GBP|[$¥€£]))?/gi;
        let rest=plain.normalize('NFKC').replace(/\b(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d)[A-Z0-9]+(?:-[A-Z0-9]+)*\b/gi,id=>{
            if(/^(?:(?:USD|CNY|RMB|GBP|EUR)\d+|\d+(?:USD|CNY|RMB|GBP|EUR))$/i.test(id))return id;
            items.push([id,id]);return ' ';
        });
        for(const m of rest.matchAll(number)){
            const unit=(m[2]||m[4]||'').toUpperCase();
            const amount=m[3].replace(/['’ \u00a0\u202f]/g,'').replace(/[.,](?=\d{3}(?:[.,]|$))/g,'').replace(',','.').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
            items.push([(money[unit]||unit)+m[1]+amount,m[0].trim()]);
        }
        return items;
    }
    const left=collect(source),right=collect(translation);
    const counts=new Map();
    for(const [k] of left)counts.set(k,(counts.get(k)||0)+1);
    for(const [k] of right)counts.set(k,(counts.get(k)||0)-1);
    function diff(list,sign){
        const result=[];
        for(const [k,v] of list)if(counts.get(k)*sign>0){
            counts.set(k,counts.get(k)-sign);
            result.push(v.length>90?v.slice(0,42)+'…'+v.slice(-42):v);
        }
        return result.slice(0,6).join('、')+(result.length>6?' 等':'');
    }
    const missing=diff(left,1), added=diff(right,-1);
    return missing||added?'请核对数字、金额或地址\n原文有：'+(missing||'无')+'\n译文有：'+(added||'无'):'';
}
module.exports={addresses,isolate,web,signal,entityDifference};
