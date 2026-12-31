    // ===== 弹层 =====
    function openOverlay(id, maxWidth) {
        document.querySelectorAll('[data-crm-overlay]').forEach(n => n.remove());
        const overlay = make('div', null, document.documentElement);
        overlay.id = id;
        overlay.setAttribute('data-crm-overlay', '1');
        overlay.setAttribute(OWNED, '1');
        overlay.className = 'crm-overlay';
        const box = make('div', null, overlay);
        box.className = 'crm-dialog';
        box.style.maxWidth = maxWidth + 'px';
        overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
        return { overlay, box };
    }

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') document.querySelectorAll('[data-crm-overlay]').forEach(n => n.remove());
    }, true);
