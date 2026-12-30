const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

test('Перезапуск из настроек возвращает локальную игру на стартовый экран', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(join(__dirname, '..', 'index.html')).href);
  const click = id => page.locator(`[data-tid="${id}"]`).click();
  const count = page.getByRole('combobox', { name: 'Количество участников' });
  await count.selectOption('3');
  await click('board');
  await click('card-0-0');
  await click('reveal');
  await click('show-answers');
  await page.locator('[data-tid="mark"]').first().click();
  await click('review-board');
  await click('settings');
  page.once('dialog', dialog => dialog.dismiss());
  await click('settings-restart');
  assert.equal(await page.locator('.score-number').first().textContent(), '100');
  page.once('dialog', dialog => dialog.accept());
  await click('settings-restart');
  assert(await page.getByRole('combobox', { name: 'Пак для игры' }).isVisible());
  assert.equal(await count.inputValue(), '3');
  await page.reload();
  assert.equal(await count.inputValue(), '3');
  await click('board');
  assert.deepEqual(await page.locator('.score-number').allTextContents(), ['0', '0', '0']);
  assert.equal(await page.locator('.price.played').count(), 0);
});

test('Офлайн выбранные участники сразу видны на обложке и сохраняются до итогов', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.goto(pathToFileURL(join(__dirname, '..', 'index.html')).href);
  const count = page.getByRole('combobox', { name: 'Количество участников' });
  const roster = page.getByRole('list', { name: 'Участники игры' });
  const click = id => page.locator(`[data-tid="${id}"]`).click();
  assert.equal(await count.inputValue(), '6');
  assert.equal(await roster.locator('li').count(), 6);
  const pack = page.getByRole('combobox', { name: 'Пак для игры' });
  await pack.selectOption({ label: 'Загрузить свой пак…' });
  assert(await page.locator('#quiz-file').evaluate(el => el === document.activeElement));
  await click('cancel-settings');
  assert.equal(await pack.locator('option:checked').textContent(), 'Почта Деда Мороза');
  await count.selectOption('1');
  assert.deepEqual(await roster.locator('li').allTextContents(), ['Лиса']);
  await count.selectOption('15');
  assert.equal(await roster.locator('li').count(), 15);
  assert.equal(await roster.locator('li').last().textContent(), 'Белый медведь');
  for (const [width, height] of [[1280, 720], [375, 667], [320, 568]]) {
    await page.setViewportSize({ width, height });
    assert(await page.locator('main').evaluate(el =>
      el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), `${width}×${height}`);
  }
  await count.selectOption('8');
  await page.reload();
  assert.equal(await count.inputValue(), '8');
  await click('board');
  assert.equal(await page.locator('#players li').count(), 8);
  await click('card-0-0');
  await click('reveal');
  await click('show-answers');
  const cards = page.locator('.review-card');
  assert.equal(await cards.count(), 8);
  await cards.last().getByRole('button', { name: 'Волк, Засчитать +100' }).click();
  await click('review-board');
  await page.reload();
  await click('finish');
  const rows = page.locator('.standings tbody tr');
  assert.equal(await rows.count(), 8);
  assert.equal(await rows.first().locator('.competitor-name').textContent(), 'Волк');
  assert.equal(await rows.first().locator('.total').textContent(), '100');
  await click('restart');
  assert.deepEqual(await page.locator('#players .score-number').allTextContents(), Array(8).fill('0'));
});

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
