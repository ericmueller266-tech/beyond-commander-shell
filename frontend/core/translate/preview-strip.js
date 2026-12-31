    // ---- composer strip ----
    function buildStrip() {
        strip = make('div', null, ui);
        strip.id = 'bt-strip'; strip.dataset.trOwned = '1'; strip.hidden = true;
        try { new ResizeObserver(() => placeToast()).observe(strip); } catch {}
        previewLine = make('div', null, strip); previewLine.className = 'bt-strip-line bt-preview'; previewLine.hidden = true;
        previewLabel = make('b', '译文预览', previewLine); previewText = make('span', '', previewLine);
        reverseBox = make('div', null, strip); reverseBox.id = 'ct-reverse'; reverseBox.className = 'bt-strip-line'; reverseBox.hidden = true;
        make('b', '中文回翻', reverseBox); reverseText = make('span', '', reverseBox);
        const again = button('↻', reverseBox, () => runReverse(true)); again.className = 'bt-quiet'; again.title = '重新回翻';
    }
    function composerBox(el) {
        const foot = el.closest('footer');
        if (foot) return foot.getBoundingClientRect();
        let best = el.getBoundingClientRect();
        for (let node = el.parentElement, i = 0; node && node !== document.body && i < 5; node = node.parentElement, i++) {
            const r = node.getBoundingClientRect();
            if (r.height > 220 || r.width > innerWidth * 0.96) break;
            if (r.width >= best.width) best = r;
        }
        return best;
    }
    function anchorStrip() {
        if (!strip) return;
        safeComposer?.layout();
        const pendingPreview = (previewLine && !previewLine.hidden) || (reverseBox && !reverseBox.hidden);
        const el = pendingPreview && !document.hidden && editor && visible(editor) ? editor : null;
        const show = !!el && composerAdapter.active() && !messageRules.picking?.(el);
        if (strip.hidden === show) strip.hidden = !show;
        if (!show) { placeToast(); return; }
        const r = composerBox(el);
        if (!r.width) return;
        const css = 'left:' + Math.max(8, Math.round(r.left + 8)) + 'px;width:' + Math.max(240, Math.round(r.width - 16)) + 'px;bottom:' + Math.round(innerHeight - r.top + 6) + 'px';
        if (css !== stripCss) { stripCss = css; strip.style.cssText = css; }
        placeToast();
    }
