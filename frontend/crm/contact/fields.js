        // —— 资料字段 ——
        const fieldsBox = make('div', null, secProfile);
        fieldsBox.className = 'crm-fields';
        for (const [k, label] of [['name', '资料姓名'], ['phone', '电话'], ['job', '职业'], ['platformId', '平台 ID'], ['email', '邮箱'], ['city', '城市']]) {
            const l = make('label', label, fieldsBox), inp = make('input', null, l);
            inp.value = s.contact[k] || '';
            inp.addEventListener('input', () => { s.contact[k] = inp.value; touchField(s, k); });
        }
