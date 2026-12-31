    const siteLogged = new Set();
    function siteChanged(info) {
        const why = info?.why || 'unknown';
        if (!siteLogged.has(why)) { siteLogged.add(why); btLog('网站结构异常', JSON.stringify(info).slice(0, 500)); }
        const name = btSite.label || location.hostname;
        const reason = why === 'button' ? '翻译找不到这个聊天的发送按钮' : '翻译没有识别到这个聊天输入框';
        let n = document.getElementById('bt-site-changed');
        if (!n) {
            n = document.createElement('div'); n.id = 'bt-site-changed'; n.dataset.trOwned = '1'; n.setAttribute('role', 'alert');
            n.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;max-width:min(560px,calc(100vw - 32px));background:rgba(24,28,38,.96);color:#f5f7fb;border-radius:12px;border-left:4px solid #f0525f;box-shadow:0 10px 30px rgba(0,0,0,.28);font:13.5px/1.6 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;padding:11px 16px;bottom:96px;z-index:2147483646;padding:14px 16px';
            const title = document.createElement('strong'); title.style.cssText = 'display:block;font-size:15px;margin-bottom:4px';
            const body = document.createElement('div');
            const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap';
            const btn = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.dataset.trOwned = '1'; b.style.cssText = 'border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff;border-radius:8px;padding:5px 12px;font:inherit;cursor:pointer'; b.addEventListener('click', fn); row.append(b); return b; };
            btn('导出错误日志', () => btExportLog());
            btn('导出页面结构', () => btExportStructure());
            btn('知道了', () => { n.hidden = true; });
            n.append(title, body, row); document.body.append(n);
        }
        n.firstChild.textContent = '⚠ 已禁止发送：' + name + ' 可能改版了';
        n.children[1].textContent = reason + '。为防止中文原文直接发给客户，这次没有发出去。请把出海指挥舱更新到最新版本；更新前可以点“导出错误日志”，把文件发给客服。';
        n.hidden = false;
    }
    document.addEventListener('bt-site-changed-v1', e => {
        e.preventDefault(); // 告诉页面守卫：提示已由翻译显示
        let info = {}; try { info = JSON.parse(e.detail); } catch {}
        siteChanged(info);
    });
