  // 注入时不同页面各有一条写入队列，只有宿主能在提交前核对整表是否仍是读取时的版本。
  // 兼容扩展由单个后台串行写入。资料包的暂存操作复用外层快照，不能再次读盘。
  async function readCrm(storage, keys) {
    const host=globalThis.__btRuntime?.host;
    if (host && storage===area) {
      const reply=await host('storage.get',{all:keys===null,keys:keys===null?[]:[].concat(keys),withCrmRevision:true});
      if (!object(reply)) throw Error('未能读取客户资料');
      if (Object.hasOwn(reply,'crmRevision')) {
        const {snapshot,crmRevision}=reply;
        if (!object(snapshot) || typeof crmRevision!=='string' || !crmRevision) throw Error('客户资料版本无效');
        // 撤销点和多余设置随恢复内容一并提交，不能在等待回执后删除其他页面刚新建的条目。
        return {state:snapshot,crmRevision,save:(items,remove)=>host('storage.set',{items,crmRevision,remove})};
      }
      // 旧版宿主直接返回条目。
      return {state:reply,save:saveLegacy};
    }
    return {state:await storage.get(keys),save:saveLegacy};
    async function saveLegacy(items,remove) {
      await storage.set(items);
      // 兼容扩展只有分开的写入和删除接口。先恢复内容，清理失败时撤销点仍可重试。
      if (remove?.length) await storage.remove(remove);
    }
  }
