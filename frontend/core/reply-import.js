// 文件读取期间共享库可能已经刷新。合并和提交必须基于同一次刷新后的数据，
// 否则宿主会把两份快照之间新增的回复、术语当成用户要求删除的内容。
file.onchange = async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    const current = () => file.files?.[0] === selected;
    try {
        if (selected.size > PRODUCTIVITY_BACKUP_BYTES) throw Error('备份文件过大，请选择工具数据不超过 1 MB 的备份');
        const raw = await selected.text();
        if (!current()) return;
        if (saving) throw Error('上次保存还没完成，请稍后重新导入');
        const result = mergeProductivity(value(), raw);
        if (await persist(result.data)) {
            editor = null;
            render();
            message('已合并 ' + result.added + ' 条，跳过 ' + result.skipped + ' 条重复项');
        }
    } catch (error) {
        if (current()) message(error.message, true);
    } finally {
        if (current()) file.value = '';
    }
};
