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
