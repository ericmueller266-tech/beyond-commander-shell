function editingField(e) {
    return editingGesture(e) && e.target?.closest?.('textarea,input[type=text],input:not([type]),[contenteditable]:not([contenteditable=false]),[role=textbox]');
}
function controlDescription(el) {
    const ids=el.getAttribute('aria-labelledby');
    if(!ids)return '';
    return ids.split(/\s+/)
        .map(id=>document.getElementById(id)?.textContent).join(' ').trim();
}
const textFieldSelector='textarea,input[type=text],input:not([type]),[contenteditable]:not([contenteditable=false]),[role=textbox]';
// A standalone confirmation does not own the background chat draft. A
// form-associated button can, even when the form is outside the dialog.
function buttonOnlyDialog(target) {
    const control=target?.closest?.('button,[role=button],input[type=submit],form');
    const panel=control?.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]');
    if(!panel || panel.querySelector(textFieldSelector) || control.form && !panel.contains(control.form))return false;
    if([...panel.querySelectorAll('form')].some(f=>[...f.elements].some(el=>el.matches(textFieldSelector))))return false;
    const label=[control.ariaLabel,control.title,control.value,control.dataset.icon,control.dataset.testid,
        controlDescription(control),control.querySelector('[data-icon]')?.dataset.icon,
        control.matches('form')?'':control.textContent].join(' ');
    return !/(?:^|[\s_-])(?:send|forward)(?:$|[\s_-])|发送|傳送|转发|轉發|送信|enviar|envoyer|senden|전송/i.test(label) && !btSite.isSend?.(control);
}
function textEntry(e) {
    if(e.type==='keydown')return !e.ctrlKey && !e.metaKey && !e.altKey && (e.key?.length===1 || e.keyCode===229);
    if(e.type==='beforeinput')return e.inputType?.startsWith('insert') && !/^insert(Paragraph|LineBreak)$/.test(e.inputType);
    if(e.type==='compositionstart')return true;
    if(e.type!=='paste' && e.type!=='drop')return false;
    const data=e.clipboardData || e.dataTransfer;
    return !data?.files?.length || Array.from(data.types).some(type=>type.startsWith('text/'));
}
function chatInputArea(el) {
    return !!el?.closest('footer,[data-testid*="compose" i],[data-testid*="caption" i],[class*="composer" i],[class*="message-input" i],[class*="chat-input" i]') ||
        /message|caption|quick.?reply|消息|訊息|配文|快速回复/i.test([el?.ariaLabel,el?.placeholder,el?.dataset.placeholder,el?.getAttribute('aria-placeholder')].join(' '));
}
function pauseTextEntry(e,el) {
    if(e.cancelable)e.preventDefault();
    e.stopImmediatePropagation();
    // Chromium's composition updates can be non-cancellable. End composition
    // before the first update, without deleting a pre-existing website draft.
    if(e.type==='compositionstart' && el.contains(document.activeElement))el.blur();
}
// 登录框可能在切换到聊天后仍留在页面。只豁免同一表单的事件，外置按钮按实际 form 归属判断。
function passwordForm(target,eligible) {
    const control=target?.closest?.('input,textarea,button,[role=button],[contenteditable],[role=textbox]');
    const form=control?.form || target?.closest?.('form');
    const panel=form || target?.closest?.('[role=form],dialog,[role=dialog]') || control?.parentElement;
    if(!panel || panel===document.body)return false;
    for(const field of panel.querySelectorAll('input[type=password]')){
        if(field.form!==(form||null))continue;
        if(!eligible||eligible(field))return true;
    }
    return false;
}
// Keep separators for missing attributes. A phrase may span adjacent hints,
// and attributes can change between the press and the release of a button.
function nonChatHint(n) {
    return [n.getAttribute('aria-label'),n.getAttribute('aria-placeholder'),n.getAttribute('placeholder'),
        n.getAttribute('data-placeholder'),n.getAttribute('data-testid'),n.getAttribute('title'),
        n.getAttribute('name'),n.getAttribute('autocomplete')].join(' ');
}
function nonChat(target) {
    const el=target?.closest?.('input,textarea,[contenteditable],[role=textbox],button,[role=button],form');
    if (!el) return false;
    if (buttonOnlyDialog(el)) return true;
    if (el.closest('[role=search],[role=searchbox],nav,#side,#pane-side,[data-tr-owned],input[type=tel],input[type=password],input[type=search],[autocomplete=one-time-code]')) return true;
    const description=nonChatHint(el);
    if (el.matches('input,textarea,[role=textbox],[contenteditable]') && /recipient|收件人/i.test(description) && !/message|caption|消息|配文/i.test(description)) return true;
    const safe=/search|搜索|搜尋|查找|verification code|one.time.code|phone number|login code|验证码|驗證碼|手机号|電話號碼|电话号码|(?:first|last|full|given|family|display|group|profile|contact|user)[ _-]?name|group subject|edit name|昵称|暱稱|姓名|名字|姓氏|群名|群组名称|群組名稱|个人简介|bio\b/i;
    if (el.closest('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"],.CompositionArea') && !/search|搜索|搜尋/i.test(description)) return false;
    if (safe.test(description) || el.matches('input[inputmode=numeric]')) return true;
    if (/message|caption|消息|訊息|说明|說明/i.test(description)) return false;
    // A search input only identifies itself. In particular it cannot exempt
    // a forward button, a caption or a submit belonging to another form.
    const action=el.matches('button,[role=button],form,input[type=submit]');
    const sends=n=>{
        const name=[n===el?description:nonChatHint(n),n.matches('form')?'':n.textContent,n.value,controlDescription(n)].join(' ');
        return /send|forward|发送|傳送|转发|轉發|送信|enviar/i.test(name) &&
            !/verification code|one.time.code|login code|验证码|驗證碼/i.test(name);
    };
    if (action && sends(el)) return false;
    const panel=el.closest('[role=dialog],dialog,[data-testid^="drawer-"],[data-testid*="profile"],[data-testid*="contact"],form');
    if (!panel || panel.querySelector('footer:not(form footer),[data-testid*="compose"],[data-testid*="caption"]')) return false;
    const head=panel.querySelector('h1,h2,h3,[role=heading],header');
    if (/(?:add|new|edit) (?:a )?(?:contact|profile|group|name)|link with phone|新建联系人|新联系人|编辑联系人|修改联系人|编辑群名|编辑资料|关联手机号|個人資料/i.test(nonChatHint(panel)+' '+(head?.textContent||''))) return true;
    if (!action) return false;
    const fields=[...panel.querySelectorAll('input:not([type=hidden]):not([type=submit]),textarea,[contenteditable],[role=textbox]')];
    if (el.form && !panel.contains(el.form)) return false;
    // requestSubmit() can lack a submitter even when the form has a send button.
    if (el.matches('form') && [...el.elements].some(n=>n.matches('button,input[type=submit]') && sends(n))) return false;
    return fields.length>0 && fields.every(n=>n.matches('input[type=tel],input[type=search],[autocomplete=one-time-code]') || safe.test(nonChatHint(n)));
}
function unknownSend(target) {
    if (!target?.closest || target.closest('button,[role=button],input,textarea,[contenteditable],[role=textbox]')) return false;
    const candidate=target.closest('[tabindex],[onclick],[aria-label],[data-icon],[data-testid],[class*="send" i]');
    if (!candidate || !candidate.closest('footer,form,[class*="composer" i],[data-testid*="compose"],[role=dialog]')) return false;
    const label=[candidate.ariaLabel,candidate.title,candidate.dataset.icon,candidate.dataset.testid,
        candidate.getAttribute('class'),candidate.childElementCount?null:candidate.textContent].join(' ');
    return /(?:^|[\s_-])send|发送|傳送|送信|enviar/i.test(label) &&
        !/verification|code|验证码|驗證碼|phone|关联|登录/i.test(label);
}
