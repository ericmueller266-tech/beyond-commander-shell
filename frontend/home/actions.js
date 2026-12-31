// ---------- 搜索：输入网址回车直接打开；只剩一个平台时回车打开它
const looksUrl = s => /^(https?:\/\/)?[^\s.]+(\.[^\s.]+)+(\/\S*)?$/i.test(s) || /^localhost(:\d+)?/i.test(s) || /^\d+\.\d+\.\d+\.\d+/.test(s);
$('q').addEventListener('input', render);
$('q').addEventListener('keydown', ev => {
  if (ev.key !== 'Enter' || ev.isComposing) return;
  const v = $('q').value.trim(); if (!v) return;
  if (looksUrl(v)) { location.href = /^https?:\/\//i.test(v) ? v : 'https://' + v; return; }
  const first = document.querySelector('.grid .tile'); if (first) first.click();
});

// ---------- 添加快捷入口
const adder = $('adder');
$('addLink').addEventListener('click', () => { adder.hidden = false; $('lname').focus(); });
$('cancelLink').addEventListener('click', () => { adder.hidden = true; $('lerr').textContent = ''; });
adder.addEventListener('submit', async ev => {
  ev.preventDefault();
  const name = $('lname').value.trim(); let url = $('lurl').value.trim();
  if (!name) return void ($('lerr').textContent = '请填写名称');
  if (!url) return void ($('lerr').textContent = '请填写网址');
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { return void ($('lerr').textContent = '网址看起来不对，例：admin.shopify.com'); }
  if (links.some(l => l.url === url)) return void ($('lerr').textContent = '这个网址已经加过了');
  if (links.length >= MAX_LINKS) return void ($('lerr').textContent = '最多添加 '+MAX_LINKS+' 个快捷入口，请先删除不用的入口。');
  $('lerr').textContent = '';
  if (!await saveLinks([...links, { name: name.slice(0, 30), url }])) return;
  $('lname').value = ''; $('lurl').value = ''; adder.hidden = true;
});
