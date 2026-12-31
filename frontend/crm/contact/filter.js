        const filter = make('input', null, secLog);
        filter.type = 'search'; filter.className = 'crm-recover-search';
        filter.placeholder = '搜索本客户的跟进内容或日期';
        filter.setAttribute('aria-label', filter.placeholder);
        const count = make('div', null, secLog);
        count.className = 'crm-small'; count.setAttribute('role','status');
        const list = make('div', null, secLog); list.className = 'crm-timeline';
        // Hide cards in place. Rebuilding the editor during a search loses
        // selection and undo history, and could discard an unsaved edit.
        const entries = [];
        function filterRecords(){
            const words = crmNorm(filter.value).split(' ').filter(Boolean);
            let matches = 0;
            for(const {card, text, conflict} of entries){
                const match = words.every(word=>text.includes(word));
                if(match) matches++;
                card.hidden = !match && !conflict;
            }
            count.textContent = words.length ? (matches ? '找到 '+matches+' 条记录' : '没有匹配的记录') : '';
            count.style.display = words.length ? '' : 'none';
        }
        filter.addEventListener('input',filterRecords);
