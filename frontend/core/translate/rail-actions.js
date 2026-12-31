function smallRail(){
    if(btSite.imageDraft)railButton('phoneShot','截屏','phoneShot',()=>{
        const field=choose(editor)||pageComposer(),contact=field&&stamp(field),rev=chatRevision;
        if(!field||!contact||contact==='wa:pending')return notify('请先打开要插入图片的聊天');
        openPhoneShot(async file=>{
            if(!field.isConnected||!visibleEl(field)||stamp(field)!==contact||chatRevision!==rev)
                throw Error('聊天已变化，请重新打开截屏工具。');
            const transfer=new DataTransfer();
            transfer.items.add(file);
            const accepted=!field.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
            if(!accepted)throw Error('当前网站未确认接收图片，请检查附件区。');
        });
    },'手机截屏 · 编辑并插入图片');
    delete railBtns.phoneShot;
// #target desktop
    const historyButton=railButton('history','记录','history',openHistory,'聊天记录');
    delete railBtns.history;
    function openHistory(exportOp='',thread=''){
    if(typeof exportOp!=='string')exportOp='';
    menu(exportOp?'导出方式':'聊天记录',historyButton);
    const modes=[['','不分卷（TXT）'],['day','按天分卷'],['week','按周分卷'],['month','按月分卷'],['chars:50000','每卷约 5 万字'],['chars:100000','每卷约 10 万字'],['chars:200000','每卷约 20 万字']];
    const choices=exportOp?modes.map(([mode,label])=>[exportOp,label,mode]):[['sdCopy','复制已加载对话（含发言人）'],['sdExport','导出已加载聊天记录…'],['sdAll','导出全部可读取记录…']];
    for(const [op,label,split] of choices){
      const item=button(label,flyout,async event=>{
        if(!event.isTrusted||item.disabled)return;
        const id=globalThis.__sdGate.thread().slice(7);
        if(!id||(thread&&thread!==id)){closeMenu();return;}
        if(op!=='sdCopy'&&!exportOp){openHistory(op,id);return;}
        item.disabled=true;closeMenu();
        try{const note=await globalThis.__btRuntime.host(op,{id,split},900000);if(note)notify(note);}
        catch{notify('暂时无法读取当前会话');}finally{item.disabled=false;}
      });
      item.style.cssText='width:100%;text-align:left;padding-inline:10px;min-height:32px;margin:3px 0';
    }
    if(exportOp){
      flyout.style.maxHeight='calc(100vh - 16px)';
      flyout.style.overflowY='auto';
      flyout.style.top=Math.max(8,Math.min(innerHeight-flyout.offsetHeight-8,historyButton.getBoundingClientRect().top||86))+'px';
    }}
// #endtarget
    const {menu,flyout,closeMenu}=installRailMenu({rail,ui,make,button,railButton,storage:chrome.storage,notify,
        syncAll:data=>globalThis.__btRuntime?.host?.('railLayoutAll',data,8000)});
    delete railBtns.more;
}
