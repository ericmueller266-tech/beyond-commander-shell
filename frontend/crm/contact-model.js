function createContactModel(FIELDS){
    const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
    const str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));

    // 旧记录按 bt-store.js 与宿主的规则派生编号。时间缺失和正文首尾空格不能改变编辑基线。
    function normalizeRecord(r) {
        if (!isObj(r) || typeof r.content !== 'string' || !r.content.trim()) return null;
        const content = r.content;
        const time = Number.isFinite(r.time) ? r.time : 0;
        const rec = { time, content, id: String(r.id || `${time}:${content.length}:${content.slice(0, 24)}`) };
        if (Number.isFinite(r.editedAt)) rec.editedAt = r.editedAt;
        return rec;
    }

    function normalizeContact(c) {
        const src = isObj(c) ? c : {};
        const out = { records: [] };
        for (const k of FIELDS) out[k] = str(src[k]);
        const seen = new Set();
        out.records = (Array.isArray(src.records) ? src.records : [])
            .map(normalizeRecord)
            .filter(r => r && !seen.has(r.id) && seen.add(r.id))
            .sort((a, b) => b.time - a.time);
        return out;
    }
    return {isObj,str,normalizeContact};
}
