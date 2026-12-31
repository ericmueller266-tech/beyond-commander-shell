    // ===== 导出页面结构（不含聊天内容）：网站改版、消息认不出来时，把真实结构发给维护人员 =====
    // 只保留元素类型和结构属性；所有文字换成“字数+文字种类”，链接、图片地址、名字等一律不导出。
    function btPageStructure() {
        const KEEP_LABEL = /^(?:message|send|chat|conversation|thread|reply|composer|textbox|messages|消息|发送|聊天|回复|輸入|傳送|訊息)$/i;
        const lines = [], max = 6000; let count = 0;
        const mask = v => /^(?:true|false|auto|ltr|rtl|textbox|button|main|list|listitem|application|row|grid|dialog|send|chat|message|msg-container|composer|contenteditable|plaintext-only)$/i.test(v) ? v : btRedact(v);
        const kind = t => (/[\u3400-\u9fff]/.test(t) ? '中' : '') + (/[A-Za-z]/.test(t) ? 'L' : '') + (/\d/.test(t) ? 'N' : '') + (/[^\x00-\u024f\u3400-\u9fff]/.test(t) ? 'O' : '');
        const ed = composerAdapter.editors()[0];
        const describe = el => {
            const a = [el.tagName.toLowerCase()];
            if (el.id) a.push('#' + mask(el.id).slice(0, 40));
            const cls = [...el.classList].slice(0, 4).map(c => mask(c).slice(0, 24)); if (cls.length) a.push('.' + cls.join('.'));
            for (const k of ['role', 'dir', 'contenteditable', 'data-testid', 'data-id', 'data-pagelet', 'data-scope', 'aria-haspopup', 'data-icon', 'type', 'aria-valuemax']) {
                const v = el.getAttribute(k); if (v != null) a.push(`[${k}=${mask(v).slice(0, 40)}]`);
            }
            for (const k of ['aria-label', 'placeholder', 'title']) {
                const v = el.getAttribute(k); if (v != null) a.push(`[${k}=${KEEP_LABEL.test(v) ? mask(v).slice(0, 40) : '…' + v.length}]`);
            }
            if (el === ed) a.push('<<输入框>>');
            if (el === genericListEl) a.push('<<通用识别的消息列表>>');
            if (records.has(el)) a.push('<<已翻译>>');
            const cs = getComputedStyle(el);
            if (/(auto|scroll)/.test(cs.overflowY)) a.push('{滚动}');
            if (cs.justifyContent === 'flex-end') a.push('{靠右}');
            if (cs.flexDirection === 'column-reverse') a.push('{倒序}');
            if (cs.display === 'none' || cs.visibility === 'hidden') a.push('{隐藏}');
            return a.join('');
        };
        const walk = (el, depth) => {
            if (count++ > max || depth > 60) return;
            if (el.matches?.('script,style,noscript,svg,[data-tr-owned],#ct-ui,#wa-crm-panel')) { lines.push('  '.repeat(depth) + el.tagName.toLowerCase() + ' …'); return; }
            const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.nodeValue.trim()).map(n => n.nodeValue.trim());
            const t = own.join(' ');
            lines.push('  '.repeat(depth) + describe(el) + (t ? `  "T${t.length}${kind(t)}"` : ''));
            for (const c of el.children) walk(c, depth + 1);
        };
        genericList();
        walk(document.body, 0);
        const head = ['出海指挥舱 页面结构（不含聊天内容）', '版本：UI ' + BT_UI_VERSION, '网站：' + location.hostname,
            '时间：' + new Date().toLocaleString('zh-CN'), '窗口：' + innerWidth + 'x' + innerHeight, '已识别消息：' + candidates().size + ' 条　已翻译：' + records.size + ' 条',
            '消息编号：data-id ' + document.querySelectorAll('[data-id]').length + ' 个，conv-msg 行 ' + document.querySelectorAll('[data-testid^="conv-msg-"]').length + ' 个；音频 ' + document.querySelectorAll('audio').length + ' 个，进度条 ' + document.querySelectorAll('[role="slider"]').length + ' 个',
            '说明：T12中L = 这里有 12 个字（含中文和英文），文字内容不导出。', ''];
        return head.concat(lines.slice(0, max)).join('\n');
    }
    function btExportStructure() {
        try {
            const text = btPageStructure(), d = new Date(), pad = n => String(n).padStart(2, '0');
            // 和“导出错误日志”同样的写法：BOM + Windows 换行（记事本直接能看中文）
            const url = URL.createObjectURL(new Blob(['\ufeff' + text.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }));
            const a = make('a', null, ui); a.href = url;
            a.download = '出海指挥舱-页面结构-' + location.hostname.replace(/^www\./, '') + '-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.txt';
            a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
            notify('页面结构已导出（不含聊天内容），请把下载的文件发给客服');
        } catch (e) { notify('导出页面结构失败：' + e.message); }
    }
    async function btExportLog() {
        try {
            await btLogFlush();
            const all = await chrome.storage.local.get(null), pad = n => String(n).padStart(2, '0'), d = new Date();
            const lines = ['出海指挥舱 错误日志', '版本：UI ' + BT_UI_VERSION, '导出时间：' + d.toLocaleString('zh-CN'), '浏览器：' + (navigator.userAgent.match(/Chrome\/[0-9.]+/)?.[0]||'Chromium'),
                '屏幕：' + screen.width + 'x' + screen.height + '　窗口：' + innerWidth + 'x' + innerHeight, '导出页面：' + location.host,
                '本站设置：输入=' + btPrivacy.provider(cfg.draft) + ' 消息=' + btPrivacy.provider(cfg.bubble) + ' 回翻=' + btPrivacy.provider(cfg.reverse) + ' 发送语言=' + btPrivacy.language(cfg.lang) + ' 回车=' + (SEND_MODES.find(m=>m[0]===cfg.sendMode)?.[0]||'?') + ' 边打边译=' + (cfg.livePreview !== false) + ' 中文拦截=' + '按发送语言' + ' 侧边栏收起=' + !!cfg.barCollapsed, ''];
            let n = 0;
            for (const [k, v] of Object.entries(all).sort()) {
                if (!k.startsWith('bt:log:') || !Array.isArray(v) || !v.length) continue;
                lines.push('==== ' + (k.endsWith('·客户')?'客户':k.endsWith('后台')?'后台':'翻译') + '（' + v.length + ' 条）');
                for (const e of v.map(btPrivacy.log)) lines.push(new Date(e.t).toLocaleString('zh-CN') + ' [' + e.l + ']' + (e.v ? ' v' + e.v : '') + ' ' + e.m);
                lines.push(''); n += v.length;
            }
            if (!n) lines.push('（暂无错误记录）');
            const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }));
            const a = make('a', null, ui); a.href = url; a.download = '出海指挥舱-错误日志-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.txt';
            a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
            notify('日志已导出（' + n + ' 条），在浏览器的下载文件夹里，把文件发给客服就行');
        } catch (e) { notify('导出日志失败：' + e.message); }
    }
    async function btClearLog() {
        if (!confirm('清空所有网站和后台的错误日志？')) return;
        try { clearBuffer(); const all = await chrome.storage.local.get(null); await chrome.storage.local.remove(Object.keys(all).filter(k => k.startsWith('bt:log:'))); notify('日志已清空'); } catch (e) { notify('清空失败：' + e.message); }
    }
