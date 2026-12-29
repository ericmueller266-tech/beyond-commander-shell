// 首页「AI 密钥」：入口在状态那排；第一次打开先收集各分身里填过的；添加、修改（不回显密钥）、删除；
// 电脑排查没有密钥时可以直接去添加。用法：node tests/e2e/ai-keys.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('node:path'), assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(6000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      const S = { engines: { chrome: true, hy: {} }, workspaces: [], external: [], adsAll: [], bitAll: [], groups: [], sidebarOrder: [], theme: 'light', layoutEpoch: 1, profilesRoot: 'D:\\p', activeId: null, embedding: true };
      window.__keys = []; window.__saves = []; window.__imports = 0;
      const mask = k => '•••• ' + k.slice(-4);
      window.charges=[];
      const impl = {
        aiModels:async input=>(input.checkSaved&&(window.keyCheck=input),input.provider)==='deepseek'?{models:['test-text','deepseek-v4-pro']}:{error:'模拟服务离线'},
        aiBalance:async id=>{window.charges.push(id);return window.charges.length===1?{text:'账户余额 0 CNY'}:{error:'查询超时'};},
        state: async () => S,
        aiKeys: async () => window.__keys.map(k => ({ id: k.id, provider: k.provider, name: k.name, model: k.model, baseUrl: k.baseUrl, apiFormat: k.apiFormat, mask: mask(k.key) })),
        aiKeysImport: async () => { window.__imports++; return { ok: true, added: 0 }; },
        aiKeySave: async r => {
          window.__saves.push(JSON.parse(JSON.stringify(r)));
          const existing=window.__keys.find(x=>x.id===r.id);
          if (existing?.provider==='custom' && !r.key && new URL(existing.baseUrl).origin!==new URL(r.baseUrl).origin)
            return {ok:false,error:'更换服务、域名或端口后，请重新填写 API Key'};
          if (r.id) { Object.assign(existing, { name: r.name, model: r.model, baseUrl:r.baseUrl }, r.key ? { key: r.key } : {}); return { ok: true, id: r.id }; }
          const k = { ...r, id: 'commander-' + window.__keys.length }; window.__keys.push(k); return { ok: true, id: k.id };
        },
        aiKeyRemove: async id => { window.__keys = window.__keys.filter(k => k.id !== id); return true; },
        aiScanChannels: async () => [],
      };
      window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
    });
    await page.goto('file://' + path.join(UI, 'index.html'));
    await page.evaluate(() => document.querySelector('.splash')?.remove());
    const chip = page.locator('#engines').getByRole('button', { name: /AI 密钥/ });
    await chip.waitFor();
    assert.match(await chip.textContent(), /未填写/);
    async function checkStatusRow(){
      const styles=await page.evaluate(()=>{
        const root=document.documentElement,old=root.getAttribute('data-wallpaper');
        root.setAttribute('data-wallpaper','image');
        const result=[...document.querySelectorAll('#engines>.engine')].map(n=>{
          const s=getComputedStyle(n);
          return [n.textContent,s.backgroundColor,s.boxShadow,s.borderTopColor,s.paddingLeft,s.backdropFilter];
        });
        if(old===null)root.removeAttribute('data-wallpaper');else root.setAttribute('data-wallpaper',old);
        return result;
      });
      assert.ok(styles.some(([name])=>name.includes('腾讯混元')));
      for(const [name,...style] of styles)assert.deepEqual(style,['rgba(0, 0, 0, 0)','none','rgba(0, 0, 0, 0)','6px','none'],name);
    }
    await checkStatusRow();
    await page.evaluate(()=>{window.__keys=[{id:'test',key:'mock-key'}];window.dispatchEvent(new Event('focus'));});
    await page.locator('#engines .ai-keys-chip.ok').waitFor();
    assert.doesNotMatch(await chip.textContent(),/未填写/);
    await checkStatusRow();
    await page.evaluate(()=>{window.__keys=[];window.dispatchEvent(new Event('focus'));});
    await chip.getByText('未填写').waitFor();
    await page.evaluate(()=>document.querySelector('#home').dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
    assert.equal(await page.locator('[data-bt-auto-title]').count(),0);
    const names = await page.locator('#engines > *').allTextContents();
    assert.ok(names.findIndex(t => /AI 密钥/.test(t)) === names.findIndex(t => /电脑排查/.test(t)) - 1, 'AI keys sit right before the computer check');
    // 添加
    await chip.click();
    await page.getByText('还没有填写 AI 密钥。').waitFor();
    assert.equal(await page.evaluate(() => window.__imports), 1, 'first open collects keys from the environments');
    await page.getByRole('button', { name: '添加密钥' }).click();
    await page.getByLabel('AI 服务').selectOption('deepseek');
    await page.getByRole('textbox', { name: 'API Key' }).fill('sk-test-abcd1234');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByText('已保存，所有分身马上就能用。').waitFor();
    await page.getByText('•••• 1234').waitFor();
    assert.equal(await page.locator('#modalBody').textContent().then(t => t.includes('sk-test')), false, 'the key itself is never shown');
    assert.deepEqual(await page.evaluate(()=>window.charges),[]);
    const refresh=page.getByRole('button',{name:'刷新额度'});
    await refresh.click();
    await page.getByText('账户余额 0 CNY',{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.charges),['commander-0']);
    await refresh.click();
    await page.getByText('查询超时').waitFor();
    await page.getByText(/上次成功 · 账户余额 0 CNY/).waitFor();
    await page.getByRole('button',{name:'检测密钥'}).click();
    await page.locator('.ai-check').filter({hasText:'模型列表可用'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>Object.keys(window.keyCheck).sort()),['checkSaved','id','provider']);
    // 修改：不填密钥 = 不改
    await page.getByRole('button', { name: '修改' }).click();
    assert.equal(await page.getByRole('textbox', { name: 'API Key' }).inputValue(), '');
    const models=page.getByRole('combobox',{name:'模型',exact:true});
    await models.selectOption('deepseek-flash');
    await page.getByRole('button',{name:'刷新模型'}).click();
    await page.getByText(/服务商返回 2 个/).waitFor();
    assert.equal(await models.inputValue(),'deepseek-flash');
    await models.selectOption('test-text');
    await models.selectOption('@manual');
    const manual=page.getByLabel('手动输入模型 ID',{exact:true});
    assert.equal(await manual.inputValue(),'test-text');
    await manual.fill('deepseek-v4-pro');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await page.getByText(/模型 deepseek-v4-pro/).waitFor();
    await page.getByText('尚未查询额度').waitFor();
    const edit = await page.evaluate(() => window.__saves.at(-1));
    assert.equal(edit.key, ''); assert.equal(edit.id, 'commander-0');
    // 自定义接口要填地址
    await page.getByRole('button', { name: '添加密钥' }).click();
    await models.selectOption('deepseek-flash');
    await page.getByLabel('AI 服务').selectOption('custom');
    assert.equal(await models.isVisible(),false);
    assert.equal(await page.getByLabel('模型 ID（必填）').inputValue(),'');
    await page.getByRole('textbox', { name: /接口地址/ }).waitFor();
    await page.getByText('额度查询（可选）').click();
    await page.getByLabel('查询路径').fill('/user/balance');
    await page.getByLabel('剩余额度字段').fill('data.remaining');
    await page.getByLabel('额度单位').fill('USD');
    assert.ok(await page.locator('.modal').evaluate(m=>m.scrollWidth<=m.clientWidth));
    await page.getByRole('button', { name: '取消' }).click();
    // 删除
    await page.getByRole('button', { name: '删除' }).click();
    await page.getByRole('button', { name: '删除', exact: true }).last().click();
    await page.getByText('已删除。').waitFor();
    await page.getByText('还没有填写 AI 密钥。').waitFor();
    await page.getByRole('button', { name: '关闭' }).click();
    // 电脑排查没有密钥：可以直接去添加
    await page.locator('#engines').getByRole('button', { name: '电脑排查' }).click();
    await page.getByRole('button', { name: '去添加' }).click();
    await page.getByRole('heading', { name: 'AI 密钥' }).waitFor();
    await page.getByRole('button',{name:'添加密钥'}).click();
    await page.getByLabel('AI 服务').selectOption('deepl');
    await page.getByRole('textbox',{name:'API Key'}).fill('demo:fx');
    assert.equal(await models.isVisible(),false);
    assert.equal(await page.getByLabel('手动输入模型 ID').isVisible(),false);
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.waitForFunction(()=>window.__saves.at(-1)?.provider==='deepl');
    const d=await page.evaluate(()=>window.__saves.at(-1));
    assert.deepEqual([d.name,d.key,d.model],['DeepL','demo:fx','']);
    await page.getByText('已保存，所有分身马上就能用。').waitFor();
    await page.getByRole('button',{name:'关闭',exact:true}).click();
    await page.evaluate(()=>{window.__keys=[{id:'fixture',name:'接口',provider:'custom',apiFormat:'chat',
      baseUrl:'https://one.invalid/v1',model:'m',key:'fixture-only'}];});
    await chip.click();
    await page.getByRole('button',{name:'修改'}).click();
    const secret=page.getByRole('textbox',{name:'API Key'});
    assert.match(await secret.getAttribute('placeholder'),/域名或端口/);
    const endpoint=page.getByRole('textbox',{name:/接口地址/});
    await endpoint.fill('https://two.invalid/v1');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText(/请重新填写 API Key/).waitFor();
    assert.equal(await endpoint.inputValue(),'https://two.invalid/v1');
    assert.equal(await secret.inputValue(),'');
    await secret.fill('fixture-new');
    await page.getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText('已保存，所有分身马上就能用。').waitFor();
    assert.equal(await page.evaluate(()=>window.__saves.at(-1).key),'fixture-new');
    assert.equal(await page.evaluate(()=>window.__keys[0].baseUrl),'https://two.invalid/v1');
    assert.deepEqual(errors, []);
    console.log('PASS AI keys: entry, import, add, edit without showing the key, delete, and the computer check shortcut');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
