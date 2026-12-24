    // Fixed, code-owned line icons (no HTML parsing).
    const BT_ICONS = {replyClock:['M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20','M12 6v6l4 2'],
        mic: ['M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z', 'M19 11a7 7 0 0 1-14 0', 'M12 18v3', 'M8.5 21h7'],
        phoneShot:[phoneShotIconPath()],
        toolbox: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M8 9h8', 'M8 13h5'],
        key: ['M2.5 18.5a4.5 4.5 0 1 0 9 0 4.5 4.5 0 1 0-9 0', 'M10.2 15.3 20 5.5', 'M16.5 9l2.5 2.5', 'M18.5 7l2 2'],
        adjust: ['M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10','M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0'], type: ['M4 7V5h16v2', 'M9 19h6', 'M12 5v14'],
        collapse: ['M18 15l-6-6-6 6'],
        shield: ['M12 21s7.5-3.4 7.5-9.4V5.3L12 2.5 4.5 5.3v6.3c0 6 7.5 9.4 7.5 9.4z', 'M9 11.8l2.1 2.1L15.2 9.8'],
        shieldOff: ['M12 21s7.5-3.4 7.5-9.4V5.3L12 2.5 4.5 5.3v6.3c0 6 7.5 9.4 7.5 9.4z', 'M4 3.5l16 17'],   // R55：放中文时的图标（盾牌上一道斜线）
        globe: ['M4 5h9', 'M8.5 3v2', 'M11 5c-.8 3.6-3.2 6.6-6.5 8.2', 'M6.5 8.6c1.2 1.9 2.9 3.5 4.9 4.5', 'M12.5 21l4-9.5 4 9.5', 'M14 17.5h5'],
        user: ['M19 21v-1.5a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4V21', 'M12 3.5a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 1 0 0-7.6'],
// #target web compat
        book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5z', 'M9 7h7'],
// #endtarget
// #target desktop
        history:['M3 12a9 9 0 1 0 2.6-6.4L3 8','M3 3v5h5','M12 7v5l3 2'],book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19V5a2.5 2.5 0 0 1 2.5-2.5z', 'M9 7h7'],
// #endtarget
        keyboard: ['M3.5 6h17a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 16.5v-9A1.5 1.5 0 0 1 3.5 6z', 'M6 10h.01', 'M10 10h.01', 'M14 10h.01', 'M18 10h.01', 'M7.5 14h9'],
        chevRight: ['M9 18l6-6-6-6'],
        chevLeft: ['M15 18l-6-6 6-6'],
        close: ['M6 6l12 12', 'M18 6 6 18'],
        plus: ['M12 5v14', 'M5 12h14'],
        undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
        noads: ['M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18', 'M5.6 5.6l12.8 12.8']
    };
    function btIcon(name, parent) {
        const svgNS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(svgNS, 'svg');
        for (const [k, v] of [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '1.8'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true'], ['focusable', 'false'], ['class', 'bt-ico']]) svg.setAttribute(k, v);
        for (const d of BT_ICONS[name] || []) { const path = document.createElementNS(svgNS, 'path'); path.setAttribute('d', d); svg.append(path); }
        if (parent) parent.prepend(svg);
        return svg;
    }
