// ---------- 任务栏角标：主进程报总未读数，这里画一个红色圆形数字，交回去显示在任务栏图标上
function drawBadge(n) {
  if (!n) return null;
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#e5484d'; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.stroke();
  const t = n > 99 ? '99+' : String(n);
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${t.length > 2 ? 12 : t.length > 1 ? 16 : 19}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
  g.fillText(t, 16, 17);
  return c.toDataURL('image/png');
}
