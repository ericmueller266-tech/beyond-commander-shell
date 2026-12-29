'use strict';

// The options are created on the first open. Leave the pane closed so the
// following editor gestures use the same width and focus as an ordinary chat.
module.exports = async function preparePane(page) {
  const trigger = page.locator('#bt-rail [data-bt-action=translate]');
  await trigger.waitFor({state:'visible'});
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  await page.locator('#ct-bar').waitFor({state:'visible'});
  await trigger.click();
  await page.locator('#bt-dock').waitFor({state:'hidden'});
};
