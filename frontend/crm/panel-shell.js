    // Fixed, code-owned line icons (no HTML parsing).
    function crmIcon(name, parent) {
        const paths = {
            clipboard: ['M9 3h6a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M16 4.5h1.5A1.5 1.5 0 0 1 19 6v13.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V6a1.5 1.5 0 0 1 1.5-1.5H8', 'M9 11h6', 'M9 15h4'],
            close: ['M6 6l12 12', 'M18 6 6 18']
        }[name] || [];
        const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
        for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['class', 'crm-ico']]) svg.setAttribute(k, v);
        for (const d of paths) { const n = document.createElementNS(ns, 'path'); n.setAttribute('d', d); svg.append(n); }
        parent.prepend(svg);
        return svg;
    }

    function ensureUI() {
        if (btSignInPage()) return;   // R48：登录页上不装面板
        if (document.getElementById('wa-crm-panel')) return;

        const style = make('style', null, document.head || document.documentElement);
        style.id = 'wa-crm-style';
        style.textContent = getStyles();

        toggle = make('button', '跟进记录');
        crmIcon('clipboard', toggle);
        toggle.id = 'wa-crm-toggle';
        toggle.setAttribute(OWNED, '1');
        toggle.addEventListener('click', () => {
            collapsed = !collapsed;
            panel.classList.toggle('collapsed', collapsed);
            if (collapsed) { stopTimer(); flushSession(); }
            else refresh();
            syncCrmState();
        });

        panel = make('div', null, document.documentElement);
        panel.id = 'wa-crm-panel';
        panel.setAttribute(OWNED, '1');
        panel.classList.add('collapsed');

        const header = make('header', null, panel);
        crmTitle = make('h3', '跟进记录', header);

        const headerBtns = make('div', null, header);
        headerBtns.className = 'header-btns';

        const closeBtn = make('button', null, headerBtns);
        closeBtn.title = '收起'; closeBtn.setAttribute('aria-label', '收起跟进面板');
        crmIcon('close', closeBtn);
        closeBtn.addEventListener('click', collapsePanel);

        statusEl = make('div', null, panel);
        statusEl.id = 'wa-crm-status';
        const body = make('div', null, panel);
        body.id = 'wa-crm-body';
    }

    let toggleStyle;
    function updateToggleVisibility(name) {
        if (!toggle) return;
        if (CRM_SITE === 'wa') {
            const header = document.querySelector('#main header');
            if (!header) { if (!collapsed) collapsePanel(); return; }
            if (toggle.parentElement !== header) header.append(toggle);
            return;
        }
        // Messenger / Instagram 没有稳定的标题栏可挂：用悬浮按钮，只在打开了具体会话时显示。
        const open = !!(name ?? getCurrentName());
        if (!open && !collapsed) collapsePanel();
        if (toggle.parentElement !== document.documentElement) document.documentElement.append(toggle);
        // Chromium serializes lengths, colors and whitespace differently from
        // the source. Compare its own serialization and repair site overrides.
        if (toggleStyle?.open === open && toggle.style.cssText === toggleStyle.css) return;
        toggle.style.cssText = CRM_FLOAT_STYLE + (open ? '' : ';display:none');
        toggleStyle = {open,css:toggle.style.cssText};
    }
