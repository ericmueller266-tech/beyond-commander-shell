        // —— 全部客户的备份（资料只存在本机，请定期备份）——
        const backup = make('details', null, body);
        backup.className = 'crm-backup';
        // 不再把展开状态写进网站自己的 localStorage（网站能看到这个键）：存到补丁自己的存储
        chrome.storage.local.get('bt:crm:backup-open').then(r=>{backup.open=r['bt:crm:backup-open']===true;}).catch(()=>{});
        backup.addEventListener('toggle',()=>{chrome.storage.local.set({'bt:crm:backup-open':backup.open}).catch(()=>{});});
        make('summary', '全部客户 · 备份与导入', backup);
        for (const [text, fn] of [['导出全部备份', () => exportData()], ['导入全部备份', importData], ['查看所有客户', showContactList]]) {
            const b = make('button', text, backup);
            b.type = 'button'; b.className = 'crm-btn small secondary';
            b.addEventListener('click', fn);
        }
        const where = make('button', '资料保存位置 · 完整备份（含翻译设置和密钥）', backup);
        where.type = 'button'; where.className = 'crm-btn small';
        where.addEventListener('click', () => { try { chrome.runtime.sendMessage({ channel: '__bt_open_data_page_v1' }, () => void chrome.runtime.lastError); } catch {} });
        make('small', '客户资料只保存在本机，不会上传。点上面的按钮可以看到具体保存在哪个文件夹，并导出给新电脑或同事。', backup).className = 'crm-small';
        make('div', `已存储 ${Object.keys(loadAll()).length} 位客户`, body).className = 'crm-stats';
