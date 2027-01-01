    async function exportData(prefix = 'wa-crm-backup') {
        if (!await saveSession(session)) {
            alert('导出失败，当前客户资料尚未保存，请先保留草稿。');
            return false;
        }
        let all, revision;
        try {
            const snapshot=await __btWrite({op:'crm-backup'});
            all=snapshot.value;
            revision=snapshot.crmRevision;
            if (!isObj(all)) throw Error('客户资料格式异常，请先检查本机备份');
        } catch (err) {
            alert('导出失败：'+err.message);
            return false;
        }
        const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${prefix}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
        a.style.display = 'none';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        // 旧扩展和旧宿主没有版本号，只有整体替换时才需要把原表传回后台比较。
        return revision ?? all;
    }

    function importData() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = e => {
            const file = e.target.files?.[0];
            if (!file) return;
            // Reject before allocating both the byte buffer and decoded customer table.
            if (file.size > 60 * 1024 * 1024) {
                alert('导入失败：全部客户备份超过 60 MiB，请检查文件。原资料未改动。');
                return;
            }
            const reader = new FileReader();
            reader.onload = async ev => {
                try {
                    const imported = globalThis.BTPack.parseRecords(globalThis.BTPack.decodeRecords(ev.target.result,true));
                    if (!isObj(imported)) throw Error('文件格式错误：应为客户记录对象');
                    const keys = Object.keys(imported);
                    if (!keys.length) throw Error('文件中没有有效的客户记录');
                    if (keys.some(k => !isObj(imported[k]) || ![...FIELDS,'records'].some(f => Object.hasOwn(imported[k], f))))
                        throw Error('文件中包含无效客户，请确认选择的是全部客户备份');

                    const mode = prompt(
                        `文件含 ${keys.length} 位客户，当前已存 ${Object.keys(loadAll()).length} 位。\n` +
                        '输入 1 = 合并（推荐，不会删除现有数据）\n' +
                        '输入 2 = 整体替换（会先自动下载一份当前数据的备份）', '1');
                    if (mode === null) return;

                    if (!['1','2'].includes(mode.trim())) {
                        alert('请输入 1 或 2，已取消');
                        return;
                    }
                    const replace = mode.trim() === '2';
                    const backup = replace ? await exportData('wa-crm-before-replace') : undefined;
                    if (replace && !backup) return;
                    // 展示用的规整会过滤损坏行及重复编号，整表写入前必须把原始行交给存储层核对。
                    if (!await writeAll(imported,replace?'replace':'merge',backup)) return;
                    alert('导入成功');
                    if (!collapsed) refresh();
                } catch (err) {
                    alert('导入失败：' + err.message);
                }
            };
            reader.onerror = () => alert('导入失败：无法读取文件，请重新选择');
            reader.readAsArrayBuffer(file);
        };
        input.click();
    }
