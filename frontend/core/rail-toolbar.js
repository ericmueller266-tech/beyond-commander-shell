    function buildBar() {
        // ---- rail ----
        rail = make('nav', null, ui);
        rail.id = 'bt-rail'; rail.dataset.trOwned = '1'; rail.setAttribute('aria-label', '出海指挥舱侧边栏');
        const brand = make('button', null, rail);
        brand.type='button'; brand.className='bt-rail-brand'; brand.dataset.version=BT_UI_VERSION;
        brand.onclick=()=>openDock('translate');
        railButton('translate', '翻译', 'globe', () => openDock('translate'), '翻译设置：通道、发送语言、语气、回车发送方式');
        railButton('googleTranslate', '谷歌', 'googleTranslate', () => {}, '谷歌翻译 · 打开或关闭小窗');
        railButton('replies', '回复', 'toolbox', () => openDock('replies', { focus: true }), '快捷回复：点一下填入输入框');
        if (btSite.crm || btSite.desktop) railButton('crm', '客户', 'user', () => { const open = crmOpen(); if (!open && cfg.dockOpen) { cfg.dockOpen = false; save(); } crmCommand(open ? 'close' : 'open'); setTimeout(() => { paintDock(); anchorStrip(); }, 0); }, '客户资料与跟进记录');
        // 媒体和客户面板只在已接入对应功能的页面显示。
        if (btSite.imageDraft) railButton('media', '18禁', 'toolbox', () => {
            const html=document.documentElement;
            if(html.classList.contains('bt-media-open')){globalThis.closeBeyondMediaDraft?.();return;}
            if(!globalThis.openBeyondMediaDraft)return notify('媒体功能还没加载好，请刷新网页后再试');
            closeDock();if(crmOpen())crmCommand('close');
            const el=sync(),identity=el&&stamp(el),link=location.href,revision=chatRevision;
            html.classList.add('bt-media-open');paintDock();
            globalThis.openBeyondMediaDraft({ui,editor:el,guardReady:strictGuardReady,notify,
                current:()=>visible(el)&&editor===el&&revision===chatRevision&&link===location.href&&
                    stamp(el)===identity&&choose()===el&&strictGuardReady(),
                onClose:()=>{html.classList.remove('bt-media-open');paintDock();anchorStrip();}});
        }, '预览媒体并加入附件草稿');
// #include core/reply-clock.js

        const nativeSignal=globalThis.__sdGate;
function webThread(node){
  if(messageRules.threadKey)return messageRules.threadKey(node);
  const mark=stamp(node);
  return clockContact()!=='当前会话'&&mark===JSON.stringify([location.href,''])?
    JSON.stringify([location.href,clockContact()]):mark;
}
// Match the same two key formats produced by stamp() and webThread().
function webReminderRows(key){
  let parts;
  try{parts=JSON.parse(key);}catch{return [];}
  if(!Array.isArray(parts))return [];
  if(parts.length===3&&parts[0]===location.origin&&parts[1]==='thread'&&parts[2]){
    const attrs=['data-thread-id','data-conversation-id','data-chat-id'];
    const rows=new Set();
    for(const el of document.querySelectorAll('[data-thread-id],[data-conversation-id],[data-chat-id]')){
      if(!attrs.some(a=>el.getAttribute(a)===parts[2]))continue;
      const row=el.closest('a[href],[role="row"],[role="listitem"],[role="option"]');
      if(row&&!row.querySelector('[contenteditable="true"],textarea'))rows.add(row);
    }
    return [...rows];
  }
  if(parts.length!==2)return [];
  const [href,title]=parts;
  return [...document.querySelectorAll('a[href]')].filter(a=>{
    if(a.href!==href||a.origin!==location.origin||a.hasAttribute('download')||a.target==='_blank')return false;
    if(!title)return true;
    const matches=n=>[n.title,n.getAttribute('aria-label'),n.textContent?.trim()].includes(title);
    return matches(a)||[...a.querySelectorAll('span,strong,b,[title],[aria-label]')].some(matches);
  });
}
function webPulse(key,on){
  if(messageRules.pulse)return messageRules.pulse(key,on);
  // No conversation-addressed API here. Never edit, focus or send a draft.
  // An input event can be ignored by the site, so never report delivery.
  if(!on)return;
  const node=choose();
  if(!node?.isConnected||webThread(node)!==key||composing)return {paused:true};
  if(key===JSON.stringify([location.href,''])&&!/\/(?:t|thread|chat)\/[^/?#]+|[?&]itemId=/.test(location.href))return {ok:false};
  const event=new InputEvent('input',{bubbles:true,composed:true,inputType:'insertText',data:''});
  event.__btTypingOnly=true;
  node.dispatchEvent(event);
  return {unconfirmed:true};
}

        const clockButton=railButton('replyClock','输入','replyClock',()=>{},'模拟正在输入（对方能否看到取决于平台和设置）');
        const clockContact=()=>nativeSignal?.label()||messageRules.headerLabel?.()||
          document.querySelector('[role="main"] header h2,gv-message-list-header [title],header [role="heading"]')?.textContent?.trim()||'当前会话';
        replyClock=installReplyClock({
          root:ui,trigger:clockButton,notify,
          contact:clockContact,
          pulse:nativeSignal?(key,on)=>globalThis.__btRuntime.host('sdTyping',{thread:key,on},2500):webPulse,
          returnTo:(key,name)=>{
            if(messageRules.openReminder?.(key,name,()=>webThread(choose())))return true;
            const nodes=messageRules.reminderRows?.(key,name) ?? webReminderRows(key);
            if(nodes.length!==1){if(!nativeSignal)notify('请在会话列表选择 '+name);return false;}
            if(messageRules.clickReminder)return messageRules.clickReminder(nodes);
            (nodes[0].closest('[role="row"]')||nodes[0]).click();return true;
          },
          current:()=>{const n=choose();return n?(nativeSignal?nativeSignal.thread():webThread(n)):'';},
          draft:()=>{const node=choose();return {node,value:node?value(node):''};},
          outbound:()=>messageList(true).filter(n=>!isIncoming(n)).at(-1),
          expired:(token,name)=>globalThis.__btRuntime?.host?.('replyDue',{token,name},3000)?.catch(()=>{}),
          read:token=>globalThis.__btRuntime?.host?.('replyRead',{token},3000)?.catch(()=>{})
        });
        globalThis.__btReplyJump=replyClock.jump;
        globalThis.__btReplyTarget=replyClock.target;
        railButton('listen', '录音', 'mic', () => openDock('listen'), '录电脑放出来的声音，转成文字并翻成中文（先点开始，再播放语音）');
        railButton('tools', '术语', 'book', () => { sync(); productivity?.open('terms'); }, '术语库、修订记忆、常用回复管理');
        make('div', null, rail).className = 'bt-rail-spacer';
        messageRules.mountRail?.(rail);
        railButton('settings', '偏好', 'adjust', () => openSettings(), '翻译偏好、提示词与缓存');
        railButton('appearance', '外观', 'type', () => openAppearance(), '译文字体、字号与颜色');
        railButton('collapse', '收起', 'chevRight', () => setBarCollapsed(true), '收起侧边栏（安全框仍然有效）');

        smallRail();
        // ---- dock ----
        dock = make('aside', null, ui);
        dock.id = 'bt-dock'; dock.dataset.trOwned = '1'; dock.hidden = true; dock.setAttribute('aria-label', '出海指挥舱侧边面板');
        const head = make('header', null, dock);
        dockTitle = make('strong', '', head);
        const x = button('', head, () => { closeDock(); sync()?.focus(); });
        x.className = 'bt-quiet bt-icon-btn'; x.title = '收起面板（Esc）'; x.setAttribute('aria-label', '收起面板'); btIcon('close', x);
        const body = make('div', null, dock); body.className = 'bt-dock-body';
        for (const id of Object.keys(DOCK_TABS)) { const pane = make('section', null, body); pane.className = 'bt-pane'; pane.dataset.pane = id; pane.hidden = true; dockPanes[id] = pane; }

        // ---- collapsed handle ----
        tab = make('button', null, ui);
        tab.id = 'ct-tab'; tab.dataset.trOwned = '1'; tab.type = 'button';
        btIcon('chevLeft', tab); make('span', null, tab).className='bt-rail-language';
        tab.setAttribute('aria-label', '展开侧边栏');
        tab.addEventListener('click', () => setBarCollapsed(false));

        buildStrip();
        safeComposer?.dispose();
        safeComposer=btSite.inlineComposer ? createSafeComposer(ui) : null;
        applyBar(); syncBar(); paintWebEnvironment();
        if (cfg.dockOpen && cfg.dockTab === 'replies') renderRepliesPane(false);
    }

    function setBarCollapsed(c) {
        if(c)globalThis.closeBeyondMediaDraft?.();
        cfg.barCollapsed = !!c;
        save();
        applyBar();
        if (c && appearance) { appearance.remove(); appearance = null; }
        if (c && settings) { settings.remove(); settings = null; }
        anchorStrip();
    }
