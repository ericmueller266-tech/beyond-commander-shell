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
