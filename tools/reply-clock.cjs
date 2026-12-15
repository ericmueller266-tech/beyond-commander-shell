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
    current:()=>state.activeId&&recipientMatches(state)?state.activeId:'',
    draft:()=>({node:$('#composerInput'),value:$('#composerInput')?.value}),
    pulse:async(id,isTyping)=>{
      if(isTyping&&(!typingReady||!state.conversations.some(c=>c.id===id&&!c.isBlocked&&!c.isMessageRequest)))throw Error();
      return api('/api/conversations/'+encodeURIComponent(id)+'/typing',{
        method:'POST',signal:AbortSignal.timeout(4500),headers:{'content-type':'application/json'},body:JSON.stringify({isTyping}),keepalive:true
      });
    }
  });`);
    text=text.replace(/(async function send(?:Message|VoiceNote|Gif|AdultGif)\([^)]*\)\s*\{[\s\S]*?)(?=\n(?:async )?function |$)/g,body=>
      body.replace(/(if \(!r\.ok\) throw new Error\(r\.error \|\| '[^']+'\);)/,'$1\n    replyClock?.sent(id);'));
    if(text.split('replyClock?.sent(id);').length!==5)throw Error('Signal send hooks changed');
  }else{
    const anchor="        railButton('listen', '录音', 'mic',";
    inject(anchor,source+`
        const clockButton=railButton('replyClock','计时','replyClock',()=>{},'本地回复提醒（不向对方发送输入状态）');
        installReplyClock({
          root:ui,trigger:clockButton,notify,
          current:()=>{const n=choose();return n?(globalThis.__sdGate?.thread()||stamp(n)):'';},
          draft:()=>{const node=choose();return {node,value:node?value(node):''};},
          outbound:()=>messageList(true).filter(n=>!isIncoming(n)).at(-1),
          expired:()=>globalThis.__btRuntime?.host?.('replyDue',{},3000)?.catch(()=>{})
        });
`+anchor);
    inject("const primary=['translate','replies','crm','listen'];","const primary=['translate','replies','crm','listen','replyClock'];");
    inject("const BT_ICONS = {","const BT_ICONS = {replyClock:['M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20','M12 6v6l4 2'],");
  }
  fs.writeFileSync(file,text);
};
