    // ===== 页面信息（多站点）=====
    // WhatsApp 自动关联只认会话编号。按名称建立的旧档案仍可手动查找和合并。
    // Messenger / Instagram：客户键取地址栏里的会话编号，显示名只用于界面——
    // 同名客户不会串档，对方改昵称也不会丢记录。
    const CRM_SITE = (function () {
// #target web compat
        const h = location.hostname;
// #endtarget
// #target desktop
        const h = location.hostname; if(globalThis.__sdGate)return 'signalDesktop';
// #endtarget
        if (h === 'web.whatsapp.com') return 'wa';
        if (h === 'www.messenger.com' || h === 'www.facebook.com') return 'msgr';
        if (h === 'www.instagram.com' || h === 'instagram.com') return 'ig';
        if (h === 'voice.google.com') return 'gv';
        if (h === 'www.textnow.com') return 'tn';
        if (h === 'web.snapchat.com' || h === 'www.snapchat.com') return 'snap';
        return '';
    })();
    const CRM_FLOAT_STYLE = 'position:fixed;top:calc(var(--ct-bar-h,0px) + 72px);right:12px;z-index:99997;margin:0;box-shadow:0 4px 12px rgba(15,27,45,.12)';
    const CRM_GENERIC = /^(?:chats?|messages?|messenger|instagram|direct|inbox|primary|general|requests?|active now|active today|online|聊天|消息|私信|收件箱|在线|活跃)$/i;
    let crmLabelCache = { key: '', label: '' };
    let crmDebugKey = '';

// #target web compat
    function crmThreadKey(url=location) {
// #endtarget
// #target desktop
    function crmThreadKey(url=location) { if(globalThis.__sdGate)return globalThis.__sdGate.thread();
// #endtarget
        const p = url.pathname;
        if (CRM_SITE === 'gv') {
            // https://voice.google.com/u/0/messages?itemId=t.%2B15551234567
            const id = new URLSearchParams(url.search).get('itemId') || '';
            return id ? 'gv:' + id.replace(/^t\./, '') : '';
        }
        if (CRM_SITE === 'snap') {
            const s = p.match(/\/web\/([0-9a-f-]{8,})/i);
            return s ? 'snap:' + s[1] : '';
        }
        if (CRM_SITE === 'tn') {
            const parameter = new URLSearchParams(url.search).get('conversationId');
            if (parameter && /^[a-zA-Z0-9_-]{1,128}$/.test(parameter)) return 'tn:thread:' + parameter;
            const id = p.match(/^\/messaging\/(?:conversations?\/)?([a-zA-Z0-9_-]+)\/?$/)?.[1];
            if (id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && /\d/.test(id) && !/^(?:settings|new|compose)$/i.test(id)) return 'tn:thread:' + id;
            if(url!==location)return '';
            const label = crmGuessLabel();
            if (/^\+?[\d().\s-]+$/.test(label)) {
                const number = label.replace(/[().\s-]/g, '');
                if (/^\+?\d{7,15}$/.test(number)) return 'tn:' + number;
            }
            return '';
        }
        const m = CRM_SITE === 'msgr' ? p.match(/^(?:\/messages)?(?:\/e2ee)?\/t\/([^/?#]+)/)
            : CRM_SITE === 'ig' ? p.match(/^\/direct\/t\/([^/?#]+)/) : null;
        if (!m) return '';
        let id = m[1];
        try { id = decodeURIComponent(id); } catch (e) { /* 保持原样 */ }
        return (CRM_SITE === 'ig' ? 'ig:' : 'msgr:') + id;
    }

    // 尽力读取会话标题；读不到就返回空串（客户键不依赖它）。
// #target web compat
    function crmGuessLabel() {
// #endtarget
// #target desktop
    function crmGuessLabel() { if(globalThis.__sdGate)return globalThis.__sdGate.label();
// #endtarget
        const main = document.querySelector('[role="main"]') || document.querySelector('main') || (['gv', 'tn', 'snap'].includes(CRM_SITE) ? document.body : null);
        if (!main) return '';
        const top = main.getBoundingClientRect().top;
        for (const el of main.querySelectorAll('h1,h2,h3,[role="heading"]')) {
            if (el.closest('[data-tr-owned],#wa-crm-panel')) continue;
            const r = el.getBoundingClientRect();
            const t = (el.textContent || '').trim();
            if (!r.width || !r.height || r.top < top - 5 || r.top > top + 140 || r.left < window.innerWidth * 0.25) continue;
            if (t.length < 1 || t.length > 60 || CRM_GENERIC.test(t)) continue;
            return t;
        }
        return '';
    }

    let waEvidence='',waReadyAt=0,waRoot=null,waWake=null,waKeyMemo=null;
    // 旧名称档仍可手动核对、合并。同名本身不能作为客户身份。
    let waAliases={}, waDiagText='', waDiagCopied=false;
    const WA_ALIAS_KEY='bt:wa-lid-alias';
    const waObj=v=>v&&typeof v==='object'&&!Array.isArray(v)?v:{};
    let aliasLoaded=false;
    const pendingAliases=new Set();
    chrome.storage.local.get([WA_ALIAS_KEY]).then(r=>{
        if(!aliasLoaded){waAliases=waObj(r[WA_ALIAS_KEY]);aliasLoaded=true;waKeyMemo=null;}
    }).catch(()=>{});
    listenStorage(chrome.storage.onChanged, [WA_ALIAS_KEY], (ch,area)=>{
        if(area!=='local'||!ch[WA_ALIAS_KEY])return;
        aliasLoaded=true;waAliases=waObj(ch[WA_ALIAS_KEY].newValue);waKeyMemo=null;
    });
    function learnAlias([lid,phone]){
        if(pendingAliases.has(lid))return;
        pendingAliases.add(lid);
        __btWrite({op:'crm-wa-alias',lid,phone}).then(()=>{
            // 已经收到的其他页面变更优先，迟到的回执不能把整张旧表放回去。
            if(!Object.hasOwn(waAliases,lid))waAliases={...waAliases,[lid]:phone};
            waKeyMemo=null;
        }).catch(e=>btLog('客户资料','编号未保存：'+e.message)).finally(()=>{
            pendingAliases.delete(lid);
            onDomChange();
        });
    }
    function waLabel() {
        const span=document.querySelector('#main header span[title]') || document.querySelector('#main header span[dir="auto"]');
        return span?.getAttribute('title') || span?.textContent?.trim() || '';
    }
    function getCurrentName() {
        if (CRM_SITE!=='wa') return crmThreadKey();
        const root=document.querySelector('#main');
        const header=root?.querySelector('header');
        if (!header || !globalThis.BTContactKey) {
            waRoot=waKeyMemo=null;waEvidence='';return '';
        }
        // 同名会话可能复用聊天区和第一行。标题链接和当前会话证据也必须参与缓存判断。
        const links=[...header.querySelectorAll('a[href]')].map(n=>n.href);
        const active=BTContactKey.chatEvidence?.() || [];
        const quick=JSON.stringify([waLabel(),root.querySelector('[data-id]')?.getAttribute('data-id'),links,active]);
        let key;
        if(root===waKeyMemo?.root&&quick===waKeyMemo.quick)key=waKeyMemo.key;
        else{const ids=[...root.querySelectorAll('[data-id]')].map(n=>n.getAttribute('data-id'));
            // 新旧消息行会短暂共存。只有当前联系人的两个编号才能建立新别名，
            // 否则一次过渡渲染就可能触发两份客户档案的自动合并。
            const pair=BTContactKey.aliasFrom(active);
            const mixed=BTContactKey.aliasFrom(ids);
            const aliases=pair&&!waAliases[pair[0]] ? {...waAliases,[pair[0]]:pair[1]} : waAliases;
            key=BTContactKey.fromEvidence(ids,links,aliases);
            if(mixed && aliases[mixed[0]]!==mixed[1])key='';
            const live=active.length ? BTContactKey.fromEvidence(active,[],aliases) : '';
            if(active.length && (!live || live!==key))key='';
            // 切换会话时标题可能先到。确认一致之前不能展示旧资料或记住新的编号关联。
            if(key && links.length){
                const phones=BTContactKey.headerPhones(links);
                if(phones.size && (phones.size!==1 || !phones.has(key.slice(3))))key='';
            }
            if(key && aliases!==waAliases && key==='wa:'+pair[1]){
                if(aliasLoaded)learnAlias(pair);
                key='';
            }
            waKeyMemo={root,quick,key};}
        const evidence=key+'|'+waLabel();
        if(root!==waRoot || evidence!==waEvidence){
            waRoot=root;waEvidence=evidence;waReadyAt=Date.now()+750;
            clearTimeout(waWake);waWake=setTimeout(onDomChange,800);return '';
        }
        return Date.now()>=waReadyAt?key:'';
    }

    function waDiagnostics() {
        const root=document.querySelector('#main'), mask=v=>String(v).replace(/[A-F0-9]{12,}/gi,h=>'<hex'+h.length+'>').replace(/[0-9]+/g,d=>'#'+d.length).slice(0,90);
        const ids=root?[...root.querySelectorAll('[data-id]')].map(n=>n.getAttribute('data-id')):[];
        const where=new Map();
        if(root)for(const el of root.querySelectorAll('*')){for(const a of el.attributes){if(/@(?:c\.us|lid|g\.us|s\.whatsapp\.net)|wa\.me\//.test(a.value)){const k=el.tagName.toLowerCase()+'['+a.name+']';if(!where.has(k))where.set(k,mask(a.value));}}if(where.size>=10)break;}
        return ['BT-WA-DIAG v1',location.host+location.pathname,'main:'+!!root+' header:'+!!root?.querySelector('header')+' label:'+waLabel().length+'字',
            'rows:'+(root?root.querySelectorAll('[role="row"]').length:0)+' data-id:'+ids.length+' in/out:'+(root?root.querySelectorAll('.message-in,.message-out').length:0),
            'shapes:',...(BTContactKey.describe?BTContactKey.describe(ids):[]),'id-like attributes:',...[...where].map(([k,v])=>k+' = '+v),
            'aliases:'+Object.keys(waAliases).length].join('\n');
    }

    // 只用于显示。
    function getCurrentLabel() {
        if (CRM_SITE === 'wa') {const label=waLabel();crmLabelCache={key:getCurrentName(),label};return label;}
        const key = crmThreadKey();
        if (!key) { crmLabelCache = { key: '', label: '' }; return ''; }
        const label = crmGuessLabel();
        crmLabelCache = { key: key, label: label };
        try {
            if (crmDebugKey !== key + '|' + label && localStorage.getItem('bt-guard-debug') === '1') {
                crmDebugKey = key + '|' + label;
                console.log('[BT-CRM]', { site: CRM_SITE, hasKey: !!key, hasLabel: !!label });
            }
        } catch (e) { /* 忽略 */ }
        return label;
    }

    // 标题 / 列表里显示什么：实时标题 > 资料姓名 > 上次记下的标题 > 会话编号。
    function crmShownName(key, label) {
        if (CRM_SITE === 'wa' && key === label) return label || key;
        if (label) return label;
        const c = loadAll()[key];
        return (isObj(c) && (str(c.name) || str(c.siteLabel))) || key.replace(/^(?:ig|msgr|wa|gv|tn|snap):/, '#');
    }

    function crmListName(key, c) {
        const base = str(c.name) || str(c.siteLabel) || key.replace(/^(?:ig|msgr|wa|gv|tn|snap):/, '#');
        const tag = key.indexOf('ig:') === 0 ? 'Instagram' : key.indexOf('msgr:') === 0 ? 'Messenger' : key.indexOf('wa:') === 0 ? 'WhatsApp' : key.indexOf('gv:') === 0 ? 'Google Voice' : key.indexOf('tn:') === 0 ? 'TextNow' : key.indexOf('snap:') === 0 ? 'Snapchat' : '旧版资料';
        return tag ? '[' + tag + '] ' + base : base;
    }

    // 会话标题常常晚一点才渲染出来：稍后补一次，只改面板标题，不重绘面板（避免打断输入）。
    function crmRetitle(key) {
        if (CRM_SITE === 'wa') return;
        for (const ms of [1200, 4000]) {
            setTimeout(function () {
                if (currentChat !== key || !crmTitle) return;
                const l = getCurrentLabel();
                if (!l) return;
                const t = crmShownName(key, l);
                crmTitle.textContent = '跟进记录 · ' + (t.length > 18 ? t.slice(0, 18) + '…' : t);
            }, ms);
        }
    }
