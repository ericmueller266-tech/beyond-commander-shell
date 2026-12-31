 async function attachWhatsApp(file,options){
   const {current,resolveEditor}=options;
   const editor=resolveEditor(),main=editor?.closest('#main,[role="main"]'),footer=editor?.closest('footer');
   if(!main||!footer||!current())throw Error('原聊天输入框或发送保护尚未就绪，请重新打开媒体栏。');
   const documentFile=file.type==='image/gif', before=nativeDraftEvidence(main,file);
   if(before.size)throw Error('请先处理当前的 WhatsApp 附件草稿。');
   const transfer=new DataTransfer();transfer.items.add(file);
   // 附件入口必须是原输入栏中唯一的已知按钮。未知按钮可能是发送，页面其余位置也可能有同名控件。
   const label=/^(?:attach(?:ment| files?)?|paperclip|plus|附件|附加|添加附件|加号|파일|adjuntar|pièce jointe)$/i;
   const icon=/^(?:wds-ic-)?(?:clip|paperclip|plus|attach(?:ment)?)(?:[-_](?:rounded|filled|outline|button))*$/i;
   const usable=n=>n.getClientRects().length&&!n.disabled&&!n.closest('[data-tr-owned],[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"]')&&getComputedStyle(n).visibility==='visible';
   const findAttach=()=>{
     if(!current()||resolveEditor()!==editor||editor.closest('footer')!==footer)throw Error('原聊天输入框已变化，请重新选择附件。');
     const candidates=[...footer.querySelectorAll('button,[role="button"]')].filter(n=>{
       if(!usable(n))return false;
       const labels=[n.getAttribute('aria-label'),n.getAttribute('title'),n.textContent].filter(Boolean).map(s=>s.trim());
       const icons=[n,...n.querySelectorAll('[data-icon],[data-testid]')].flatMap(el=>[el.getAttribute('data-icon'),el.getAttribute('data-testid')]).filter(Boolean);
       if(/send|voice|ptt|emoji|sticker|gif|发送|语音|录音|表情|贴纸/i.test([...labels,...icons].join(' ')))return false;
       return labels.some(s=>label.test(s))||icons.some(s=>icon.test(s));
     });
     if(candidates.length>1)throw Error('无法唯一确认 WhatsApp 的附件菜单，请手动添加。');
     return candidates[0];
   };
   let attachButton=findAttach();
   for(let n=0;!attachButton&&n<20;n++){await new Promise(r=>setTimeout(r,100));attachButton=findAttach();}
   if(!attachButton)throw Error('未找到 WhatsApp 的附件菜单，请确认当前聊天已加载后重试。');
   const menuItem=()=>{
     const items=[...document.querySelectorAll('[role="menuitem"]')].filter(n=>{
       const title=(n.getAttribute('aria-label')||n.textContent).trim();
       return !n.closest('#ct-ui')&&usable(n)&&(documentFile?/^(Document|文档|文件)$/i:/^(Photos? (?:&|and) videos?|照片和视频|相片和影片|照片和影片)$/i).test(title);
     });
     if(items.length>1)throw Error('无法确认附件菜单，请关闭其他菜单后重试。');
     return items[0];
   };
   // 文件选择器可能挂在页面顶层，不能借用点击前就已打开的其他菜单。
   if(menuItem())throw Error('请先关闭已打开的附件菜单后重试。');
   attachButton.click();
   for(let n=0;n<12&&!menuItem();n++)await new Promise(r=>setTimeout(r,70));
   const item=menuItem();
   if(!item||!current()||resolveEditor()!==editor)throw Error('未能确认原聊天的附件菜单，请重新选择附件。');
   // WhatsApp creates its file input in a portal when the menu item is clicked.
   // Capture only that synchronous chooser, then let its own change handler build the draft.
   let target=null;
   function capture(e){
     const field=e.target;
     if(!(field instanceof HTMLInputElement)||field.type!=='file')return;
     e.preventDefault();
     const accepts=field.accept.toLowerCase().split(',').map(s=>s.trim());
     if(!field.disabled&&!field.hasAttribute('capture')&&(documentFile?accepts.some(v=>['*','*/*',''].includes(v)):accepts.some(v=>v==='video/*'||v===file.type)))target=field;
   }
   document.addEventListener('click',capture,true);
   try{item.click();}finally{document.removeEventListener('click',capture,true);}
   if(!target||!current()||resolveEditor()!==editor)throw Error('网页未打开所选类型的附件入口。');
   target.files=transfer.files;target.dispatchEvent(new Event('change',{bubbles:true}));
   const deadline=Date.now()+6000;
   while(Date.now()<deadline){
     if(options.cancelled?.())throw Error('附件预览已关闭');
     if(main.isConnected&&[...nativeDraftEvidence(main,file)].some(el=>!before.has(el)))return documentFile?'GIF 原文件已加入 WhatsApp 文档草稿':'视频已加入 WhatsApp 附件草稿';
     await new Promise(r=>setTimeout(r,150));
   }
   throw Error('未检测到 WhatsApp 的附件预览。请核对当前草稿后再试。');
 }
