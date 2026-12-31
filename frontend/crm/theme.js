    function getStyles() {
        const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        const bg = dark ? '#1b2028' : '#f6f8fb';
        const text = dark ? '#e2e9f3' : '#243247';
        const text2 = dark ? '#a1aec0' : '#68778c';
        const border = dark ? '#364150' : '#e1e7ef';
        const accent = '#1a73e8';

        return `
// #include crm/panel.css
`;
    }

    function applyTheme() {
        const styleEl = document.getElementById('wa-crm-style');
        if (styleEl) styleEl.textContent = getStyles();
    }
