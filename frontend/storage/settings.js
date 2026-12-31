function mergeById(live, base, next) {
  const list = v => v === undefined ? [] : v;
  const ok = v => v === undefined || (Array.isArray(v) && v.every(r => object(r) && r.id != null));
  if (!ok(live) || !ok(base) || !ok(next)) return { done: false };
  const before = new Map(list(base).map(r => [r.id, r])), after = new Map(list(next).map(r => [r.id, r]));
  const out = new Map(list(live).map(r => [r.id, r]));
  for (const id of before.keys()) if (!after.has(id)) out.delete(id);
  for (const [id, r] of after) if (!equal(r, before.get(id)) || !out.has(id) && !before.has(id)) out.set(id, r);
  const order = [...list(next).map(r => r.id).filter(id => out.has(id)), ...[...out.keys()].filter(id => !after.has(id))];
  return { done: true, value: order.map(id => copy(out.get(id))) };
}
function patchSettings(current, base, next) {
  const out = object(current) ? copy(current) : {};
  for (const k of new Set([...Object.keys(base||{}),...Object.keys(next||{})])) {
    if (!safe(k)) throw Error('无效设置字段');
    if (equal(base?.[k],next?.[k])) continue;
    if (object(base?.[k]) && object(next?.[k])) {out[k]=patchSettings(out[k],base[k],next[k]);continue;}
    if (!equal(out[k],base?.[k]) && !equal(out[k],next?.[k])) {const m=mergeById(out[k],base?.[k],next?.[k]);if(m.done){out[k]=m.value;continue;}}
    if (next?.[k] === undefined) delete out[k];else out[k]=copy(next[k]);
  }
  return out;
}
