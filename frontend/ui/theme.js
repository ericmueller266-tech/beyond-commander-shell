// 在界面画出来之前先套上次的主题，避免启动时闪一下浅色
try { const t = localStorage.getItem('cmd:theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t; } catch {}
try { const w = Number(localStorage.getItem('cmd:sideW')); if (w >= 150 && w <= 480) document.documentElement.style.setProperty('--side-w', w + 'px'); } catch {}
