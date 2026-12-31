 // Only exclude identified native tools. A dialog alone can be a caption/send surface.
 // A media send belongs to the modal's caption, not the draft behind it.
 const contacts=base+',.module-left-pane,.module-contact-list__item';
 const composer='.CompositionArea,[data-testid="CompositionInput"]';
 const editFields='[contenteditable]:not([contenteditable=false]),textarea,[role=textbox],input[type=text],input:not([type])';
 function buttonName(b){
   const described=(b.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent).join(' ');
   return [b.title,b.ariaLabel,described,b.className,b.dataset.testid,b.textContent,b.value].join(' ');
 }
 function sendSurface(n){
   const m=n?.closest?.('[role=dialog],[aria-modal=true],dialog[open],.module-Modal,[class*="AddCaptionModal"],[class*="SendMediaModal"],[class*="ForwardMessage"]');
   const area=n?.closest?.('.CompositionArea')||n?.closest?.(composer);
   if(!m)return area;
   const heading=m.querySelector('h1,h2,[role=heading],.module-Modal__title,[class*="Modal__title"]');
   if(/AddCaption|SendMedia|MediaEditor|AttachmentPreview|ForwardMessage|添加消息|添加说明|add (?:a )?(?:message|caption)/i.test([m.className,m.ariaLabel,heading?.textContent].join(' ')))return m;
   // Untitled previews can use a plain dialog with no Signal-specific heading.
   const media=m.querySelector('canvas,video,audio,[role=img],[class*="Attachment" i],[data-testid*="preview" i],img:not([class*="emoji" i])');
   const buttons=[...m.querySelectorAll('button,[role=button],input[type=submit]')];
   const namedSend=buttons.some(b=>/send|发送|傳送|送信|enviar|forward|转发|轉發/i.test(buttonName(b)));
   // File-only previews can lack a thumbnail. An empty chooser or an unrelated
   // upload form with a generic submit button is not a chat attachment.
   if(!media && namedSend && [...m.querySelectorAll('input[type=file]')].some(n=>n.files?.length))return m;
   const send=namedSend || buttons.some(b=>b.matches('input[type=submit],button[type=submit]'));
   return (media && (send || m.querySelector(editFields)) || send && m.querySelector(editFields)) ? m : area;
 }
 // The dialog role moved from the inner React Aria dialog to the outer
 // Radix popover. A reaction or profile picker must not edit a chat draft.
 function pickerEditor(n){
   const body=n?.closest?.('.FunPopover__Dialog');
   const popup=body?.closest('.FunPopover,[data-fun-overlay]');
   const dialog=n?.closest?.('[role=dialog]');
   if(!popup || (dialog!==body && dialog!==popup) ||
      popup.closest('[hidden],[inert],[aria-hidden=true]') ||
      body.querySelector('[contenteditable=true],textarea,[data-testid="CompositionInput"]'))return;
   const trigger=document.getElementById(dialog.getAttribute('aria-labelledby') || '');
   const owner=trigger?.closest('.CompositionArea,.CompositionTextArea');
   if(owner)return owner.querySelector(field);
   if(trigger?.closest('button,[role=button]') || !body.querySelector('.FunTabs__TabList'))return;
   const chats=document.querySelectorAll('.CompositionArea .ql-editor[contenteditable]');
   if(chats.length===1 && chats[0].matches(field))return chats[0];
 }
 // A waterfall GIF opens the caption dialog. Stickers and the final
 // submit still need the send gate, even when a search field has focus.
 function pickerItem(n){
   const b=n?.closest?.('button.FunItem__Button[type=button]');
   if(!b || b.form || b.disabled || b.closest('[aria-disabled=true],[hidden],[inert]') ||
      !b.closest('.FunPopover__Dialog .FunPanel'))return;
   const editor=pickerEditor(b);
   if(!editor)return;
   if(b.closest('.FunWaterfall__Item') && b.querySelector('video.FunGif'))return {gif:true};
   const emoji=b.querySelector('.FunStaticEmoji[data-emoji]')?.dataset.emoji;
   if(emoji && !b.querySelector('video,img:not(.FunStaticEmoji)'))return {emoji,editor};
 }
 function auxiliary(e,surface=sendSurface(e.target)){
   const n=e.target;
   if(!n?.closest||n.closest(field)||n.closest('[class*="AttachmentCaption"],[class*="ForwardMessage"]'))return false;
   if(!surface&&n.closest(contacts))return true;
   const b=n.closest('button,[role=button],input[type=submit]');
   if(b && pickerItem(n))return true;
   const label=b&&buttonName(b);
   if(surface&&b&&(/send|发送|傳送|送信|enviar/i.test(label)||b.closest('.CompositionArea__button-edit')))return false;
   if(n.closest('[role=search],input[type=search],[class*="GifSearch"],[class*="GIFSearch"],[class*="EmojiPicker__search"]'))return true;
   if(n.closest('input,textarea,[role=searchbox]')&&/搜索|search|查找/i.test([n.placeholder,n.ariaLabel].join(' ')))return true;
   if(b){
     if(/emoji|表情|gif.?picker|sticker.?button/i.test(label)||b.matches('.FunButton')||
        b.querySelector('.FunButton__Icon--EmojiPicker,.FunButton__Icon--StickerPicker'))return true;
   }
   const panel=n.closest('[role=dialog],.module-Modal,[class*="EditNickname"],[class*="ContactName"],[class*="EditContact"]');
   if(!panel||panel.querySelector(field+',.CompositionArea,[class*="CaptionInput"]'))return false;
   const heading=panel.querySelector('h1,h2,[role=heading],.module-Modal__title');
   return /EditNickname|ContactName|EditContact|NicknameAndNote|昵称|暱稱|编辑联系人|修改联系人|编辑姓名|编辑名称|edit (?:name|contact|nickname)|nickname/i.test([panel.className,panel.ariaLabel,heading?.textContent].join(' '));
 }
