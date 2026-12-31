    if (m.op === 'crm-wa-alias') {
      const {lid,phone}=m, key='bt:wa-lid-alias';
      if (origin!=='https://web.whatsapp.com' || typeof lid!=='string' || typeof phone!=='string' ||
          !/^\d{5,40}@lid$/.test(lid) || !/^\d{5,40}@c\.us$/.test(phone)) throw Error('联系人编号无效');
      // 多个页面的队列互相独立。只有版本确实变化才能基于新快照重试，已有绑定绝不改写。
      let snapshot=await readCrm(storage,key);
      for (let retry=0;;retry++) {
        const aliases=snapshot.state[key];
        if (aliases!==undefined && !object(aliases)) throw Error('联系人编号表损坏');
        if (aliases && Object.hasOwn(aliases,lid)) {
          if (aliases[lid]!==phone) throw Error('联系人编号冲突');
          return {};
        }
        try { await snapshot.save({[key]:{...aliases,[lid]:phone}}); return {}; }
        catch (error) {
          if (!snapshot.crmRevision || retry>=3) throw error;
          const fresh=await readCrm(storage,key);
          if (!fresh.crmRevision || fresh.crmRevision===snapshot.crmRevision) throw error;
          snapshot=fresh;
        }
      }
    }
