'use strict';
const assert = require('node:assert/strict');

// A timer belongs to the conversation. Translation, a blocked attempt or a
// native clear cannot count as approval, even without an outgoing bubble.
async function checkClock(page, ui, label, method, expected) {
  const trigger = page.locator('#bt-rail [data-bt-action="replyClock"]');
  const clock = page.locator('#bt-reply-clock');
  const running = () => trigger.getAttribute('aria-pressed');
  const sent = () => page.evaluate(() => window.sent);
  await trigger.click();
  await clock.getByText('开始', {exact:true}).click();
  assert.equal(await running(), 'true', label);
  await ui.fill('field', '测试');
  await page.keyboard.press('Enter');
  await ui.until(s => !s.field.busy && s.field.value === 'Hello');
  assert.equal(await running(), 'true', label+' waiting for approval');
  assert.deepEqual(await sent(), [], label);
  if (method === 'enter') await page.keyboard.press('Enter');
  else await ui.click('send');
  await ui.until(s => !s.field.busy && s.field.value === '');
  assert.deepEqual(await sent(), [expected], label+' one verified submit');
  assert.equal(await running(), 'false', label+' stopped on approved '+method);
  assert.equal(await clock.isVisible(), false, label);
  console.log('PASS reply timer', label, method);
}
module.exports = checkClock;
