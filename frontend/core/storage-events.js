// Storage updates can contain the whole customer database or message cache.
// Select before copying, but never give one listener another listener's object.
const onChanged = events();
const filters = new WeakMap();
onChanged.addKeyListener = (keys, listener) => {
    filters.set(listener, [...new Set(keys)]);
    onChanged.addListener(listener);
};
onChanged.removeListener = listener => {
    filters.delete(listener);
    return onChanged.list.delete(listener);
};
function fire(changes, area) {
    let ok = true;
    const snapshot = Array.from(onChanged.list, fn => [fn, filters.get(fn)]);
    for (const [listener, keys] of snapshot) {
        try {
            let batch = changes;
            if (keys) {
                const present = keys.filter(k => Object.hasOwn(changes, k));
                if (!present.length) continue;
                batch = Object.fromEntries(present.map(k => [k, changes[k]]));
            }
            listener(clone(batch), area);
        } catch (e) {
            ok = false;
            console.error('[bt] storage listener', e);
        }
    }
// #target web desktop
    return ok;
// #endtarget
}
