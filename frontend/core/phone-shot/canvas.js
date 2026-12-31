  function roundRectPath(c, x, y, w, h, r) {
    const radius = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath();
    c.moveTo(x + radius, y);
    c.arcTo(x + w, y, x + w, y + h, radius);
    c.arcTo(x + w, y + h, x, y + h, radius);
    c.arcTo(x, y + h, x, y, radius);
    c.arcTo(x, y, x + w, y, radius);
    c.closePath();
  }
  function sampleTopColor(img) {
    const temp = document.createElement('canvas');
    temp.width = img.width;
    temp.height = Math.min(24, img.height);
    const tctx = temp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(img, 0, 0);
    const sampleX = [
      Math.floor(img.width * 0.08),
      Math.floor(img.width * 0.25),
      Math.floor(img.width * 0.5),
      Math.floor(img.width * 0.75),
      Math.floor(img.width * 0.92)
    ];
    let r = 0, g = 0, b = 0;
    sampleX.forEach(x => {
      const d = tctx.getImageData(x, 2, 1, 1).data;
      r += d[0]; g += d[1]; b += d[2];
    });
    r = Math.round(r / sampleX.length);
    g = Math.round(g / sampleX.length);
    b = Math.round(b / sampleX.length);
    const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return { hex, theme: lum > 0.55 ? 'dark' : 'light' };
  }
  function composeToCanvas(targetCanvas, img, overrideOpts = null) {
    if (!img) return;
    const cfg = overrideOpts ? Object.assign({}, shotOptions, overrideOpts) : shotOptions;

    const W = img.width;
    const scale = W / 1179;
    const barH = Math.round(cfg.barHeight * scale);
    const screenH = cfg.mode === 'prepend' ? img.height + barH : img.height;

    targetCanvas.width = W;
    targetCanvas.height = screenH;
    const sctx = targetCanvas.getContext('2d');
    sctx.clearRect(0, 0, W, screenH);

    if (cfg.mode === 'prepend') {
      sctx.fillStyle = cfg.bgColor;
      sctx.fillRect(0, 0, W, barH);
      sctx.drawImage(img, 0, barH);
    } else {
      sctx.drawImage(img, 0, 0);
      if (cfg.mode === 'cover') {
        sctx.fillStyle = cfg.bgColor;
        sctx.fillRect(0, 0, W, barH);
      }
    }

    const fgColor = cfg.theme === 'dark' ? '#000000' : '#ffffff';
    const inactiveAlpha = cfg.theme === 'dark' ? 0.28 : 0.36;
    const centerY = Math.round(barH * 0.56);

    const islandW = Math.round(364 * scale);
    const islandH = Math.round(104 * scale);
    const islandX = Math.round((W - islandW) / 2);
    const islandY = Math.round(Math.max(20 * scale, centerY - islandH / 2));

    sctx.save();
    sctx.fillStyle = fgColor;
    const timeFontSize = Math.round(50 * scale);
    sctx.font = `600 ${timeFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", sans-serif`;
    sctx.textBaseline = 'middle';
    sctx.textAlign = 'left';

    const leftEdge = Math.round((cfg.dynamicIsland ? 88 : 96) * scale);
    const leftMaxX = cfg.dynamicIsland ? (islandX - Math.round(24 * scale)) : Math.round(W * 0.56);

    let cursorX = leftEdge;
    if (cfg.carrierEnabled && cfg.carrierText.trim()) {

      const carrierFont = Math.round(44 * scale);
      sctx.font = `600 ${carrierFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", sans-serif`;
      const availW = leftMaxX - cursorX;
      let label = cfg.carrierText.trim();
      if (sctx.measureText(label).width > availW) {
        while (label.length > 1 && sctx.measureText(label + '…').width > availW) {
          label = label.slice(0, -1);
        }
        label += '…';
      }
      sctx.fillStyle = fgColor;
      sctx.fillText(label, cursorX, centerY + Math.round(1 * scale));
    } else {
      sctx.fillText(cfg.time, cursorX, centerY + Math.round(1 * scale));
      cursorX += sctx.measureText(cfg.time).width + Math.round(16 * scale);

      if (cfg.location !== 'none' && cursorX + 34 * scale < leftMaxX) {
        drawLocationArrow(sctx, cursorX, centerY, Math.round(34 * scale), fgColor, cfg.location === 'solid');
        cursorX += Math.round(42 * scale);
      }

      if (cfg.focus === 'dnd' && cursorX + 34 * scale < leftMaxX) {
        drawMoonIcon(sctx, cursorX, centerY, Math.round(34 * scale), fgColor);
        cursorX += Math.round(42 * scale);
      }
    }
    sctx.restore();

    if (cfg.dynamicIsland) {
      sctx.save();
      sctx.fillStyle = '#000000';
      roundRectPath(sctx, islandX, islandY, islandW, islandH, islandH / 2);
      sctx.fill();

      const camX = islandX + islandW - islandH * 0.52;
      const camY = islandY + islandH / 2;
      sctx.fillStyle = '#121521';
      sctx.beginPath();
      sctx.arc(camX, camY, islandH * 0.25, 0, Math.PI * 2);
      sctx.fill();

      const lensGrad = sctx.createRadialGradient(camX - 3 * scale, camY - 3 * scale, 1, camX, camY, islandH * 0.14);
      lensGrad.addColorStop(0, '#2e4a8f');
      lensGrad.addColorStop(0.6, '#131d38');
      lensGrad.addColorStop(1, '#090b12');
      sctx.fillStyle = lensGrad;
      sctx.beginPath();
      sctx.arc(camX, camY, islandH * 0.14, 0, Math.PI * 2);
      sctx.fill();
      sctx.restore();
    }

    let rightCursor = W - Math.round((cfg.dynamicIsland ? 74 : 82) * scale);
    const rightMinX = cfg.dynamicIsland ? (islandX + islandW + Math.round(20 * scale)) : Math.round(W * 0.45);

    rightCursor = drawBattery(sctx, rightCursor, centerY, scale, fgColor, cfg);
    rightCursor -= Math.round(20 * scale);

    if (cfg.netType !== 'none') {
      rightCursor = drawNetwork(sctx, rightCursor, centerY, scale, fgColor, inactiveAlpha, cfg);
      rightCursor -= Math.round(19 * scale);
    }

    rightCursor = drawSignalBars(sctx, rightCursor, centerY, scale, fgColor, inactiveAlpha, cfg);

    if (cfg.bluetooth && rightCursor - 36 * scale > rightMinX) {
      rightCursor -= Math.round(16 * scale);
      rightCursor = drawBluetoothIcon(sctx, rightCursor, centerY, scale, fgColor);
    }
    if (cfg.alarm && rightCursor - 40 * scale > rightMinX) {
      rightCursor -= Math.round(16 * scale);
      rightCursor = drawAlarmIcon(sctx, rightCursor, centerY, scale, fgColor);
    }
    if (cfg.vpn && rightCursor - 68 * scale > rightMinX) {
      rightCursor -= Math.round(16 * scale);
      rightCursor = drawVpnBadge(sctx, rightCursor, centerY, scale, fgColor);
    }

    if (cfg.homeBar) {
      const hbW = Math.round(418 * scale);
      const hbH = Math.round(15 * scale);
      const hbX = Math.round((W - hbW) / 2);
      const hbY = screenH - Math.round(26 * scale) - hbH;
      sctx.save();
      sctx.fillStyle = cfg.theme === 'dark' ? 'rgba(0,0,0,0.88)' : 'rgba(255,255,255,0.92)';
      roundRectPath(sctx, hbX, hbY, hbW, hbH, hbH / 2);
      sctx.fill();
      sctx.restore();
    }
  }
