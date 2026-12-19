// Only enable the observed chat composer, never generic fields on profile or sign-in screens.
const fs=require('node:fs'),path=require('node:path');
module.exports=function(dir){
 const hosts=['badoo.com','www.badoo.com','euw4.badoo.com'];
 const site=JSON.stringify(hosts)+'.includes(location.hostname)';
 const route="(/^\\/(?:[a-z]{2}(?:-[a-z]{2})?\\/)?messages\\/[^/]+/i.test(location.pathname))";
 const field='form.csms-chat-composer-frame textarea.csms-chat-controls-base-input-message__field';
 const send='form.csms-chat-composer-frame > .csms-chat-composer-frame__action:last-child button.csms-chat-composer-action--active';
 const message='.csms-chat-messages .csms-chat-message-item .csms-chat-bubble-simple__content > .csms-chat-message-content-text > .csms-chat-message-content-text__message';
 function patch(file,fn){
   const location=path.join(dir,file);
   let source=fs.readFileSync(location,'utf8').replaceAll('\r\n','\n');
   if(source.includes('euw4.badoo.com'))return;
   fn((from,to)=>{
      if(source.split(from).length!==2)throw Error('Badoo hook: '+file+' '+from);
      source=source.replace(from,()=>to);
   });
   fs.writeFileSync(location,source);
 }
 patch('manifest.json',swap=>{
   const source=fs.readFileSync(path.join(dir,'manifest.json'),'utf8').replaceAll('\r\n','\n');
   const manifest=JSON.parse(source);
   for(const g of manifest.content_scripts)if(g.matches.includes('https://pof.com/*'))
     g.matches.push(...hosts.map(h=>'https://'+h+'/*'));
   swap(source,JSON.stringify(manifest,null,2)+'\n');
 });
 for(const file of ['wbx-translate.js','wbx-main-send-guard.js'])patch('contentscript/'+file,swap=>{
   const start="['www.pof.com', 'pof.com'].includes(location.hostname)";
   swap(start,start+' || ('+site+' && '+route+')');
   const input='if (!active()) return [];';
   swap(input,input+"\n        if("+site+")return [...document.querySelectorAll('"+field+"')].filter(el=>visible(el)&&!owned(el)&&!el.disabled&&!el.readOnly);");
   const guard="if (!b || owned(b) || !visible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return null;";
   swap(guard,guard+"\n        if("+site+")return b.matches('"+send+"')?b:null;");
   if(file==='wbx-main-send-guard.js'){
     const camera=site+"&&b?.matches('form.csms-chat-composer-frame > .csms-chat-composer-frame__action:first-child > button.csms-chat-composer-action--base[type=button]')";
     swap("function protectControl(e) {","function protectControl(e) {\n    {const b=eventTarget(e)?.closest?.('button');if("+camera+")return;}");
     swap("if (adapter.sendButton(b) || popupRoute(b).length) return null;","if ("+camera+")return null;\n    if (adapter.sendButton(b) || popupRoute(b).length) return null;");

     return;
   }
   swap('location.hostname === "pof.com"))','location.hostname === "pof.com" || '+site+'))');
   swap('const POF =','const BADOO='+site+';\n    const POF =');
   swap('function senderBySite(el) {',"function senderBySite(el) {if(BADOO)return el.closest('.csms-chat-message-item--out')?'我':'对方';");
   swap('function isMessageText(el, keep = false) {',"function isMessageText(el, keep = false) {if(BADOO)return el.matches('"+message+"')&&!own(el)&&!!original(el)&&!!el.getClientRects().length;");
   swap('if (!composerAdapter.active()) return result;', "if (!composerAdapter.active()) return result;\n        if(BADOO)return new Set([...document.querySelectorAll('"+message+"')].filter(el=>nearScreen(el)&&isMessageText(el)));");
   swap("if (!POF) railButton('crm'","if (!POF&&!BADOO) railButton('crm'");
   swap("if (!POF) railButton('media'","if (!POF&&!BADOO) railButton('media'");
 });
 patch('contentscript/wbx-input-lock.js',swap=>{
   swap("if (host === 'web.whatsapp.com')", "if("+site+")return "+route+"&&!!target?.closest?.('form.csms-chat-composer-frame');\n        if (host === 'web.whatsapp.com')");
   swap("if (!b) return false;\n        const words", "if (!b) return false;\n        if("+site+")return b.matches('"+send+"');\n        const words");
 });
 patch('background/bt-remote-host.js',swap=>swap("'www.pof.com','pof.com'];","'www.pof.com','pof.com',..."+JSON.stringify(hosts)+"];"));
 patch('background/worker.js',swap=>swap("url.hostname === 'pof.com'","url.hostname === 'pof.com' || "+JSON.stringify(hosts)+".includes(url.hostname)"));
};
