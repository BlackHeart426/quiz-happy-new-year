const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

const root = join(__dirname, '..');
const original = 'Новогодний квиз';
const copy = 'Дачный квиз';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'quiz-library-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const [id, title] of [['dachnyy-kviz',copy], ['novogodniy-kviz',original]]) {
    const dir = join(cwd,id);
    mkdirSync(dir);
    const card = { id:'same', points:100, prompt:'Что это?', answer:title };
    if (title === copy) {
      mkdirSync(join(dir,'media'));
      copyFileSync(join(root,'media/winter-post.jpg'), join(dir,'media/photo.jpg'));
      card.questionMedia = [{type:'image',src:'media/photo.jpg'}];
      card.answerMedia = card.questionMedia;
    }
    const pack = { schemaVersion:1, title, rounds:[{title:'Раунд', categories:[{title, questions:[card]}]}] };
    writeFileSync(join(dir,'quiz.json'),JSON.stringify(pack));
  }
  return cwd;
}

async function start(t, cwd, args, portName) {
  const listener = createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const server = spawn(process.execPath,args,{cwd,env:{...process.env,[portName]:String(port),QUIZ_HOST_PASSWORD:''}});
  t.after(() => server.kill());
  await Promise.race([once(server.stdout,'data'), once(server,'exit').then(() => assert.fail('Сервер не запустился'))]);
  return 'http://127.0.0.1:' + port;
}

test('Встроенные паки переключаются с диска и в комнате с телефонами', async t => {
  const cwd = fixture(t);
  for (const mode of ['local','online']) execFileSync(process.execPath,[join(root,'build.mjs'),mode],{cwd});
  const base = await start(t,join(cwd,'dist/online'),['v2/server.mjs','pack/quiz.json'],'QUIZ_PORT');
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const offline = await browser.newPage({offline:true});
  const host = await browser.newPage();
  await offline.goto(pathToFileURL(join(cwd,'dist/local/index.html')).href);
  await host.goto(base+'/rooms');
  await host.getByRole('button',{name:'Создать игру'}).click();
  await host.waitForURL(base+'/host/*');
  const player = await browser.newPage();
  const photos = [];
  player.on('request', request => {
    if (request.url().includes('-attachment/')) photos.push(request.url());
  });
  await player.goto(host.url().replace('/host/','/play/'));
  await player.locator('[data-tid=hero-0]').click();

  for (const page of [offline,host]) {
    page.setDefaultTimeout(7000);
    const click = id => page.locator('[data-tid="'+id+'"]').click();
    await page.getByRole('heading',{name:original}).waitFor();
    const choosePack = page.getByRole('combobox', {name:'Пак для игры'});
    if (page === offline) {
      assert.equal(await choosePack.inputValue(), 'novogodniy-kviz');
      await page.getByRole('combobox', {name:'Количество участников'}).selectOption('15');
      await choosePack.selectOption({label:copy});
      await page.getByRole('heading',{name:copy}).waitFor();
      assert.equal(await page.locator('.lobby-player:visible').count(), 15);
      assert.equal(await page.locator('#settings').isVisible(), false);
      await page.reload();
      assert.equal(await choosePack.inputValue(), 'dachnyy-kviz');
      assert.equal(await page.locator('.lobby-player:visible').count(), 15);
      await choosePack.selectOption({label:original});
    } else assert.equal(await choosePack.count(), 0);
    await click('settings');
    await click('show-packs');
    assert.deepEqual(await page.locator('#pack-list span').allTextContents(),[original,copy]);
    assert.equal(await page.locator('#pack-list :checked').inputValue(),'novogodniy-kviz');
    await page.getByRole('radio',{name:new RegExp(copy)}).check();
    assert(await page.locator('#pack-warning').isVisible());
    await click('cancel-settings');
    await click('settings');
    await click('show-packs');
    assert.equal(await page.locator('#pack-list :checked').inputValue(),'novogodniy-kviz');
    await page.getByRole('radio',{name:new RegExp(copy)}).check();
    await click('save-settings');
    await page.getByRole('heading',{name:copy}).waitFor();
    if (page === offline) assert.equal(await choosePack.inputValue(), 'dachnyy-kviz');
    await page.reload();
    await page.getByRole('heading',{name:copy}).waitFor();
    await page.getByRole('button',{name:'Начать игру'}).click();
    assert.equal(await choosePack.count(), 0);
    if (page === host) {
      // Медленная сеть. Фото должно появиться до завершения отдельного запроса WebP.
      let resume;
      const blocked = new Promise(resolve => { resume = resolve; });
      const screens = [host, player];
      const frames = new Map();
      await player.emulateMedia({reducedMotion:'reduce'});
      for (const screen of screens) {
        await screen.route('**/question-attachment/**', async route => {
          await blocked;
          await route.continue();
        });
      }
      await click('card-0-0');
      try {
        for (const screen of screens) {
          await screen.locator('.question-window img[src^="data:image/webp"]').waitFor();
          frames.set(screen, await screen.locator('.photo-mount').boundingBox());
          await screen.evaluate(() => {
            window.photoFades = [];
            new MutationObserver(records => {
              for (const record of records) {
                for (const node of record.addedNodes) {
                  if (!node.matches?.('.photo-transition')) continue;
                  const fade = node.querySelector('img').getAnimations()[0];
                  window.photoFades.push(fade.effect.getKeyframes().map(frame => Number(frame.opacity)));
                }
              }
            }).observe(document.querySelector('.photo-mount'), {childList:true});
          });
        }
      } finally { resume(); }
      for (const screen of screens) {
        await screen.waitForFunction(() => document.querySelector('.question-window img')?.naturalWidth > 192);
        await screen.locator('.photo-transition').waitFor({state:'detached'});
        assert.deepEqual(await screen.evaluate(() => window.photoFades), screen === host ? [[0, 1]] : []);
        const after = await screen.locator('.photo-mount').boundingBox();
        for (const key of ['width','height']) assert(Math.abs(frames.get(screen)[key] - after[key]) < 1);
      }
      await player.emulateMedia({reducedMotion:'no-preference'});
    } else await click('card-0-0');
    await page.waitForFunction(() => document.querySelector('.question-media-stage img')?.naturalWidth > 0);
    if (page === host) {
      await player.waitForFunction(() => document.querySelector('.question-window img')?.naturalWidth > 0);
      const state = await (await player.request.get(player.url().replace('/play/','/api/play/'))).json();
      assert.equal(state.hero,0);
      assert.equal(state.packList,undefined);
      assert.equal(state.correct,undefined);
      const [photo] = state.question.media;
      const api = player.url().replace('/play/','/api/play/');
      const view = async key => (await player.request.get(api, {headers:{'X-Quiz-View':key}})).json();
      const first = await view('none');
      assert.match(first.question.media[0].thumbnail, /^data:image\/webp;base64,/);
      assert.equal(first.media, undefined);
      assert.equal((await view('open:' + state.question.turn)).question.media[0].thumbnail, undefined);
      assert.deepEqual(photos, [base + photo.url]);
      const preview = await fetch(base + photo.url);
      assert.equal(preview.headers.get('content-type'), 'image/webp');
      assert.match(preview.headers.get('cache-control'), /private/);
      const originalBytes = readFileSync(join(root,'media/winter-post.jpg'));
      assert((await preview.arrayBuffer()).byteLength < originalBytes.length / 2);
      for (const url of [photo.url, photo.originalUrl]) {
        assert.equal((await fetch(base + url.replace('question-attachment','revealed-attachment'))).status, 403);
      }
      await player.locator('.question-window .photo-open').click();
      await player.waitForFunction(() => document.querySelector('#photo-viewer img')?.naturalWidth > 960);
      assert.equal(photos.at(-1), base + photo.originalUrl);
      assert.deepEqual(Buffer.from(await (await fetch(base + photo.originalUrl)).arrayBuffer()), originalBytes);
      await player.keyboard.press('Escape');
      assert.equal((await (await fetch(base+'/api/host')).json()).title,original);
    }
    await click('reveal');
    if (page === host) {
      await player.waitForFunction(() => document.querySelector('.answer img')?.naturalWidth > 0);
      assert.match(photos.at(-1), /\/revealed-attachment\/.*\?preview=1$/);
    }
    assert.equal(await page.locator('.answer h2').textContent(),copy);
    await click('board');
    await click('settings');
    await click('show-packs');
    await page.getByRole('radio',{name:new RegExp(original)}).check();
    await click('save-settings');
    await page.getByRole('button',{name:original+', 100 очков',exact:true}).waitFor();
  }
});

test('Локальный редактор сохраняет правки только в выбранной папке', async t => {
  const cwd = fixture(t);
  for (const name of ['pack-editor-server.mjs','pack-library.mjs','pack-editor.html','pack-editor.css','pack-editor.js','quiz-pack.js']) {
    copyFileSync(join(root,name),join(cwd,name));
  }
  const base = await start(t,cwd,['pack-editor-server.mjs'],'QUIZ_EDITOR_PORT');
  const browser = await chromium.launch({channel:'chrome'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  await page.goto(base);
  await page.getByRole('link',{name:copy}).click();
  await page.locator('#pack-title').waitFor();
  assert.equal(await page.locator('#pack-title').inputValue(),copy);
  await page.locator('#pack-title').fill('Новая версия');
  await page.locator('#save-file').click();
  await page.locator('#save-notice').filter({hasText:/Сохранено в/}).waitFor();
  const title = id => JSON.parse(readFileSync(join(cwd,id,'quiz.json'),'utf8')).title;
  assert.equal(title('dachnyy-kviz'),'Новая версия');
  assert.equal(title('novogodniy-kviz'),original);
});
