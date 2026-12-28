// 首页「电脑排查」：入口和 Chrome / Signal 那排状态并列；没有密钥时只给提示；
// 收集 → 先给用户看报告 → 发给 AI → 显示结论（去掉 Markdown 符号）→ 追问带上前面的对话；出错可以重试；取消就不发送。
// 用真的 ui/index.html + app.js，假的主进程接口。用法：node tests/e2e/ai-scan.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const UI = path.resolve(process.argv[2]);

async function open(browser, channels, answers) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  page.setDefaultTimeout(6000);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(([channels, answers]) => {
    const S = {
      engines: { chrome: true, ads: true, signal: true, hy: {} }, workspaces: [], external: [], adsAll: [], bitAll: [], groups: [],
      sidebarOrder: [], theme: 'light', layoutEpoch: 1, profilesRoot: 'D:\\profiles', activeId: null, hasKey: false, embedding: true,
    };
    window.__asks = []; window.__collects = 0;
    const impl = {
      state: async () => S,
      aiScanChannels: async () => channels,
      aiScanCollect: async () => { window.__collects++; await new Promise(r => setTimeout(r, 150)); return { ok: true, report: '## 系统\n系统：Windows 11\n\n## 连接外网的程序\nevil | C:\\ProgramData\\x\\svch0st.exe | 未签名 | 1.2.3.4:443' }; },
      aiScanAsk: async (id, model, messages) => {
        window.__asks.push({ id, model, messages: JSON.parse(JSON.stringify(messages)) });
        const next = answers.shift();
        if (next?.deferred) await new Promise(resolve => window.finishQuestion = resolve);
        await new Promise(r => setTimeout(r, 100));
        return next;
      },
    };
    window.bt = new Proxy({}, { get: (_, k) => k === 'then' ? undefined : k === 'on' ? () => {} : impl[k] || (() => Promise.resolve(null)) });
  }, [channels, answers]);
  await page.goto('file://' + path.join(UI, 'index.html'));
  await page.evaluate(() => document.querySelector('.splash')?.remove());
  return { page, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BEYOND_TEST_BROWSER || undefined, headless: true });
  try {
    // 1. 没有密钥：入口在首页那排状态里，点开只有提示，不收集
    {
      const { page, errors } = await open(browser, [], []);
      const chip = page.locator('#engines').getByRole('button', { name: '电脑排查' });
      await chip.waitFor();
      assert.equal(await page.locator('#engines > *').last().textContent(), '电脑排查');
      await chip.click();
      await page.getByText('还没找到可用的 AI 密钥').waitFor();
      await page.getByRole('button', { name: '关闭' }).click();
      assert.equal(await page.evaluate(() => window.__collects), 0);
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS entry sits with the home status row; without a key it only explains');
    }
    // 2. 完整流程：选密钥 / 改模型 → 收集 → 预览 → 发送 → 结论 → 追问；第一次追问失败后重试
    {
      const channels = [{ id: 'k1', label: 'DeepSeek · 常用 · •••• abcd', model: 'deepseek-v4-pro' }, { id: 'k2', label: 'Claude (Anthropic) · 密钥 · •••• wxyz', model: 'claude-sonnet-4-5' }];
      const answers = [
        { ok: true, text: '**结论**：有可疑项\n## 可疑项\n- C:\\ProgramData\\x\\svch0st.exe 冒充系统文件' },
        { ok: false, error: 'AI 服务暂时出错（HTTP 500）' },
        { ok: true, text: '这是一个伪装成 svchost 的程序。' },
        { ok: false, deferred: true, error: '请求超时' },
        { ok: true, text: '重试成功。' },
      ];
      const { page, errors } = await open(browser, channels, answers);
      await page.evaluate(() => {
        const timer = window.setTimeout;
        window.setTimeout = function(fn, ms, ...args) {
          if (ms === 0 && typeof fn === 'function' && fn.toString().includes('modalBody')) {
            window.resumeModalFocus = () => { window.setTimeout = timer; fn(...args); };
            return 0;
          }
          return timer.call(window, fn, ms, ...args);
        };
      });
      await page.locator('#engines').getByRole('button', { name: '电脑排查' }).click();
      await page.getByLabel('用哪个 AI').selectOption('k2');
      assert.equal(await page.getByLabel('模型').inputValue(), 'claude-sonnet-4-5');
      await page.getByLabel('模型').fill('claude-opus-4-1');
      await page.getByLabel('补充说明').fill('最近装过一个翻译软件');
      await page.evaluate(() => window.resumeModalFocus());
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), '补充说明');
      await page.getByRole('button', { name: '开始收集' }).click();
      await page.getByRole('button', { name: '发送给 AI' }).waitFor();
      assert.match(await page.getByLabel('排查报告').inputValue(), /svch0st\.exe/);
      assert.equal(await page.evaluate(() => window.__asks.length), 0, 'nothing is sent before the user confirms');
      await page.getByRole('button', { name: '发送给 AI' }).click();
      await page.getByText('C:\\ProgramData\\x\\svch0st.exe 冒充系统文件').waitFor();
      const shown = await page.locator('.ai-scan-msg.ai .ai-scan-text').first().textContent();
      assert.ok(!shown.includes('**') && !shown.includes('##'), 'markdown symbols are removed: ' + shown);
      assert.ok(!(await page.locator('.ai-scan-log').textContent()).includes('null'), 'no stray null in the conversation');
      const first = await page.evaluate(() => window.__asks[0]);
      assert.equal(first.id, 'k2'); assert.equal(first.model, 'claude-opus-4-1');
      assert.equal(first.messages.length, 1);
      assert.match(first.messages[0].content, /最近装过一个翻译软件/);
      assert.match(first.messages[0].content, /<报告 [^>]*>\n## 系统/);
      await page.getByLabel('追问').fill('svch0st 是什么？');
      await page.getByRole('button', { name: '追问' }).click();
      await page.getByText('AI 服务暂时出错（HTTP 500）').waitFor();
      assert.equal(await page.getByLabel('追问').inputValue(), 'svch0st 是什么？', 'a failed question goes back into the box');
      await page.getByRole('button', { name: '追问' }).click();
      await page.getByText('这是一个伪装成 svchost 的程序。').waitFor();
      const last = await page.evaluate(() => window.__asks.at(-1));
      assert.deepEqual(last.messages.map(m => m.role), ['user', 'assistant', 'user']);
      assert.equal(last.messages[2].content, 'svch0st 是什么？');
      assert.equal(await page.locator('.ai-scan-error').textContent(), '');
      const input = page.getByLabel('追问');
      await input.fill('上一个问题');
      await input.press('Control+Enter');
      await page.waitForFunction(() => !!window.finishQuestion);
      await input.fill('等待中输入的新问题');
      await page.evaluate(() => window.finishQuestion());
      await page.locator('.ai-scan-error').filter({ hasText: '请求超时' }).waitFor();
      assert.equal(await input.inputValue(), '等待中输入的新问题', 'failed follow-up preserves newer input');
      await page.getByRole('button', { name: '重试', exact: true }).click();
      await page.getByText('重试成功。').waitFor();
      assert.equal(await input.inputValue(), '等待中输入的新问题');
      assert.deepEqual(await page.evaluate(() => window.__asks.at(-1).messages), await page.evaluate(() => window.__asks.at(-2).messages));
      await page.getByRole('button', { name: '关闭' }).click();
      await page.locator('#modalRoot').waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS collect, preview before sending, answer without markdown, follow-up and retry');
    }
    // 3. 预览时取消：不发送；收集中取消：之后收集完成也不会弹出或关掉别的窗口
    {
      const { page, errors } = await open(browser, [{ id: 'k1', label: 'OpenAI · 密钥 · •••• 1234', model: 'gpt-4.1' }], []);
      const chip = page.locator('#engines').getByRole('button', { name: '电脑排查' });
      await chip.click(); await page.getByRole('button', { name: '开始收集' }).click();
      await page.getByRole('button', { name: '发送给 AI' }).waitFor();
      await page.getByRole('button', { name: '取消' }).click();
      await page.locator('#modalRoot').waitFor({ state: 'hidden' });
      await chip.click(); await page.getByRole('button', { name: '开始收集' }).click();
      await page.getByRole('button', { name: '取消' }).click();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('#modalRoot').isHidden(), true);
      assert.equal(await page.evaluate(() => window.__asks.length), 0);
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS cancelling before sending sends nothing');
    }
    // 4. 模型名称空着：不收集
    {
      const { page } = await open(browser, [{ id: 'k1', label: 'OpenAI · 密钥 · •••• 1234', model: 'gpt-4.1' }], []);
      await page.locator('#engines').getByRole('button', { name: '电脑排查' }).click();
      await page.getByLabel('模型').fill('');
      await page.getByRole('button', { name: '开始收集' }).click();
      await page.waitForTimeout(300);
      assert.equal(await page.evaluate(() => window.__collects), 0);
      await page.close();
      console.log('PASS an empty model name stops before collecting');
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
