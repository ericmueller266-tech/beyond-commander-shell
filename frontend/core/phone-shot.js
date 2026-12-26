function phoneShotIconPath() {
  return 'M16.6 2C16.3 4.3 14.7 5.7 12.4 6C12.7 3.9 14.1 2.5 16.6 2ZM20 9C16.4 11.2 17 15.3 20.4 16.8C19 20 17.5 22 15.7 22C14.4 22 13.7 21.1 12 21.1S9.7 22 8.5 22C6.2 22 3.3 16.9 3.3 12.9C3.3 9.3 5.5 7 8.5 7C10 7 11.1 8 12.2 8S14.9 7 16.3 7C17.8 7 19.1 7.7 20 9Z';
}

// 原图和预览仅在本地处理。提交前重新核对目标，绝不触发发送。
function openPhoneShot(insert, initialFile) {
  const shotOptions = {
    mode: 'cover',          // 'cover' | 'prepend' | 'transparent'
    bgColor: '#ffffff',
    theme: 'dark',          // 'dark' | 'light'
    barHeight: 132,
    time: '9:41',
    carrierEnabled: false,
    carrierText: 'T-Mobile',
    location: 'solid',      // 'none' | 'solid' | 'outline'
    focus: 'none',          // 'none' | 'dnd'
    vpn: false,
    alarm: false,
    bluetooth: false,
    dynamicIsland: true,
    simMode: 'single',      // 'single' | 'dual'
    signal1: 4,
    signal2: 3,
    netType: 'wifi',        // 'wifi' | '5G' | '5G+' | 'LTE' | '4G' | 'none'
    wifiStrength: 3,
    battery: 78,
    batteryStyle: 'inside', // 'inside' | 'classic' | 'outside'
    charging: false,
    lowPower: false,
    homeBar: true,
  };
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

  function drawLocationArrow(c, x, cy, size, color, solid) {
    c.save();
    c.translate(x + size / 2, cy);
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = Math.max(2, size * 0.095);
    c.lineJoin = 'round';
    const r = size * 0.44;
    c.beginPath();
    c.moveTo(r * 0.92, -r * 0.92);
    c.lineTo(-r * 0.96, -r * 0.06);
    c.lineTo(-r * 0.08, r * 0.08);
    c.lineTo(r * 0.06, r * 0.96);
    c.closePath();
    if (solid) c.fill();
    else c.stroke();
    c.restore();
  }

  function drawMoonIcon(c, x, cy, size, color) {
    c.save();
    const r = size * 0.42;
    const cx = x + r;
    const off = document.createElement('canvas');
    off.width = Math.ceil(size * 2);
    off.height = Math.ceil(size * 2);
    const octx = off.getContext('2d');
    octx.fillStyle = color;
    octx.beginPath();
    octx.arc(size, size, r, 0, Math.PI * 2);
    octx.fill();
    octx.globalCompositeOperation = 'destination-out';
    octx.beginPath();
    octx.arc(size + r * 0.56, size - r * 0.34, r * 0.86, 0, Math.PI * 2);
    octx.fill();
    c.drawImage(off, cx - size, cy - size);
    c.restore();
  }

  function drawVpnBadge(c, rightX, cy, scale, fgColor) {
    c.save();
    const w = Math.round(64 * scale);
    const h = Math.round(32 * scale);
    const x = rightX - w;
    const y = cy - h / 2;
    c.strokeStyle = fgColor;
    c.lineWidth = Math.max(1.5, Math.round(3 * scale));
    roundRectPath(c, x, y, w, h, Math.round(8 * scale));
    c.stroke();

    c.fillStyle = fgColor;
    c.font = `700 ${Math.round(21 * scale)}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('VPN', x + w / 2, cy + Math.round(1 * scale));
    c.restore();
    return x;
  }

  function drawAlarmIcon(c, rightX, cy, scale, fgColor) {
    c.save();
    const r = Math.round(15 * scale);
    const cx = rightX - r - Math.round(2 * scale);
    c.strokeStyle = fgColor;
    c.fillStyle = fgColor;
    c.lineWidth = Math.max(1.5, Math.round(3.2 * scale));
    c.lineCap = 'round';
    c.lineJoin = 'round';

    c.beginPath();
    c.arc(cx, cy + Math.round(1 * scale), r, 0, Math.PI * 2);
    c.stroke();

    c.beginPath();
    c.moveTo(cx - r * 0.95, cy - r * 0.85);
    c.lineTo(cx - r * 0.45, cy - r * 1.2);
    c.moveTo(cx + r * 0.95, cy - r * 0.85);
    c.lineTo(cx + r * 0.45, cy - r * 1.2);
    c.stroke();

    c.beginPath();
    c.moveTo(cx, cy + Math.round(1 * scale));
    c.lineTo(cx, cy - r * 0.48);
    c.moveTo(cx, cy + Math.round(1 * scale));
    c.lineTo(cx + r * 0.44, cy + r * 0.25);
    c.stroke();

    c.restore();
    return cx - r - Math.round(2 * scale);
  }

  function drawBluetoothIcon(c, rightX, cy, scale, fgColor) {
    c.save();
    const h = Math.round(34 * scale);
    const w = Math.round(20 * scale);
    const cx = rightX - w / 2;
    c.strokeStyle = fgColor;
    c.lineWidth = Math.max(1.5, Math.round(3.2 * scale));
    c.lineCap = 'round';
    c.lineJoin = 'round';

    c.beginPath();
    c.moveTo(cx - w * 0.42, cy - h * 0.24);
    c.lineTo(cx + w * 0.42, cy + h * 0.24);
    c.lineTo(cx, cy + h * 0.48);
    c.lineTo(cx, cy - h * 0.48);
    c.lineTo(cx + w * 0.42, cy - h * 0.24);
    c.lineTo(cx - w * 0.42, cy + h * 0.24);
    c.stroke();

    c.restore();
    return rightX - w;
  }

  function drawSignalBars(c, rightX, cy, scale, fgColor, inactiveAlpha, cfg) {
    c.save();
    const barW = Math.round(9.5 * scale);
    const gap = Math.round(6 * scale);
    const totalW = 4 * barW + 3 * gap;
    const startX = rightX - totalW;

    if (cfg.simMode === 'single') {
      const heights = [15, 22, 30, 39].map(h => Math.round(h * scale));
      const maxH = heights[3];
      const bottomY = cy + maxH * 0.48;

      for (let i = 0; i < 4; i++) {
        const h = heights[i];
        const bx = startX + i * (barW + gap);
        const by = bottomY - h;
        c.fillStyle = fgColor;
        c.globalAlpha = i < cfg.signal1 ? 1.0 : inactiveAlpha;
        roundRectPath(c, bx, by, barW, h, barW * 0.44);
        c.fill();
      }
    } else {

      const topHeights = [10, 14, 19, 24].map(h => Math.round(h * scale));
      const dotH = Math.round(9.5 * scale);
      const midGap = Math.round(5.5 * scale);
      const topBottomY = cy + Math.round(2 * scale);
      const botTopY = topBottomY + midGap;

      for (let i = 0; i < 4; i++) {
        const bx = startX + i * (barW + gap);
        const th = topHeights[i];
        c.fillStyle = fgColor;
        c.globalAlpha = i < cfg.signal1 ? 1.0 : inactiveAlpha;
        roundRectPath(c, bx, topBottomY - th, barW, th, barW * 0.42);
        c.fill();

        c.globalAlpha = i < cfg.signal2 ? 1.0 : inactiveAlpha;
        roundRectPath(c, bx, botTopY, barW, dotH, dotH * 0.5);
        c.fill();
      }
    }
    c.restore();
    return startX;
  }

  function drawNetwork(c, rightX, cy, scale, fgColor, inactiveAlpha, cfg) {
    c.save();
    if (cfg.netType === 'wifi') {
      const wSize = Math.round(50 * scale);
      const centerX = rightX - wSize / 2;
      const baseCenterY = cy + Math.round(16 * scale);

      c.strokeStyle = fgColor;
      c.fillStyle = fgColor;
      c.lineCap = 'round';

      c.globalAlpha = cfg.wifiStrength >= 1 ? 1.0 : inactiveAlpha;
      c.beginPath();
      c.arc(centerX, baseCenterY - Math.round(2.5 * scale), Math.round(4.8 * scale), 0, Math.PI * 2);
      c.fill();

      c.lineWidth = Math.round(6 * scale);
      c.globalAlpha = cfg.wifiStrength >= 2 ? 1.0 : inactiveAlpha;
      c.beginPath();
      c.arc(centerX, baseCenterY, Math.round(16.5 * scale), -Math.PI * 0.74, -Math.PI * 0.26);
      c.stroke();

      c.globalAlpha = cfg.wifiStrength >= 3 ? 1.0 : inactiveAlpha;
      c.beginPath();
      c.arc(centerX, baseCenterY, Math.round(28.5 * scale), -Math.PI * 0.74, -Math.PI * 0.26);
      c.stroke();

      c.restore();
      return rightX - wSize;
    } else if (cfg.netType === '5G UC' || cfg.netType === '5G UW') {

      const suffix = cfg.netType.slice(3);
      c.fillStyle = fgColor;
      const mainFont = Math.round(35 * scale);
      const subFont = Math.round(19 * scale);
      c.textAlign = 'right';
      c.textBaseline = 'middle';

      c.font = `700 ${subFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      const subW = c.measureText(suffix).width;
      c.fillText(suffix, rightX, cy - Math.round(6 * scale));

      c.font = `600 ${mainFont}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      const gap = Math.round(3 * scale);
      const mainRight = rightX - subW - gap;
      c.fillText('5G', mainRight, cy + Math.round(1 * scale));
      const mainW = c.measureText('5G').width;

      c.restore();
      return mainRight - mainW;
    } else {
      c.fillStyle = fgColor;
      const fontSize = Math.round(36 * scale);
      c.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
      c.textAlign = 'right';
      c.textBaseline = 'middle';
      c.fillText(cfg.netType, rightX, cy + Math.round(1 * scale));
      const w = c.measureText(cfg.netType).width;
      c.restore();
      return rightX - w;
    }
  }

  function drawBattery(c, rightX, cy, scale, fgColor, cfg) {
    c.save();
    const isInside = cfg.batteryStyle === 'inside';
    const bodyW = Math.round((isInside ? 76 : 72) * scale);
    const bodyH = Math.round((isInside ? 40 : 37) * scale);
    const capW = Math.round(4.5 * scale);
    const capH = Math.round(14 * scale);
    const capGap = Math.round(3 * scale);

    const capX = rightX - capW;
    const bodyX = capX - capGap - bodyW;
    const bodyY = cy - bodyH / 2;

    let fillColor = fgColor;
    if (cfg.charging) {
      fillColor = '#34c759';
    } else if (cfg.lowPower) {
      fillColor = '#ffcc00';
    } else if (cfg.battery <= 20) {
      fillColor = '#ff3b30';
    }

    c.fillStyle = fgColor;
    c.globalAlpha = 0.42;
    roundRectPath(c, capX, cy - capH / 2, capW, capH, capW * 0.5);
    c.fill();

    if (isInside) {
      const radius = Math.round(12.5 * scale);

      c.globalAlpha = cfg.theme === 'dark' ? 0.24 : 0.34;
      c.fillStyle = fgColor;
      roundRectPath(c, bodyX, bodyY, bodyW, bodyH, radius);
      c.fill();

      const fillW = Math.max(Math.round(8 * scale), Math.round(bodyW * (cfg.battery / 100)));

      c.save();
      roundRectPath(c, bodyX, bodyY, bodyW, bodyH, radius);
      c.clip();
      c.globalAlpha = 1.0;
      c.fillStyle = fillColor;
      c.fillRect(bodyX, bodyY, fillW, bodyH);
      c.restore();

      // 电量数字跨越填充边界时需要按两侧底色分别设置文字颜色。
      const textOverFilled = (cfg.lowPower || fillColor === '#ffffff') ? '#000000' : '#ffffff';
      const textOverEmpty = fgColor;
      const numFontSize = Math.round(27 * scale);
      const textStr = String(cfg.battery);

      const drawBatteryLabel = (color) => {
        c.fillStyle = color;
        c.font = `700 ${numFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        if (cfg.charging) {
          const tw = c.measureText(textStr).width;
          const boltW = Math.round(13 * scale);
          const startTx = bodyX + bodyW / 2 - boltW * 0.45;
          c.fillText(textStr, startTx, cy + Math.round(1 * scale));
          drawBolt(c, startTx + tw / 2 + boltW * 0.55, cy, Math.round(21 * scale), color);
        } else {
          c.fillText(textStr, bodyX + bodyW / 2, cy + Math.round(1 * scale));
        }
      };

      c.save();
      roundRectPath(c, bodyX, bodyY, bodyW, bodyH, radius);
      c.clip();
      c.beginPath();
      c.rect(bodyX + fillW, bodyY, bodyW - fillW, bodyH);
      c.clip();
      c.globalAlpha = 1.0;
      drawBatteryLabel(textOverEmpty);
      c.restore();

      c.save();
      roundRectPath(c, bodyX, bodyY, bodyW, bodyH, radius);
      c.clip();
      c.beginPath();
      c.rect(bodyX, bodyY, fillW, bodyH);
      c.clip();
      c.globalAlpha = 1.0;
      drawBatteryLabel(textOverFilled);
      c.restore();

      c.restore();
      return bodyX;
    } else {
      const radius = Math.round(10 * scale);
      c.globalAlpha = 0.38;
      c.strokeStyle = fgColor;
      c.lineWidth = Math.round(3.2 * scale);
      roundRectPath(c, bodyX, bodyY, bodyW, bodyH, radius);
      c.stroke();

      const pad = Math.round(5.5 * scale);
      const innerMaxW = bodyW - pad * 2;
      const innerH = bodyH - pad * 2;
      const fillW = Math.max(Math.round(4 * scale), Math.round(innerMaxW * (cfg.battery / 100)));

      c.globalAlpha = 1.0;
      c.fillStyle = fillColor;
      roundRectPath(c, bodyX + pad, bodyY + pad, fillW, innerH, Math.round(4.5 * scale));
      c.fill();

      if (cfg.charging) {
        drawBolt(c, bodyX + bodyW / 2, cy, Math.round(24 * scale), cfg.theme === 'dark' ? '#000000' : '#ffffff');
      }

      let leftEdge = bodyX;
      if (cfg.batteryStyle === 'outside') {
        c.fillStyle = fgColor;
        const pctSize = Math.round(36 * scale);
        c.font = `500 ${pctSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif`;
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        const pctText = `${cfg.battery}%`;
        const gap = Math.round(12 * scale);
        c.fillText(pctText, bodyX - gap, cy + Math.round(1 * scale));
        leftEdge = bodyX - gap - c.measureText(pctText).width;
      }

      c.restore();
      return leftEdge;
    }
  }

  function drawBolt(c, cx, cy, h, color) {
    c.save();
    c.fillStyle = color;
    const w = h * 0.58;
    c.beginPath();
    c.moveTo(cx + w * 0.12, cy - h * 0.5);
    c.lineTo(cx - w * 0.5, cy + h * 0.06);
    c.lineTo(cx - w * 0.05, cy + h * 0.06);
    c.lineTo(cx - w * 0.15, cy + h * 0.5);
    c.lineTo(cx + w * 0.5, cy - h * 0.06);
    c.lineTo(cx + w * 0.05, cy - h * 0.06);
    c.closePath();
    c.fill();
    c.restore();
  }
  if(document.querySelector('[data-phone-shot]'))return;
  const dialog=document.createElement('dialog');
  dialog.dataset.phoneShot='';dialog.dataset.trOwned='1';
  dialog.style.cssText='position:fixed;margin:auto;width:min(700px,94vw);max-height:90vh;padding:0;border:0;border-radius:20px;background:transparent;box-shadow:0 20px 80px #00143355;color-scheme:light dark';
  const host=document.createElement('div');dialog.append(host);
  const root=host.attachShadow({mode:'closed'});
  const add=(tag,parent,text)=>{
    const n=document.createElement(tag);
    if(text)n.textContent=text;
    parent.append(n);return n;
  };
  add('style',root,`
    *{box-sizing:border-box}main{background:light-dark(#fff,#111e33);color:light-dark(#152644,#eaf4ff);font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;padding:20px}
    header,footer,label{display:flex;align-items:center;justify-content:space-between;gap:10px}
    header{font-size:18px;font-weight:650}button,input,select{font:inherit;color:inherit;accent-color:#266af5}
    button,select,input:not([type=checkbox]){border:1px solid #8da5c74d;background:#819fcd16;border-radius:10px;padding:7px 10px}
    button{cursor:pointer}button:hover{border-color:#4685fa}button:disabled{opacity:.45;cursor:default}
    select,input:not([type=checkbox]){width:53%;min-width:0}option{background:Canvas;color:CanvasText}
    section{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin:16px 0}aside{display:flex;flex-direction:column;gap:12px}
    article{display:grid;place-items:center;background:#789acc14;border:1px dashed #7698cf80;border-radius:14px;min-height:160px;align-self:start;height:min(440px,55vh);overflow:hidden}
    canvas{max-width:100%;max-height:min(438px,54vh)}summary{cursor:pointer;color:light-dark(#185acb,#8fc1ff)}details label{margin-top:10px}
    small{font-size:12px;opacity:.8}footer button{background:#1764e8;color:white;font-weight:600;min-width:112px}
    @media(max-width:580px){section{grid-template-columns:1fr}article{height:25vh}canvas{max-height:24vh}}
  `);
  const main=add('main',root),head=add('header',main,'手机截屏');
  const close=add('button',head,'关闭');
  const grid=add('section',main),view=add('article',grid),empty=add('button',view,'＋ 选择图片');
  const preview=add('canvas',view);preview.hidden=true;
  const form=add('aside',grid),pick=add('button',form,'选择本机图片');
  const file=add('input',form);file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;
  const foot=add('footer',main),hint=add('small',foot,'仅插入当前聊天，确认后再发送。'),ok=add('button',foot,'插入聊天框');
  let image,ticket=0;
  ok.disabled=true;
  dialog.setAttribute('aria-label','手机截屏');
  dialog.addEventListener('close',()=>{ticket++;image?.close();dialog.remove();});
  close.onclick=()=>dialog.close();
  pick.onclick=empty.onclick=()=>file.click();
  function render(){if(image)composeToCanvas(preview,image);}
  const controls={};
  function field(key,label,values,container=form){
    const row=add('label',container,label),node=controls[key]=add(Array.isArray(values)?'select':'input',row);
    if(Array.isArray(values))for(const entry of values){const [v,name]=Array.isArray(entry)?entry:[entry,entry];add('option',node,name).value=v;}
    else if(typeof values==='string')node.type=values;
    else{node.type='number';node.min=values.min;node.max=values.max;}
    if(node.type==='checkbox')node.checked=shotOptions[key];else node.value=shotOptions[key];
    node.oninput=()=>{
      if(!node.validity.valid||node.value===''&&node.type!=='text')return;
      shotOptions[key]=node.type==='checkbox'?node.checked:node.type==='number'?node.valueAsNumber:node.value;
      render();
    };
    return node;
  }
  const now=new Date();shotOptions.time=String(now.getHours()%12||12).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
  field('mode','合成方式',[['cover','覆盖顶部'],['prepend','上方拼接'],['transparent','透明叠加']]);
  field('time','显示时间','time');
  field('netType','网络',[['wifi','Wi-Fi'],'5G','5G+','5G UC','5G UW','LTE','4G',['none','隐藏']]);
  field('dynamicIsland','灵动岛','checkbox');
  const more=add('details',form);add('summary',more,'高级设置');
  field('battery','电量 %',{min:0,max:100},more);
  field('bgColor','背景颜色','color',more);
  field('theme','图标颜色',[['light','白色'],['dark','黑色']],more);
  field('barHeight','状态栏高度',{min:80,max:240},more);
  field('signal1','信号格数',{min:0,max:4},more);
  field('wifiStrength','Wi-Fi 格数',{min:0,max:3},more);
  field('batteryStyle','电池样式',[['inside','内显'],['outside','外显'],['classic','经典']],more);
  field('location','定位',[['solid','实心'],['outline','空心'],['none','隐藏']],more);
  field('focus','专注模式',[['none','关闭'],['dnd','勿扰']],more);
  field('simMode','SIM 卡',[['single','单卡'],['dual','双卡']],more);
  field('signal2','副卡信号',{min:0,max:4},more);
  for(const [key,label] of Object.entries({charging:'充电',lowPower:'低电量',vpn:'VPN',bluetooth:'蓝牙',alarm:'闹钟',homeBar:'底部横条',carrierEnabled:'用运营商替代时间'}))field(key,label,'checkbox',more);
  field('carrierText','运营商','text',more).maxLength=30;
  file.onchange=()=>{const source=file.files[0];file.value='';void load(source);};
  async function load(source){
    if(!source)return;
    const mark=++ticket;
    ok.disabled=true;
    try{
      if(source.size>25000000||!['image/png','image/jpeg','image/webp'].includes(source.type))throw Error();
      const bitmap=await createImageBitmap(source);
      if(mark!==ticket||bitmap.width*bitmap.height>24000000||bitmap.width>12000||bitmap.height>12000){bitmap.close();throw Error();}
      image?.close();image=bitmap;
      const sample=sampleTopColor(image);
      shotOptions.bgColor=controls.bgColor.value=sample.hex;
      shotOptions.theme=controls.theme.value=sample.theme;
      render();empty.hidden=true;preview.hidden=false;pick.textContent='更换图片';ok.disabled=false;
      hint.textContent='仅插入当前聊天，确认后再发送。';
    }catch{if(mark===ticket)hint.textContent='请选择较小的 PNG、JPG 或 WebP 图片。';}
  }
  ok.onclick=async e=>{
    if(!e.isTrusted||!image||ok.disabled)return;
    if(Object.values(controls).some(n=>!n.validity.valid||(!n.value&&n.type!=='text'))){more.open=true;hint.textContent='请检查时间和高级设置中的数值。';return;}
    const mark=ticket;
    ok.disabled=pick.disabled=true;
    try{
      const blob=await new Promise(resolve=>preview.toBlob(resolve,'image/png'));
      if(!dialog.open||mark!==ticket)return;
      if(!blob||blob.size>25000000)throw Error('生成的图片太大，请更换原图。');
      await insert(new File([blob],'手机截屏.png',{type:'image/png'}));
      dialog.close();
    }catch(error){hint.textContent=error.message||'插入失败，请重新选择会话。';}
    finally{ok.disabled=pick.disabled=false;}
  };
  document.body.append(dialog);dialog.showModal();
  if(initialFile){pick.hidden=true;void load(initialFile);}
}
