    function downloadJson(value, name) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = name; a.style.display = 'none';
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function importContactFile(s, body) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = async () => {
            try {
                const file = input.files[0];
                if (!file) return;
                if (file.size > 8 * 1024 * 1024) throw Error('导入文件超过 8 MiB');
                const data = globalThis.BTPack.parseRecords(globalThis.BTPack.decodeRecords(await file.arrayBuffer()));
                if (!isObj(data)) throw Error('格式无效');
                if (!data.fields && !Array.isArray(data.records)) {
                    // 整体备份文件：让你自己选导入哪一位
                    const entries = Object.entries(data).filter(([k, v]) => k !== '__proto__' && isObj(v));
                    if (!entries.length) throw Error('文件中没有可导入的联系人资料');
                    const row = make('div', null, body);
                    const sel = make('select', null, row);
                    for (const [k, v] of entries) make('option', v.name || k, sel).value = k;
                    const ok = make('button', '确认导入选中资料', row);
                    ok.type = 'button'; ok.className = 'crm-btn small';
                    ok.addEventListener('click', () => { apply(data[sel.value]); row.remove(); });
                    return;
                }
                apply(data);
            } catch (e) { alert('导入失败：' + e.message); }
        };
        input.click();

        async function apply(source) {
            try {
                if (session !== s || currentChat !== s.key) throw Error('已切换联系人，请重新导入');
                if (!isObj(source)) throw Error('格式无效');
                if (!confirm('将选中的资料合并到当前联系人？只补充空白字段，保留已有跟进记录，不按姓名自动匹配。')) return;
                if (!await saveSession(s)) return;
                if (session !== s || getCurrentName() !== s.key) throw Error('已切换联系人，请重新导入');
                if (Object.hasOwn(source,'fields') && !isObj(source.fields)) throw Error('客户资料格式无效');
                const incoming = {...(source.fields || source)};
                if (Object.hasOwn(source,'records')) incoming.records=source.records;
                if (source.note != null || source.notes != null) incoming.notes=source.note ?? source.notes;
                if (![...FIELDS,'records'].some(k=>Object.hasOwn(incoming,k))) throw Error('没有可导入的客户资料');
                if (await copyContact(s.key,incoming) && session===s) refresh();
            } catch (e) { alert(e.message); }
        }
    }
