    function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||Error('本机存储不可用'));});}
    async function tx(mode,fn){
      const d=await db();
      try{
        return await new Promise((resolve,reject)=>{
          const t=d.transaction(STORE,mode),req=fn(t.objectStore(STORE));
          t.oncomplete=()=>resolve(req?.result);
          // 请求错误会先于事务的 abort 事件冒泡，此时 t.error 可能仍为空。
          t.onerror=e=>reject(e.target.error||t.error||Error('本机存储不可用'));
          t.onabort=()=>reject(t.error||new DOMException('本机存储操作已中断','AbortError'));
        });
      }finally{d.close();}
    }
    const put=(id,blob)=>tx('readwrite',s=>s.put(blob,id)), get=id=>tx('readonly',s=>s.get(id));
    // 清理旧视频与写入下一份预览可能交错，不能依据上次保存时的编号删除新文件。
    const previews=new Set();
    async function release(ids,prune=false){
      for(const id of ids)previews.delete(id);
      if(!prune&&!ids.size)return;
      try{
        await tx('readwrite',store=>{
          const remove=keys=>{
            for(const id of keys)if(id!==saved.wallVideo&&!previews.has(id))store.delete(id);
          };
          if(!prune){remove(ids);return;}
          const request=store.getAllKeys();
          request.onsuccess=()=>remove(request.result);
        });
      }catch{status('旧壁纸未能清理，请检查本机存储空间。','warn');}
    }
