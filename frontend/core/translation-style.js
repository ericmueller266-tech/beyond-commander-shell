    function styleText(node) {
        const size = Math.max(10, Math.min(28, Number(cfg.fontSize) || 13));
        node.style.fontSize = size + 'px';
        node.style.color = /^#[0-9a-f]{6}$/i.test(cfg.fontColor || '') ? cfg.fontColor : '';
        node.style.fontFamily = FONTS[cfg.fontFamily] || '';
    }
