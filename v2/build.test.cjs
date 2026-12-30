const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

test('Один пак с медиа открывается с диска, на локальном сервере и в игре с телефонами', async t => {
  const root = join(__dirname, '..');
  const cwd = mkdtempSync(join(tmpdir(), 'quiz-build-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const image = { type: 'image', src: 'Кадр 1.jpg' };
  const question = { id: 'card', points: 100, prompt: 'Что на картинке?', answer: 'Открытка',
    questionMedia: [image], answerMedia: [image] };
  const pack = { schemaVersion: 1, title: 'Тестовый пак', rounds: [
    { title: 'Зима', categories: [{ title: 'Почта', questions: [question] }] }
  ] };
  const save = () => writeFileSync(join(cwd, 'quiz.json'), JSON.stringify(pack));
  const build = mode => execFileSync(process.execPath, [join(root, 'build.mjs'), mode, 'quiz.json'], { cwd, stdio: 'pipe' });
  save();
  copyFileSync(join(root, 'media', 'winter-post.jpg'), join(cwd, image.src));
  build('local');
  build('online');
  const local = join(cwd, 'dist/local/index.html');
  const online = join(cwd, 'dist/online');
  assert.equal(readFileSync(local, 'utf8'), readFileSync(join(online, 'index.html'), 'utf8'));
  assert(!existsSync(join(cwd, 'dist/local/v2')));
  assert(!existsSync(join(online, 'quiz-local.js')));

  const localServer = spawn(process.execPath, [join(root, 'local-server.mjs')], {
    cwd, env: { ...process.env, QUIZ_LOCAL_PORT: '0' }
  });
  t.after(() => localServer.kill());
  const [ready] = await Promise.race([
    once(localServer.stdout, 'data'),
    once(localServer, 'exit').then(() => assert.fail('Локальный сервер не запустился'))
  ]);
  const localUrl = ready.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
  assert.equal((await fetch(localUrl + 'api/host')).status, 404);
  assert.equal((await fetch(localUrl + '..%2F..%2Fquiz.json')).status, 404);
  const video = await fetch(localUrl + 'demo-media/clock.mp4', { headers: { Range: 'bytes=0-7' } });
  assert.equal(video.status, 206);
  assert.equal((await video.arrayBuffer()).byteLength, 8);

  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const server = spawn(process.execPath, ['v2/server.mjs', 'pack/quiz.json'], {
    cwd: online, env: { ...process.env, QUIZ_PORT: String(port), QUIZ_HOST_PASSWORD: '' }
  });
  t.after(() => server.kill());
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => assert.fail('Сервер не запустился'))]);
  const base = 'http://127.0.0.1:' + port;
  assert.equal((await fetch(base + '/pack/quiz.json')).status, 404);
  const frame = base + '/media/festive-frame-lush.png?v=soft';
  const webp = await fetch(frame, { headers: { Accept: 'image/webp' } });
  const png = await fetch(frame);
  assert.equal(webp.headers.get('vary'), 'Accept');
  assert.equal(webp.headers.get('content-type'), 'image/webp');
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert((await webp.arrayBuffer()).byteLength < (await png.arrayBuffer()).byteLength);
  const preload = (await fetch(base + '/play')).headers.get('link');
  const style = await fetch(base + '/quiz.css', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(style.headers.get('content-encoding'), 'gzip');
  assert.equal(await style.text(), readFileSync(join(online, 'quiz.css'), 'utf8'));
  for (const name of ['winter-players.jpg', 'winter-players-extra.png']) {
    assert(preload.includes('/media/' + name));
    const sprite = await fetch(base + '/media/' + name, { headers: { Accept: 'image/webp' } });
    assert.equal(sprite.headers.get('content-type'), 'image/webp');
    assert((await sprite.arrayBuffer()).byteLength < 64 * 1024);
  }
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const offline = await browser.newPage({ offline: true });
  const localPage = await browser.newPage();
  const host = await browser.newPage();
  const room = await browser.newPage();
  room.setDefaultTimeout(8000);
  await room.goto(base + '/rooms');
  await room.getByRole('button', {name:'Создать игру'}).click();
  await room.waitForURL(base + '/host/*');
  await offline.goto(pathToFileURL(local).href);
  await localPage.goto(localUrl);
  await host.goto(base + '/host');
  for (const page of [offline, localPage, host, room]) {
    page.setDefaultTimeout(8000);
    await page.getByRole('heading', { name: pack.title }).waitFor();
    await page.getByRole('button', { name: 'Начать игру' }).click();
    await page.locator('[data-tid="card-0-0"]').click();
    await page.waitForFunction(() => document.querySelector('.question-media-stage img')?.naturalWidth > 0);
    await page.locator('[data-tid="reveal"]').click();
    await page.waitForFunction(() => document.querySelector('.answer img')?.naturalWidth > 0);
    assert.equal(await page.locator('.answer h2').textContent(), question.answer);
  }

  pack.title = 'Новая редакция';
  save();
  build('local');
  await offline.reload();
  await offline.getByRole('heading', { name: pack.title }).waitFor();
  assert.equal((await (await fetch(base + '/api/host')).json()).title, 'Тестовый пак');
  rmSync(join(cwd, image.src));
  assert.throws(() => build('local'), /Кадр 1.jpg/);
  assert(existsSync(join(cwd, 'dist/local/pack', image.src)));
});
