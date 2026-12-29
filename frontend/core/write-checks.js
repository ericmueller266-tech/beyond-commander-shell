function createWriteChecks({sleep,same}) {
    async function verifyWritten(el, target, check = () => {}, confirmCommit, pendingDelay=0) {
        // A fresh plain draft can start the model round-trip while the editor
        // settles. Keep the full stability window, plus the independent host
        // write and final dispatch checks. A late model gets the normal retry.
        const early = target && confirmCommit && same(el,target);
        if (early) check();
        for (const delay of [80, 160, 240]) {
            const [,proved] = await Promise.all([sleep(delay),early && delay===80 && confirmCommit()]);
            check();
            if (!same(el, target)) throw Error('输入内容已变化，已停止继续回填，请核对草稿');
            if (proved) return true;
            // Never shorten a delete or an unconfirmed write. The safe
            // composer also requires a fresh model read at final dispatch.
            if (confirmCommit) {
                const committed = await confirmCommit();
                check();
                if (!same(el,target)) throw Error('输入内容已变化，已停止继续回填，请核对草稿');
                if (committed) return true;
                // If the model cannot prove the paste, restore its full settling
                // window before falling back to ordinary repeated DOM checks.
                if (pendingDelay) {
                    await sleep(pendingDelay); check();
                    if (!same(el,target)) throw Error('输入内容已变化，已停止继续回填，请核对草稿');
                }
                confirmCommit = null;
            }
        }
        return true;
    }
    async function waitForPaste(el,target,check,sitePasted,confirmCommit) {
        // Only fresh, unquoted plain drafts supply confirmCommit. A synchronous
        // paste needs no polling before its stability and model checks begin.
        if (sitePasted && confirmCommit && same(el,target)) {
            check();
            return verifyWritten(el,target,check,confirmCommit,60);
        }
        for (const delay of sitePasted ? [60,120,200,300,400] : [120]) {
            await sleep(delay); check();
            if (same(el,target)) return verifyWritten(el,target,check,confirmCommit);
        }
        return false;
    }
    return {verifyWritten,waitForPaste};
}
