const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

test('На сенсорном экране карандаш виден сразу, Enter сохраняет счёт, Esc и отмена оставляют его прежним', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, hasTouch: true, viewport: { width: 320, height: 568 } });
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(join(__dirname, '..', 'index.html')).href);
  await page.locator('[data-tid="board"]').tap();
  const edit = page.getByRole('button', { name: 'Лиса, изменить счёт' });
  const input = page.getByLabel('Счёт · Лиса', { exact: true }).and(page.locator('input'));
  assert.equal(await edit.evaluate(el => getComputedStyle(el).opacity), '1');
  await edit.tap();
  assert.equal(await input.inputValue(), '0');
  await input.fill('');
  await input.press('Enter');
  assert(await input.isVisible());
  await input.fill('175');
  await input.press('Enter');
  await page.reload();
  await edit.tap();
  assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '175');
  await input.fill('42');
  await input.press('Escape');
  await edit.tap();
  assert.equal(await input.inputValue(), '175');
  await input.fill('0');
  await page.getByRole('button', { name: 'Отмена' }).tap();
  assert.equal(await page.locator('.score-number').first().textContent(), '175');
});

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
