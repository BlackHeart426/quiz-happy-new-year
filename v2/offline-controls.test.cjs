const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

test('Офлайн кнопки стоят в два столбца справа от счёта, громкость доступна на обложке и табло', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.goto(pathToFileURL(join(__dirname, '..', 'index.html')).href);
  async function checkVolume(width) {
    await page.locator('[data-tid="music"]').hover();
    const volume = await page.locator('[data-tid="music-volume"]').boundingBox();
    assert(volume.x >= 0 && volume.x + volume.width <= width);
  }

  const sizes = [[1440, 900], [375, 667], [320, 568]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await checkVolume(width);
  }
  await page.locator('[data-tid="board"]').click();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    const scores = await page.locator('#players').boundingBox();
    const controls = await page.locator('.scene-controls').boundingBox();
    const buttons = await page.locator('.scene-controls button').evaluateAll(elements =>
      elements.map(element => element.getBoundingClientRect().toJSON()));
    assert.equal(buttons.length, 6);
    assert(buttons[0].left >= scores.x + scores.width);
    assert(buttons[1].left >= buttons[0].right);
    for (const [index, button] of buttons.entries()) {
      assert.equal(button.left, buttons[index % 2].left);
      assert.equal(button.top, buttons[index - index % 2].top);
      if (index >= 2) assert(button.top >= buttons[index - 2].bottom);
      assert(button.right <= width && button.bottom <= height);
      assert(button.bottom <= controls.y + controls.height);
    }
    await checkVolume(width);
  }
});
