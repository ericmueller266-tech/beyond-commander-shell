    // R48：指挥舱把别的浏览器里的客户跟进同步过来。按客户逐个写：这个客户在这期间被页面改过（和指挥舱读到的不一样）就先跳过，下一轮再合
    if (m.op === 'crm-sync') {
      if (!object(m.base) || !object(m.next)) throw Error('同步格式错误');
      const {state,save}=await readCrm(storage,CRM);
      const all=readContacts(state), skipped=[];
      for (const k of Object.keys(m.next)) {
        if (!safe(k) || k.length > 512) throw Error('客户编号无效，已停止同步');
        const live=Object.hasOwn(all,k)?importContact(k,all[k],true):null, base=m.base[k]==null?null:importContact(k,m.base[k],true);
        if (!equal(live,base)) { skipped.push(k); continue; }
        if (m.next[k] === null) delete all[k]; else all[k]=importContact(k,m.next[k],true);
      }
      await save({[CRM]:all});return {value:all,skipped};
    }
    if (m.op === 'crm-merge' || m.op === 'crm-trash' || m.op === 'crm-restore') {
      const {state,save}=await readCrm(storage,[CRM, CRM_TRASH]);
      const all=readContacts(state), trash=readTrash(state);
      if (m.op === 'crm-trash') return {value:all,trash};
      if (!safe(m.into) || m.into.length > 512) throw Error('客户编号无效');
      const update={[CRM]:all};
      if (m.op === 'crm-merge') {
        if (!safe(m.from) || m.from === m.into) throw Error('客户编号无效');
        if (!Object.hasOwn(all,m.from)) throw Error('旧记录已不在，可能已经合并过了');
        if (!equal(contact(all[m.from]),contact(m.fromBase))) throw Error('旧记录刚被其他页面修改，请重新打开再合并');
        const source=all[m.from];
        update[CRM_TRASH]=pushTrash(trash,{key:m.from,value:source,at:Date.now(),reason:'merged',into:m.into});
        all[m.into]=absorbContact(all,m.into,m.from,source);
        delete all[m.from];
      } else {
        const index=trash.findIndex(e=>object(e)&&e.key===m.key&&e.at===m.at);
        if (index < 0) throw Error('回收站里没有这份记录了');
        const entry=trash[index];
        all[m.into]=absorbContact(all,m.into,entry.key,entry.value);
        update[CRM_TRASH]=trash.filter((_,i)=>i!==index);
      }
      await save(update);return {value:all,contact:all[m.into]};
    }
    if (m.op === 'crm-backup') {
      const {state,crmRevision}=await readCrm(storage,CRM);
      return {value:readContacts(state),crmRevision};
    }
    if (m.op === 'crm-delta' || m.op === 'crm-delete' || m.op === 'crm-import') {
      const update={};
      const {state,save,crmRevision}=await readCrm(storage,m.op==='crm-delete'?[CRM,CRM_TRASH]:CRM);
      const all=readContacts(state);
      if (m.op === 'crm-delta') {
        if (!safe(m.key) || m.key.length > 512 || !object(m.base) || !object(m.next)) throw Error('客户资料格式错误');
        if (!Object.hasOwn(all,m.key) && !equal(contact(m.base),contact({}))) throw Error('客户资料已被删除，请先保留草稿');
        const current=Object.hasOwn(all,m.key)?all[m.key]:{};
        all[m.key]=applyContactDelta(current,m.base,m.next,m.key);
      } else if (m.op === 'crm-delete') {
        if (!safe(m.key)) throw Error('客户编号无效');
        if (Object.hasOwn(all,m.key) && !equal(importContact(m.key,all[m.key],true),contact(m.base))) throw Error('客户资料已更新，请重新确认删除');
        // Keep the latest deleted contact available for recovery, without removing other contacts.
        if (Object.hasOwn(all,m.key)) { const entry={key:m.key,value:all[m.key],at:Date.now()}; update['bt:crm:last-deleted']=entry; update[CRM_TRASH]=pushTrash(readTrash(state),{...entry,reason:'deleted'}); }
        delete all[m.key];
      } else {
        if (!object(m.data) || !['merge','replace'].includes(m.mode)) throw Error('导入格式错误');
        if (m.mode === 'replace') {
          // 面板下载备份与提交替换是两个请求，不能覆盖备份之后新保存的跟进。
          // 资料包在同一快照内暂存撤销点和替换内容，由外层一次提交。
          if (storage===area && !equal(m.backup,crmRevision ?? all))
            throw Error('客户资料在备份后已变化，请重新核对后导入');
          update['bt:crm:before-replace']={data:state[CRM]||{},at:Date.now()};
          for (const k of Object.keys(all)) delete all[k];
        }
        for (const [k,v] of Object.entries(m.data)) {
          const clean=importContact(k,v);
          all[k]=m.mode==='merge' && Object.hasOwn(all,k)?mergeContact(importContact(k,all[k],true),clean):clean;
        }
      }
      update[CRM]=all; await save(update);return {value:all,contact:m.key?all[m.key]:undefined};
    }
