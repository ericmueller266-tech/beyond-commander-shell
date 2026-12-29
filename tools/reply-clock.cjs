const fs=require('node:fs');
const path=require('node:path');

module.exports=directory=>{
  const file=path.join(directory,'public/app.js');
  const source=fs.readFileSync(path.join(__dirname,'../frontend/core/reply-clock.js'),'utf8');
  let text=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  if(text.includes('function installReplyClock('))return;
  function inject(from,to){
    if(text.split(from).length!==2)throw Error('reply clock UI changed '+from);
    text=text.replace(from,()=>to);
  }
  {
    inject('const state = {',source+'\nlet replyClock;\nconst state = {');
    const init="  window.addEventListener('pagehide', () => state.outgoingTyping.stop());";
    inject(init,init+`
  const clock=document.createElement('button');
  clock.type='button';clock.className='voice-btn';clock.id='replyClockBtn';
  clock.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>';
  clock.title='模拟正在输入 · 对方是否能看到取决于双方设置';
  clock.setAttribute('aria-label','模拟正在输入');
  const rail=document.getElementById('bt-rail');
  if(rail){clock.className='bt-rail-btn';clock.dataset.btAction='replyClock';rail.querySelector('[data-bt-action="media"]').after(clock);rail.dispatchEvent(new Event('clockready'));}
  else $('#voiceBtn').after(clock);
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
    // 语音在读取文件前就已选定会话。等接口返回再按会话查找会误停用户新开的计时器。
    const expected=new Set(['Message','VoiceNote','Gif','AdultGif']);
    text=text.replace(/(async function send(Message|VoiceNote|Gif|AdultGif)\([^)]*\)\s*\{)([\s\S]*?)(?=\n(?:async )?function |$)/g,(_,head,kind,body)=>{
      const voice=kind==='VoiceNote';
      const key=voice?'id':'state.activeId';
      const anchor=kind.endsWith('Gif') ? /if \(!r\.ok\) throw new Error\(r\.error \|\| '[^']+'\);/ :
        /if \((?:r\.conversationId && )?r\.conversationId !== id\) throw new Error\('[^']+'\);/;
      if(!expected.delete(kind)||!anchor.test(body))throw Error('Signal send receipt changed: '+kind);
      // 旧版动图接口只回 ok。若附带会话编号，仍要求它与请求一致。
      const confirm=kind.endsWith('Gif')?'if (r.conversationId == null || r.conversationId === id) ':'';
      return head+'\n  const confirmClock = replyClock?.captureSend('+key+');'+
        body.replace(anchor,'$&\n    '+confirm+'confirmClock?.();');
    });
    if(expected.size)throw Error('Signal send hooks changed');
  }
  fs.writeFileSync(file,text);
};
