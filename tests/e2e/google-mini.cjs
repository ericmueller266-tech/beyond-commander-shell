const assert=require('node:assert/strict');

// The host owns one independent window. Record only the command and the state
// that it publishes to every rail, as a native title-bar close would do.
module.exports=async function checkGoogleMini(page,hooks){
    const rail=page.locator('#bt-rail');
    const google=rail.locator('[data-bt-action=googleTranslate]');
    const settings=rail.locator('[data-bt-action=translate]');
    const clickSettings=()=>settings.click();
    const calls=[];
    hooks.googleTranslate=async payload=>{
        calls.push(payload);
        const open=calls.length%2===1;
        await google.evaluate((b,on)=>{
            document.documentElement.toggleAttribute('data-bt-google-open',on);
            b.setAttribute('aria-pressed',String(on));
        },open);
        return open;
    };
    try{
        assert.equal(await google.locator('svg').getAttribute('stroke'),'currentColor');
        assert.equal(await google.locator('svg').getAttribute('stroke-width'),await settings.locator('svg').getAttribute('stroke-width'));
        await google.evaluate(b=>b.click());
        await google.locator('svg').click();
        await page.waitForSelector('#bt-rail [data-bt-action=googleTranslate][aria-pressed=true]',{timeout:3000});
        await clickSettings();
        await page.locator('#bt-dock').waitFor({state:'visible'});
        assert.equal(await google.getAttribute('aria-pressed'),'true');
        await clickSettings();
        await page.locator('#bt-dock').waitFor({state:'hidden'});
        await rail.locator('[data-bt-action=more]').click();
        await page.keyboard.press('Escape');
        assert.equal(await google.getAttribute('aria-pressed'),'true');
        await google.click();
        await page.waitForSelector('#bt-rail [data-bt-action=googleTranslate][aria-pressed=false]',{timeout:3000});
        assert.deepEqual(calls,[{},{}]);
        assert.equal(page.context().pages().filter(p=>p.url().startsWith('https://translate.google.com')).length,0);
        console.log('PASS Google mini trusted toggle, independent dock, no conversation payload');
    }finally{delete hooks.googleTranslate;}
};
