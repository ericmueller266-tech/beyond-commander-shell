 function warn(message){
   if(globalThis.__sdNotice)return globalThis.__sdNotice(message);
   if(!document.body)return;
   const n=document.getElementById('bt-sd-warning')||document.createElement('div');
   n.id='bt-sd-warning';n.dataset.trOwned='1';n.setAttribute('role','alert');
   n.style.cssText='position:fixed;bottom:80px;left:20%;z-index:2147483647;padding:10px;background:#30272a;color:white;pointer-events:none';
   n.textContent=message;document.body.append(n);setTimeout(()=>n.remove(),4500);
 }
 function guard(e){
   if(closed || owned(e.target))return;
   const key=e.type.startsWith('key'),paragraph=e.type==='beforeinput',submit=e.type==='submit';
   if(!ready()){
     const entering=e.type==='compositionstart'||e.type==='paste'||e.type==='drop'||
       paragraph&&e.inputType.startsWith('insert')||
       e.type==='keydown'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.key?.length===1||e.keyCode===229);
     const box=entering&&e.target.closest?.(editFields);
     if(box&&sendSurface(box)&&!auxiliary(e)){
       block(e);
       if(e.type==='compositionstart')box.blur();
       if(!e.repeat)warn('发送保护尚未就绪，聊天输入已暂停。连接恢复后可继续输入。');
       return;
     }
   }
   if(['compositionstart','paste','drop'].includes(e.type))return;
   if(paragraph&&!/^insert(Paragraph|LineBreak)$/.test(e.inputType))return;
   if(key&&e.key!=='Enter'&&e.code!=='Enter'&&e.code!=='NumpadEnter'&&e.key!==' ')return;
   const surface=sendSurface(e.target)||submit&&(sendSurface(e.submitter)||e.target.querySelector(composer));
   const picker=e.target.closest?.('.FunPopover,[data-fun-overlay],.FunPanel,[class*="GifPicker" i],.module-sticker-picker');
   if(picker && pickerItem(e.target))return;
   const card=picker&&e.target.closest?.('button,[role=button],[role=option],[data-gif-id],[data-sticker-id]');
   if(card && (card.querySelector('img:not([class*=emoji i]),video') || card.matches('[data-gif-id],[data-sticker-id]'))){
     if(ready()&&globalThis.__btSendGate?.(e))return;
     block(e);return;
   }
   if(!surface||auxiliary(e,surface)||
      e.target.closest?.('.module-emoji-picker,.module-ReactionPickerPicker,.module-message__buttons'))return;
   const button=e.target.closest?.('button,[role="button"],input[type=submit],[data-testid*="send" i],[data-icon*="send" i],[aria-label^="send" i],[aria-label^="发送"],[class*="send-button" i]');
   if(!key&&!paragraph&&!submit&&!button || key&&e.key===' '&&!button)return;
   const label=button&&buttonName(button);
   if(button && /close|cancel|关闭|取消/i.test(label) && !/send|发送|傳送/i.test(label))return;
   if(button&&!/send|发送|傳送|送信|enviar/i.test(label)&&!button.closest('.CompositionArea__button-edit')&&
       /attach|add file|附件|mic|voice|录音|语音|menu|more|format/i.test(label))return;
   if(!button&&e.target.closest?.(editFields)){
     if(paragraph&&e.inputType==='insertLineBreak')return;
     if(key&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey)return;
     if(key&&(e.isComposing||e.keyCode===229)){
       document.body?.addEventListener(e.type,event=>{if(event===e)event.stopPropagation();},{once:true});
       return;
     }
   }
   const local=[...surface.querySelectorAll(editFields)].filter(n=>!owned(n)&&n.getClientRects().length&&!auxiliary({target:n},surface));
   const connected=ready()&&globalThis.__btSendGate;
   if(connected&&local.length<=1){
     try {
       const result=globalThis.__btSendGate(e);
       // The later translator listener must see the very same KeyboardEvent.
       if(result==='approved-enter' && e.target===local[0] && e.target.matches(field))approved.add(e);
       if(result)return;
     }
     catch { block(e);warn('无法核实编辑器状态，已阻止发送。');return; }
   }
   block(e);
   if(e.type==='click'||e.type==='keydown'&&!e.repeat||submit)
     warn(!connected?'发送保护尚未就绪或与指挥舱断开，未发送。':'无法确认输入框或发送按钮，未发送。');
 }
