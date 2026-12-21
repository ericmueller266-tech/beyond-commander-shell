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
module.exports={addresses,isolate,web,signal};
