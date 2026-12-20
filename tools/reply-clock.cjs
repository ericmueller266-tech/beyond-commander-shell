const fs=require('node:fs');
const path=require('node:path');

module.exports=(directory,web)=>{
  const file=path.join(directory,web?'public/app.js':'contentscript/wbx-translate.js');
  const source=fs.readFileSync(path.join(__dirname,'assets/reply-clock.js'),'utf8');
  let text=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  if(text.includes('function installReplyClock('))return;
  function inject(from,to){
    if(text.split(from).length!==2)throw Error('reply clock UI changed '+from);
    text=text.replace(from,()=>to);
  }
  if(web){
    inject('const state = {',source+'\nlet replyClock;\nconst state = {');
    const init="  window.addEventListener('pagehide', () => state.outgoingTyping.stop());";
    inject(init,init+`
  const clock=document.createElement('button');
  clock.type='button';clock.className='voice-btn';clock.textContent='◷';
  clock.style.fontSize='22px';clock.title='模拟正在输入 · 对方是否能看到取决于双方设置';
  clock.setAttribute('aria-label','模拟正在输入');$('#voiceBtn').after(clock);
  replyClock=installReplyClock({
    root:document.body,trigger:clock,notify:text=>toast(text),
    contact:id=>{const c=state.conversations.find(c=>c.id===id);return c?.title||c?.name||'Signal 会话';},
    returnTo:id=>{if(!state.conversations.some(c=>c.id===id))return false;void openConversation(id);return true;},
    expired:(token,name)=>document.dispatchEvent(new CustomEvent('bt-reply-due',{detail:JSON.stringify({token,name})})),
    read:token=>document.dispatchEvent(new CustomEvent('bt-reply-read',{detail:token})),
    current:()=>state.activeId&&recipientMatches(state)?state.activeId:'',
    draft:()=>({node:$('#composerInput'),value:$('#composerInput')?.value}),
    pulse:async(id,isTyping)=>{
      if(isTyping&&(!typingReady||!state.conversations.some(c=>c.id===id&&!c.isBlocked&&!c.isMessageRequest)))throw Error();
      return api('/api/conversations/'+encodeURIComponent(id)+'/typing',{
        method:'POST',signal:AbortSignal.timeout(4500),headers:{'content-type':'application/json'},body:JSON.stringify({isTyping}),keepalive:true
      });
    }
  });
  document.addEventListener('bt-reply-jump',e=>replyClock.jump(e.detail));`);
    text=text.replace(/(async function send(?:Message|VoiceNote|Gif|AdultGif)\([^)]*\)\s*\{[\s\S]*?)(?=\n(?:async )?function |$)/g,body=>
      body.replace(/(if \(!r\.ok\) throw new Error\(r\.error \|\| '[^']+'\);)/,'$1\n    replyClock?.sent(id);'));
    if(text.split('replyClock?.sent(id);').length!==5)throw Error('Signal send hooks changed');
  }else{
    inject("['en', '英语'], ['ja', '日语'], ['ko', '韩语'], ['yue', '粤语（香港）']", "['en', '英语'], ['zh-CN', '中文（须翻译核对）'], ['ja', '日语'], ['ko', '韩语'], ['yue', '粤语（香港）']");
    inject("const hanTarget = () => cfg.lang === 'yue'", "const hanTarget = () => cfg.lang === 'zh-CN' || cfg.lang === 'yue'");
    inject("const hanOk = text => cfg.lang === 'yue'", "const hanOk = text => cfg.lang === 'zh-CN' || cfg.lang === 'yue'");
    inject("if (!hanConfirm || manualDraft) return;", "if(cfg.lang==='zh-CN')return notify('中文发送须先翻译并核对');if (!hanConfirm || manualDraft) return;");
    inject("return hanConfirm && manualDraft", "return cfg.lang!=='zh-CN' && hanConfirm && manualDraft");
    inject("job = request(s.text, cfg.lang, 'draft', false, contextMessages);","job = request(s.text, cfg.lang, 'draft', cfg.lang==='zh-CN', contextMessages, null, {manual:true});");
    inject("else if (autoSend && !fallbackNote", "else if (cfg.lang==='zh-CN') notify('中文已通过翻译通道，请核对后再次发送');\n            else if (autoSend && !fallbackNote");
    inject("if (cfg.draft === 'off') return false;\n        if (translated", "if (cfg.lang==='zh-CN' && cfg.draft==='off')return true;\n        if (cfg.draft === 'off') return false;\n        if (translated");
    inject("if (needsReview()) return notify('译文为空，请重新翻译');\n        if (needsTranslation(text))", "if (needsReview()) return notify('译文为空，请重新翻译');\n        if(cfg.lang==='zh-CN' && cfg.draft==='off') return notify('请先开启输入翻译通道，未发送');\n        if (needsTranslation(text))");
    inject('    function stamp(el) {',fs.readFileSync(path.join(__dirname,'assets/chat-identity.js'),'utf8')+'\n    function stamp(el) {\n        if(WA&&el)return waStamp(el);');
    inject('const webChatKey=()=>editor?JSON.stringify([environmentScope(),stamp(editor)]):\'\';',`const webChatKey=()=>editor?JSON.stringify([environmentScope(),stamp(editor)]):'';
    function savedChatPreferences(){
        const key=webChatKey(),scope=environmentScope(),wb=cfg.workbench;
        if(!wb.chats?.[key]&&editor){
            const legacy=globalThis.__sdGate?['signalDesktop',globalThis.__sdGate.thread(),globalThis.__sdGate.label()]:WA?[location.href,waHeaderLabel()]:null;
            if(legacy&&legacy.at(-1)){
                const old=JSON.stringify([scope,JSON.stringify(legacy)]);
                if(wb.chats?.[old]){
                    wb.chats[key]={...wb.chats[old]};
                    if(key!==old)delete wb.chats[old];
                }
            }
        }
        return chatPreferences(wb,scope,key);
    }`);
    inject('Object.assign(cfg,chatPreferences(cfg.workbench,environmentScope(),webChatKey()))','Object.assign(cfg,savedChatPreferences())');
    inject("    async function translateDraft(el, autoSend = false) {","    async function translateDraft(el, autoSend = false) {\n        if(WA&&stamp(el)==='wa:pending')return notify('正在确认 WhatsApp 联系人，原文保留，请稍后重试');");
    inject("if(!webChatKey())return;if(addressField)", "if(!webChatKey()||context==='wa:pending')return;if(addressField)");
    inject("if(!editor||stamp(editor)!==context)return;", "if(!editor||context==='wa:pending'||stamp(editor)!==context)return;");
    inject('    function setLang(v) {','    function setLang(v) {\n        sync();');
    const anchor="        railButton('listen', '录音', 'mic',";
    inject("if (own(e.target) || writing) return;", "if (e.__btTypingOnly || own(e.target) || writing) return;");
    inject(anchor,source+`
        const nativeSignal=globalThis.__sdGate;
`+fs.readFileSync(path.join(__dirname,'assets/web-typing.js'),'utf8')+`
        const clockButton=railButton('replyClock','输入','replyClock',()=>{},'模拟正在输入（对方能否看到取决于平台和设置）');
        const clockContact=()=>nativeSignal?.label()||waHeaderLabel()||
          document.querySelector('[role="main"] header h2,gv-message-list-header [title],header [role="heading"]')?.textContent?.trim()||'当前会话';
        const clock=installReplyClock({
          root:ui,trigger:clockButton,notify,
          contact:clockContact,
          pulse:nativeSignal?(key,on)=>globalThis.__btRuntime.host('sdTyping',{thread:key,on},2500):webPulse,
          returnTo:(key,name)=>{
            if(WA&&key.startsWith('wa:')){
              const id=key.slice(3);
              if(!document.dispatchEvent(new CustomEvent('bt-wa-reminder-open',{detail:id,cancelable:true}))){
                setTimeout(()=>{if(webThread(choose())!==key)notify('未切换到目标会话，请手动选择 '+name);},2000);
                return true;
              }
            }
            const nodes=nativeSignal?[...document.querySelectorAll('.module-conversation-list__item--contact-or-conversation[data-id]')].filter(n=>'signal:'+n.dataset.id===key):
              WA?waReminderRows(key,name):
              webReminderRows(key);
            if(nodes.length!==1){if(!nativeSignal)notify('请在会话列表选择 '+name);return false;}
            if(nativeSignal){nodes[0].click();return true;}
            if(WA){
              const row=nodes[0].closest('[role="row"],[role="listitem"]')||nodes[0];
              row.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));
              row.click();return true;
            }
            (nodes[0].closest('[role="row"]')||nodes[0]).click();return true;
          },
          current:()=>{const n=choose();return n?(nativeSignal?nativeSignal.thread():webThread(n)):'';},
          draft:()=>{const node=choose();return {node,value:node?value(node):''};},
          outbound:()=>messageList(true).filter(n=>!isIncoming(n)).at(-1),
          expired:(token,name)=>globalThis.__btRuntime?.host?.('replyDue',{token,name},3000)?.catch(()=>{}),
          read:token=>globalThis.__btRuntime?.host?.('replyRead',{token},3000)?.catch(()=>{})
        });
        globalThis.__btReplyJump=clock.jump;
        globalThis.__btReplyTarget=clock.target;
`+anchor);
    inject("const primary=['translate','replies','crm','listen'];","const primary=['translate','replies','crm','listen','replyClock'];");
    inject("const BT_ICONS = {","const BT_ICONS = {replyClock:['M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20','M12 6v6l4 2'],");
  }
  fs.writeFileSync(file,text);
};
