// Keep Venice prompt and response handling aligned with the Signal translator.
const VENICE_CHAT_URL='https://api.venice.ai/api/v1/chat/completions';
function veniceBody(model,system,user){
 return {model,messages:[{role:'system',content:system},{role:'user',content:user}],stream:false,
  reasoning:{enabled:false},venice_parameters:{include_venice_system_prompt:false,disable_thinking:true,strip_thinking_response:true,enable_web_search:'off',enable_web_scraping:false,enable_web_citations:false,enable_x_search:false}};
}
function veniceText(data){
 const choice=data?.choices?.[0];
 const content=choice?.message?.content;
 const text=Array.isArray(content)?content.filter(x=>x.type==='text'||x.type==='output_text').map(x=>x.text||'').join('\n'):content;
 if(typeof text!=='string'||!text.trim())throw Error('Venice 未返回有效译文，请检查模型，原文已保留');
 return text.trim();
}
