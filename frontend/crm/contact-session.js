// A write belongs to the supplied session, even if another contact owns
// the panel when the promise resolves. reportStatus reads only the visible session.
function createContactEdits({mutateContact,reportStatus,str}){
    const timers=new WeakMap();
    function cancelSave(s){
        clearTimeout(timers.get(s));
        timers.delete(s);
    }
    function scheduleSave(s){
        cancelSave(s);
        timers.set(s,setTimeout(()=>{
            timers.delete(s);
            void saveSession(s);
        },700));
    }
    async function saveSession(s) {
        if(!s)return true;
        while(s.saving){if(!await s.saving)return false;}
        if(!s.dirty)return true;
        cancelSave(s);
        const values=Object.fromEntries([...s.dirtyFields].map(k=>[k,str(s.contact[k]).trim()]));
        s.saveError='';
        s.saving=(async()=>{
            const updated=await mutateContact(s.key,c=>{for(const [k,v] of Object.entries(values))c[k]=v;},s.base);
            if(!updated){s.saveError='请点“立即保存”重试；也可先导出资料／草稿';return false;}
            // 只确认本次写入，后台回执中未展示的其他修改不能成为新的编辑基线。
            const base={...s.base};
            for(const [k,v] of Object.entries(values)){
                if(updated[k]!==v){s.saveError='其他页面已修改同一字段，请重新载入后合并';continue;}
                base[k]=v;
                if(str(s.contact[k]).trim()===v)s.dirtyFields.delete(k);
            }
            s.base=base;
            s.dirty=!!s.dirtyFields.size;return !s.saveError;
        })();
        reportStatus();const ok=await s.saving;s.saving=null;reportStatus();
        // An edit made during the write may already have scheduled its save.
        if(ok && s.dirty && !timers.has(s))scheduleSave(s);
        return ok;
    }
    function rememberRecord(s,updated,id){
        // 其他记录可能还在编辑，保留旧版本用于存储层冲突检测。
        const records=s.base.records.filter(r=>r.id!==id);
        const row=updated.records.find(r=>r.id===id);
        if(row)records.push(row);
        records.sort((a,b)=>b.time-a.time);
        s.base={...s.base,records};
        s.contact.records=records;
    }
    function touchField(s,key){
        s.dirtyFields.add(key);s.dirty=true;s.saveError='';
        reportStatus();scheduleSave(s);
    }
    return {saveSession,touchField,rememberRecord,cancelSave};
}
