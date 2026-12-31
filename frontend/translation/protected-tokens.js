  // ===== 数字、金额、日期、网址、邮箱：翻完核对 =====

  const RE_LINK = /\bhttps?:\/\/[^\s<>"'）)，。！？；、]+|\bwww\.[^\s<>"'）)，。！？；、]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
  function tokenList(text) {
    const src=String(text||"").replace(/[，。！？；、]/g," ").normalize("NFKC");
    const list=[];
    const rest=src.replace(RE_LINK,t=>{
      const raw=t.replace(/[.,!?;:，。！？；：、]+$/,"");
      const key=raw.replace(/\/$/,"").replace(/^(?:https?:\/\/|www\.)[^/?#]+/i,h=>h.toLowerCase())
        .replace(/^([^/:?#@]+)@([^/]+)$/,(_,user,domain)=>user+"@"+domain.toLowerCase());
      list.push({raw,key:"url:"+key,required:true});
      return " ";
    });
    const numbers=/[$€£¥]?[+-]?\d+(?:[,.' ]\d{3}(?!\d))*(?:[.,]\d+|(?:[/:年月-]\d+){1,2}日?)?(?:[ ]?%)?/g;
    for(const [raw] of rest.matchAll(numbers)){
      const key=raw.replace(/^[$€£¥]/,"").replace(/(\d)(?:[,' ](?=\d{3}(?!\d))|\.(?=\d{3}[.,])|(?<=\.\d{3})\.(?=\d{3}(?!\d)))/g,"$1")
        .replace(/(\d),(\d)/,"$1.$2").replace(/[年月-](?=\d)/g,(s,i)=>i?"/":s)
        .replace(/日$/,"").replace(/ %$/,"%").replace(/\.0+(?=%?$)/,"");
      list.push({raw,key:"num:"+key,required:/\d{2}|[$€£¥%:/.,+-]/.test(raw)});
    }
    return list;
  }
  function protectedTokens(text){return tokenList(text).map(t=>t.raw);}
  function missingTokens(text,translated){
    const counts=new Map();
    for(const {key} of tokenList(translated))counts.set(key,(counts.get(key)||0)+1);
    const missing=[];
    for(const {raw,key,required} of tokenList(text)){
      if(!required)continue;
      const n=counts.get(key)||0;
      if(n)counts.set(key,n-1);else missing.push(raw);
    }
    return missing;
  }
