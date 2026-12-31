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
