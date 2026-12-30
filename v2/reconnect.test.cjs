const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const control = (page, id) => page.locator('[data-tid="' + id + '"]');

async function startTask(page, id) {
  await control(page,id).click();
  await control(page,'reveal').waitFor();
}

async function showAnswers(host, title = 'Ответы игроков') {
  await control(host, 'show-answers').waitFor();
  assert(await host.locator('.answer h2').isVisible());
  assert.equal(await host.locator('.review-card').count(), 0);
  await control(host, 'show-answers').click();
  await host.getByRole('dialog', {name:title}).waitFor();
}

async function setScore(page, hero, score) {
  await page.locator('#players li').nth(hero).hover();
  await control(page, 'edit-score-' + hero).click();
  await control(page, 'score-input').fill(String(score));
  await control(page, 'save-score').click();
  await page.locator('#players li').nth(hero).getByText(String(score), { exact: true }).waitFor();
}

async function setSeconds(host, seconds) {
  await control(host,'settings').click();
  await control(host,'question-seconds').fill(seconds);
  await control(host,'save-settings').click();
}

async function openBoard(host) {
  await control(host,'start').click();
  await control(host,'card-0-0').waitFor();
  assert.doesNotMatch(await host.locator('.board-head').textContent(), /Новогодняя почта/);
  assert.deepEqual(await host.locator('.topic').allTextContents(),['Зимняя почта','Песни по ТЗ','Традиции','Зимние забавы']);
  assert.deepEqual(await host.locator('.price').allTextContents(),Array(4).fill(['100','200','300','400']).flat());
}

async function startServer(t, password = '') {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const server = spawn(process.execPath, [join(__dirname, 'server.mjs')], {
    env: { ...process.env, QUIZ_PORT: String(port), QUIZ_HOST_PASSWORD: password }
  });
  t.after(() => server.kill());
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(([code]) => { throw new Error('Сервер завершился: ' + code); })
  ]);
  return 'http://127.0.0.1:' + port;
}

async function startGame(t) {
  const base = await startServer(t);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const host = await context.newPage();
  host.setDefaultTimeout(12000);
  await host.goto(base + '/host');
  return { base, browser, host };
}

test('Табло 4×4 помещается над счётом без прокрутки и сохраняет отметку последней карточки', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  await control(page,'board').click();
  await startTask(page,'card-3-3');
  await control(page,'reveal').click();
  assert.equal(await page.locator('.answer h2').textContent(), 'Кёрлинг');
  await control(page,'board').click();
  assert.equal(await control(page,'card-3-3').textContent(), '400✓');

  for (const fullscreen of [false, true]) {
    if (fullscreen) {
      await control(page,'fullscreen').click();
      await page.waitForFunction(() => Boolean(document.fullscreenElement));
    }
    for (const [width, height] of [[1512,821], [1233,669], [1280,720], [1920,1080]]) {
      await page.setViewportSize({width,height});
      const fits = await page.locator('main, .board-scroll, .board-grid, .price').evaluateAll(elements =>
        elements.every(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1));
      assert(fits, `Табло не помещается при ${width}×${height}, полный экран = ${fullscreen}`);
      const plaque = page.locator('.plaque');
      const round = await plaque.boundingBox();
      await startTask(page, 'card-0-0');
      assert.deepEqual(await plaque.boundingBox(), round, 'Плашка вопроса остаётся на месте раунда');
      await control(page, 'reveal').click();
      assert.deepEqual(await plaque.boundingBox(), round, 'Плашка остаётся на месте при показе ответа');
      await control(page, 'board').click();
      assert.deepEqual(await plaque.boundingBox(), round, 'Плашка остаётся на месте при возврате на табло');
    }
  }
});

test('В полном экране совпадают размеры элементов обложки, расположение табло и вопроса с шестью игроками', async t => {
  const { base, browser, host } = await startGame(t);
  const offline = await browser.newPage({ offline: true });
  await offline.goto(require('node:url').pathToFileURL(join(__dirname, '..', 'index.html')).href);
  await control(host, 'start').waitFor();
  for (const page of [host, offline]) {
    await control(page, 'fullscreen').click();
    await page.waitForFunction(() => Boolean(document.fullscreenElement));
  }
  async function compare(selectors) {
    for (const [width, height] of [[1280, 720], [1512, 982], [1920, 1080]]) {
      for (const page of [host, offline]) await page.setViewportSize({ width, height });
      for (const selector of [...selectors, '.scene-controls']) {
        const expected = await host.locator(selector).boundingBox();
        assert(expected, selector);
        const actual = await offline.locator(selector).boundingBox();
        // На локальной обложке между описанием и стартом появился выбор участников.
        if (selector.startsWith('.cover ')) {
          const { y: localY, ...localBox } = actual;
          const { y: hostY, ...hostBox } = expected;
          assert(localY >= 0 && localY + actual.height <= height);
          assert(selector === '.cover .primary' ? localY > hostY : localY < hostY);
          assert.deepEqual(localBox, hostBox, selector + ' ' + width);
        } else {
          assert.deepEqual(actual, expected, selector + ' ' + width);
        }
      }
    }
  }
  await compare(['.cover h1', '.cover .intro', '.cover .primary']);
  for (let hero = 0; hero < 6; hero++) {
    const guest = await fetch(base + '/api/play');
    const cookie = guest.headers.get('set-cookie').split(';')[0];
    const joined = await fetch(base + '/api/play', {
      method: 'POST', headers: { origin: base, 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ action: 'join', hero })
    });
    assert.equal(joined.status, 200);
  }
  await host.getByText('Подключились · 6 из 15').waitFor();
  await openBoard(host);
  await control(offline, 'board').click();
  await compare(['.board-grid', '#players']);
  for (const page of [host, offline]) await startTask(page, 'card-0-0');
  await compare(['.card-head', '.question-window', 'quiz-countdown', '.question-actions .primary']);
});

test('В полном экране праздничная рамка заполняет окно на табло и в вопросе', async t => {
  const { base, host } = await startGame(t);
  await host.setViewportSize({ width: 1200, height: 900 });
  const response = await host.request.get(base + '/media/festive-frame-lush.png');
  assert.equal(response.status(), 200);
  assert.match(response.headers()['content-type'], /^image\/png/);
  await openBoard(host);
  const boardPosition = await host.locator('.board').evaluate(el => {
    const board = el.getBoundingClientRect();
    const area = el.parentElement.getBoundingClientRect();
    return { top: board.top - area.top, bottom: area.bottom - board.bottom };
  });
  assert(Math.abs(boardPosition.top - boardPosition.bottom) < 3, 'Табло должно быть по центру доступной области');
  assert.match(await host.locator('body').evaluate(el => getComputedStyle(el, '::before').backgroundImage), /festive-frame-lush\.png/);
  await control(host, 'fullscreen').click();
  await host.waitForFunction(() => Boolean(document.fullscreenElement));
  const frameSize = () => host.locator('body').evaluate(el => getComputedStyle(el, '::before').backgroundSize);
  assert.equal(await frameSize(), '100% 100%');
  const footerPosition = await host.locator('footer').evaluate(el => {
    const bounds = el.getBoundingClientRect();
    return { bottomGap: (innerHeight - bounds.bottom) / innerHeight,
      center: (bounds.left + bounds.right) / 2, screenCenter: innerWidth / 2,
      before: getComputedStyle(el, '::before').content, after: getComputedStyle(el, '::after').content };
  });
  assert(footerPosition.bottomGap > 0 && footerPosition.bottomGap < 0.05, 'Кнопки должны оставаться у нижнего края рамки');
  assert(Math.abs(footerPosition.center - footerPosition.screenCenter) < 2, 'Кнопки должны оставаться по центру');
  assert.equal(footerPosition.before, 'none');
  assert.equal(footerPosition.after, 'none');
  await startTask(host, 'card-0-0');
  await host.setViewportSize({ width: 1512, height: 956 });
  assert.equal(await frameSize(), '100% 100%');
  const header = await host.locator('.card-head').boundingBox();
  assert(header.y >= host.viewportSize().height * 0.14, 'Заголовок должен быть ниже гирлянды');
  await control(host, 'fullscreen').click();
  await host.waitForFunction(() => !document.fullscreenElement);
  assert.equal(await frameSize(), 'cover');
  assert.match(await host.locator('body').evaluate(el => getComputedStyle(el, '::before').backgroundImage), /festive-frame-lush\.png/);
});

test('За HTTPS-прокси ведущий защищён паролем, игрок может ответить по ссылке', async t => {
  const password = require('node:crypto').randomUUID();
  const base = await startServer(t, password);
  const origin = base.replace('http:', 'https:');
  const auth = { authorization: 'Basic ' + Buffer.from('host:' + password).toString('base64') };
  const post = (url, data, headers) => fetch(base + url, {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(data)
  });
  for (const path of ['/host', '/api/host']) {
    assert.equal((await fetch(base + path)).status, 401);
  }
  const lobby = await fetch(base + '/host', {headers:auth});
  assert.equal(lobby.status, 200);
  assert.match(await lobby.text(), /Создать игру/);
  const create = () => post('/api/rooms', {action:'create'}, auth);
  assert.equal((await post('/api/rooms', {action:'create'}, {})).status, 401);
  assert.equal((await post('/api/rooms', {action:'create'}, {...auth,origin:base})).status, 403);
  const first = await create();
  assert.match(first.headers.get('set-cookie'), /HttpOnly.*Secure/i);
  const owner = {...auth, cookie:first.headers.get('set-cookie').split(';')[0]};
  const {id} = await first.json();
  const other = await create();
  const stranger = {...auth, cookie:other.headers.get('set-cookie').split(';')[0]};
  const otherId = (await other.json()).id;
  assert.notEqual(id, otherId);
  const host = '/api/host/' + id;
  const play = '/api/play/' + id;
  const get = (url,headers) => fetch(base + url,{headers});
  assert.equal((await get('/api/host',owner)).status, 404);
  assert.equal((await get('/api/play')).status, 404);
  assert.equal((await get('/host/'+id,stranger)).status, 403);
  assert.equal((await get(host,stranger)).status, 403);
  assert.equal((await post(host,{action:'start'},stranger)).status, 403);
  assert.equal((await post('/api/rooms',{action:'close',id},stranger)).status,403);
  const mine = await (await get('/api/rooms',owner)).json();
  assert.deepEqual(mine.rooms.map(room=>room.id),[id]);
  const guest = await get(play);
  assert.equal((await get('/quiz-example.json')).status, 403);
  assert.match(guest.headers.get('set-cookie'), /; Secure/i);
  const cookie = guest.headers.get('set-cookie').split(';')[0];
  const join = {action:'join', hero:0};
  assert.equal((await post(play,join,{cookie, origin:base})).status, 403);
  assert.equal((await post(play,join,{cookie, origin:'https://other.example'})).status, 403);
  assert.equal((await post(play,join,{cookie})).status, 200);
  const open = {action:'open', round:0, id:'1-0', seconds:30};
  assert.equal((await post(host,open,{})).status, 401);
  const game = await (await post(host,open,owner)).json();
  assert.deepEqual(game.invites, [origin + '/play/' + id]);
  const turn = game.question.turn;
  assert.equal(game.phase,'open');
  assert.equal(Math.ceil((game.question.deadline-game.now)/1000),29);
  assert.equal((await post(play,{action:'answer',turn,text:'Jingle Bells'},{cookie})).status, 200);
  const review = await (await post(host,{action:'lock',turn},owner)).json();
  assert.equal(review.answers[0], 'Jingle Bells');
  const media = review.media[0].url;
  assert.equal((await get(media)).status, 401);
  assert.equal((await get(media,stranger)).status, 403);
  assert.equal((await get(media,owner)).status, 200);
  assert.equal((await get(media.replace(id,otherId),stranger)).status,403);
  assert.equal((await post('/api/rooms',{action:'close',id},owner)).status, 200);
  assert.equal((await get(play)).status, 404);
  assert.equal((await get(host,owner)).status, 404);
  assert.equal((await get('/api/host/'+otherId,stranger)).status, 200);
});

test('Ведущий может продолжить игру, когда игрок отключается и возвращается', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const guest = await browser.newPage();
  const errors = [];
  for (const page of [host, player, guest]) page.on('pageerror', error => errors.push(error.message));
  await player.goto(base + '/play');
  await control(player, 'hero-0').click();
  await setSeconds(host, '60');
  await openBoard(host);
  await startTask(host, 'card-1-0');
  await control(player, 'answer').fill('Черновик');
  await player.reload();
  assert.equal(await control(player, 'answer').inputValue(), 'Черновик');

  await host.context().setOffline(true);
  await player.route('**/api/play', async route => {
    if (route.request().method() === 'POST') {
      // Сервер получил ответ, но подтверждение не дошло до браузера.
      await route.fetch();
      await route.abort('failed');
    } else {
      await route.continue();
    }
  });
  await control(player, 'send-answer').click();
  await player.waitForFunction(() => document.querySelector('#saved')?.textContent === 'Ответ отправлен');
  await player.unroute('**/api/play');
  await host.context().setOffline(false);
  async function assertAnswersHidden() {
    await control(host, 'reveal').waitFor();
    assert.equal(await host.locator('#answers').count(), 0);
    const state = await host.evaluate(() => fetch('/api/host').then(response => response.json()));
    assert.equal(state.phase, 'open');
    assert.equal('answers' in state, false);
  }
  await assertAnswersHidden();

  await player.context().setOffline(true);
  await host.reload();
  await assertAnswersHidden();
  await control(host, 'reveal').click();
  await showAnswers(host);
  await host.getByText('Черновик', {exact: true}).waitFor();
  await control(host, 'mark').click();
  await control(host, 'review-board').click();
  await control(host,'card-1-0').waitFor();
  assert(await control(host,'card-1-0').isDisabled());
  await setSeconds(host, '8');
  await startTask(host, 'card-2-1');
  await guest.goto(base + '/play');
  assert(await control(guest, 'hero-0').isDisabled());
  await control(guest, 'hero-1').click();
  await control(guest, 'answer').waitFor();
  await player.context().setOffline(false);
  await player.waitForFunction(() => document.querySelector('.caption')?.textContent.includes('200'));
  assert.equal(await control(player, 'answer').inputValue(), '');
  await control(player, 'answer').fill('Мандарин');
  await control(player, 'send-answer').click();
  await player.waitForFunction(() => document.querySelector('#saved')?.textContent === 'Ответ отправлен');
  await assertAnswersHidden();
  await control(host, 'reveal').click();
  await showAnswers(host);
  await host.locator('.review-card').filter({hasText: 'Мандарин'}).waitFor();
  assert.equal(await host.locator('.review-card').count(), 2);
  assert.equal(await host.locator('.review-card').first().locator('p').textContent(), 'Мандарин');
  assert.equal(await host.locator('.unanswered p').textContent(), 'Без ответа');
  assert.equal(await host.locator('.unanswered button').innerText(), 'Засчитать устно +200');
  await player.reload();
  await control(player, 'answer').waitFor();
  assert(await control(player, 'answer').isDisabled());
  assert.equal(await control(player, 'answer').inputValue(), 'Мандарин');
  await control(host, 'mark').click();
  await host.locator('[data-tid="mark"][aria-pressed=true]').waitFor();
  await host.reload();
  await showAnswers(host);
  assert.equal(await control(host,'mark').getAttribute('aria-pressed'),'true');
  await control(host,'close-review').click();
  await control(host, 'board').click();
  await control(host, 'finish').click();
  await control(host, 'restart').waitFor();
  const result = await host.evaluate(() => fetch('/api/host').then(response => response.json()));
  assert.equal(result.phase, 'finish');
  assert.equal(result.heroes[0].score, 300);
  assert.equal(result.heroes[1].score, 0);
  assert.deepEqual(errors, []);
});

test('Личный счёт четырёх игроков совпадает с табло после исправления и задержки сети', async t => {
  const { browser, host } = await startGame(t);
  await control(host,'settings').click();
  await control(host,'settings-invite').click();
  const invitation = await host.locator('.invitation a').first().getAttribute('href');
  const players = await Promise.all([360, 375, 390, 430].map(async (width, index) => {
    const player = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true });
    await player.goto(invitation);
    await control(player, 'hero-' + index).tap();
    await player.getByText('Вы в игре').waitFor();
    return player;
  }));
  await host.getByText('Выбрали героя: 4 из 15').waitFor();
  await control(host,'close-invite').click();
  await openBoard(host);
  await startTask(host, 'card-1-0');
  await Promise.all(players.map(async (player, index) => {
    await control(player, 'answer').fill('Ответ ' + index);
    await control(player, 'send-answer').tap();
    await player.getByText('Ответ отправлен').waitFor();
  }));
  await control(host, 'reveal').click();
  const audio = host.locator('.media-stage audio');
  const controls = host.locator('.media-stage .track-bar');
  await controls.waitFor();
  const playerBox = await controls.boundingBox();
  const original = await audio.elementHandle();
  await showAnswers(host);
  await control(host, 'mark').first().waitFor();
  assert.deepEqual(await host.locator('.review-card p').allTextContents(),
    ['Ответ 0', 'Ответ 1', 'Ответ 2', 'Ответ 3']);

  const mark = index => host.locator('[data-action="mark"][data-hero="' + index + '"]');
  await mark(0).click();
  await host.locator('.review-card strong').getByText('100 очк.',{exact:true}).waitFor();
  await host.keyboard.press('Escape');
  await host.locator('.review').waitFor({state:'detached'});
  assert.deepEqual(await controls.boundingBox(),playerBox);
  assert(await original.evaluate(el=>el.isConnected));
  await showAnswers(host);
  assert.equal(await mark(0).getAttribute('aria-pressed'),'true');
  await mark(1).click();
  await mark(1).click();
  // Задерживаем последнюю отметку, пока ведущий пытается уйти с проверки.
  const { promise, resolve } = Promise.withResolvers();
  await host.route('**/api/host', async route => {
    const request = route.request();
    if (request.method() === 'POST' && request.postDataJSON().action === 'mark') await promise;
    await route.continue();
  });
  await mark(2).click();
  const blocked = await control(host, 'review-board').isDisabled();
  resolve();
  assert(blocked);
  await control(host, 'review-board').click();
  await control(host, 'card-0-0').waitFor();
  assert.deepEqual(await host.locator('#players li:not([hidden]) .score-number').allTextContents(), ['100','0','100','0']);
  await Promise.all(players.map(async (page,index) => {
    await page.locator('.own-score').waitFor();
    assert.equal(await page.locator('.own-score').innerText(),'Ваш счёт · '+[100,0,100,0][index]);
    assert.equal(await page.locator('.hero:visible').count(),0);
  }));
});

test('Повторный вход после потери подтверждения сохраняет одного героя и последний ответ', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage();
  await player.goto(base + '/play');
  await control(player, 'hero-0').waitFor();
  // У первого запроса теряем весь ответ, включая возможный Set-Cookie.
  const cookie = (await player.context().cookies(base + '/api/play'))
    .map(item => item.name + '=' + item.value).join('; ');
  const send = data => fetch(base + '/api/play', {
    method: 'POST',
    headers: { origin: base, 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(data)
  });
  const results = await Promise.all([0, 1].map(hero => send({ action: 'join', hero })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  await player.reload();
  await player.getByText('Вы в игре').waitFor();
  await control(host,'settings').click();
  await control(host,'settings-invite').click();
  await host.getByText('Выбрали героя: 1 из 15').waitFor();
  await control(host,'close-invite').click();
  await openBoard(host);
  await startTask(host, 'card-1-0');
  await control(player, 'answer').waitFor();
  const { question } = await (await host.request.get(base + '/api/host')).json();
  const answer = text => send({ action: 'answer', turn: question.turn, text });
  assert.equal((await answer('Бубенцы')).status, 200);
  assert.equal((await answer('   ')).status, 400);
  await control(host, 'reveal').click();
  await showAnswers(host);
  await host.getByText('Бубенцы', { exact: true }).waitFor();
});

test('При подключении игрока окно начисления обновляется онлайн, офлайн остаются шесть героев', async t => {
  const { base, browser, host } = await startGame(t);
  const offline = await browser.newPage({ offline: true });
  const entry = join(__dirname, '..', 'index.html');
  await offline.goto(require('node:url').pathToFileURL(entry).href);
  assert.equal(await (await fetch(base + '/host')).text(), require('node:fs').readFileSync(entry, 'utf8'));
  assert.equal((await fetch(base + '/quiz-demo.js')).status, 404);

  async function joinPlayer(hero) {
    const player = await browser.newPage();
    await player.goto(base + '/play');
    await control(player, 'hero-' + hero).click();
  }
  await joinPlayer(0);
  await host.getByText('Подключились · 1 из 15').waitFor();
  for (const page of [host, offline]) {
    await page.getByRole('button', { name: 'Начать игру' }).click();
    await startTask(page, 'card-0-0');
    await control(page, 'reveal').click();
    await showAnswers(page, page === host ? 'Ответы игроков' : 'Начислить баллы');
    await page.locator('.review-card button').first().click();
    await page.locator('.review-card button[aria-pressed=true]').waitFor();
  }
  assert.equal(await host.locator('.review-card').count(), 1);
  await joinPlayer(14);
  await control(host, 'oral-14').waitFor();
  assert.equal(await host.locator('.review-card').count(), 2);
  assert.equal(await offline.locator('.review-card').count(), 6);
  for (const page of [host, offline]) {
    assert.equal(await page.locator('.review-card strong').first().textContent(), '100 очк.');
    await control(page, 'review-board').click();
    await control(page, 'card-0-0').waitFor();
    assert.equal(await page.locator('#players li:visible').count(), page === host ? 2 : 6);
    assert.equal(await page.locator('.score-number').first().textContent(), '100');
  }
});

test('QR-код с экрана ожидания открывает вход игрока в нужную комнату', async t => {
  const { base, host, browser } = await startGame(t);
  const qr = host.getByRole('img', {name:'QR-код для входа в игру'});
  async function scan() {
    const png = await qr.screenshot();
    return host.evaluate(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, image.width, image.height);
      return jsQR(pixels.data, pixels.width, pixels.height)?.data;
    }, png.toString('base64'));
  }
  await host.addScriptTag({path:require.resolve('jsqr')});
  assert.equal(new URL(await scan()).pathname, '/play');
  await host.goto(base + '/rooms');
  await host.getByRole('button', {name:'Создать игру'}).click();
  await host.waitForURL(base + '/host/*');
  await host.addScriptTag({path:require.resolve('jsqr')});
  const invite = await scan();
  assert.equal(invite, await host.locator('#links a').first().getAttribute('href'));
  assert.equal(new URL(invite).pathname, new URL(host.url()).pathname.replace('/host/', '/play/'));
  await host.setViewportSize({width:375,height:667});
  assert.equal(await scan(), invite);
  const player = await browser.newPage({viewport:{width:390,height:844}});
  await player.goto(base + new URL(invite).pathname);
  await control(player,'hero-0').click();
  await host.getByText('Подключились · 1 из 15').waitFor();
  assert.equal(await scan(), invite);
  await openBoard(host);
  assert.equal(await qr.count(), 0);
});

test('Ведущий копирует ссылку для игроков с обложки комнаты, при запрете браузера ссылка выделяется', async t => {
  const { base, host } = await startGame(t);
  await host.goto(base + '/rooms');
  await host.getByRole('button', {name:'Создать игру'}).click();
  const copy = host.getByRole('button', {name:'Копировать ссылку'});
  await copy.waitFor();
  await host.evaluate(() => {
    navigator.clipboard.writeText = async text => { window.copied = text; };
  });
  await copy.click();
  await host.getByRole('button', {name:'Скопировано'}).waitFor();
  const url = await host.evaluate(() => window.copied);
  assert.equal(new URL(url).pathname, new URL(host.url()).pathname.replace('/host/', '/play/'));
  assert.equal(url, await host.locator('#links a').first().getAttribute('href'));
  assert.equal(await host.locator('.invitation').isVisible(), false);

  await host.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('Нет доступа'); };
  });
  await copy.click();
  await host.getByRole('dialog', {name:'Пригласить участников'}).waitFor();
  assert.equal(await host.evaluate(() => window.getSelection().toString()), url);
});

test('Обложка и табло ведущего, запуск без телефонов и вложения всех трёх типов', async t => {
  const { base, browser, host } = await startGame(t);
  const offline = await browser.newPage({offline:true});
  await offline.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  const errors=[];
  host.on('pageerror', error => errors.push(error.message));
  await control(host,'start').waitFor();
  assert.equal(await control(host,'player-count').count(), 0);
  assert.equal(await host.locator('#players li:visible').count(),0);
  assert.equal(await host.locator('.lobby-player').count(),0);
  assert(await host.getByText('Ожидаем участников').isVisible());
  await control(host,'settings').click();
  await control(host,'settings-invite').click();
  await host.getByText('Выбрали героя: 0 из 15').waitFor();
  await control(host,'close-invite').click();
  const guest = await browser.newPage();
  await guest.goto(base+'/play');
  assert.equal(await guest.locator('.choices .hero').count(),15);
  await control(guest,'hero-0').click();
  await host.getByText('Подключились · 1 из 15').waitFor();
  const lobbyPlayer = host.locator('.lobby-player');
  assert.equal(await lobbyPlayer.count(), 1);
  assert(await lobbyPlayer.getByRole('img', { name: 'Лиса' }).isVisible());
  assert.equal(await lobbyPlayer.innerText(), 'Лиса');
  assert.equal(await host.locator('h1').innerText(),await offline.locator('h1').innerText());
  assert.equal(await control(offline,'invite').count(),0);
  assert.equal(await control(offline,'lobby-copy').count(),0);
  assert.equal(await offline.locator('.lobby-qr').count(),0);
  await control(offline,'board').click();
  await openBoard(host);
  assert.deepEqual(await host.locator('.board-grid').boundingBox(),await offline.locator('.board-grid').boundingBox());
  assert.deepEqual(await host.locator('.price').allTextContents(),await offline.locator('.price').allTextContents());
  assert.equal((await (await host.request.get(base+'/api/host')).json()).question,null);
  await control(host,'settings').click();
  await control(host,'settings-invite').click();
  await host.getByText('Выбрали героя: 1 из 15').waitFor();
  await control(host,'close-invite').click();
  await startTask(host, 'card-2-2');
  await control(host,'reveal').waitFor();
  assert.equal(await host.locator('.countdown-track .ember span').count(),44);
  await control(host,'board').click();
  await control(host,'card-2-2').waitFor();
  assert(await control(host,'card-2-2').isEnabled());
  for (const [id,tag] of [['0-1','img'],['2-0','video'],['1-0','audio']]) {
    await startTask(host, 'card-'+id);
    await control(host,'reveal').click();
    await host.waitForFunction(tag=>{
      const media=document.querySelector('.media-stage '+tag);
      return media && (tag==='img' ? media.naturalWidth>0 : media.readyState>=1);
    },tag);
    await control(host,'board').click();
    await control(host,'card-'+id).waitFor();
    assert(await control(host,'card-'+id).isDisabled());
  }
  await startTask(host, 'card-2-2');
  await control(host,'reveal').click();
  await host.locator('.answer:not([inert])').waitFor();
  assert(await control(host,'show-answers').isVisible());
  const checkScore = value=>host.waitForFunction(value=>document.querySelector('.score-number').textContent===value,String(value));
  assert.equal(await host.locator('#players').isVisible(),false);
  await showAnswers(host);
  await control(host,'oral-0').click();
  await checkScore(300);
  await control(host,'oral-0').click();
  await checkScore(0);
  await control(host,'review-board').click();
  await host.locator('#players').waitFor();
  await setScore(host, 0, 175);
  await guest.getByText('Ваш счёт · 175').waitFor();
  await host.reload();
  await checkScore(175);
  await setScore(host, 0, 0);
  await control(host,'finish').click();
  await control(host,'restart').waitFor();
  assert.equal(await host.locator('#players').isVisible(),false);
  await guest.getByText('Итоги игры').waitFor();
  assert.equal(await guest.locator('.own-score').innerText(),'Ваш счёт · 0');
  assert.equal(await guest.locator('.hero:visible').count(),0);
  await control(host,'restart').click();
  await control(host,'card-0-1').waitFor();
  assert.equal(await host.locator('.played').count(),0);
  assert.deepEqual(errors,[]);
});

test('На маленьком телефоне выбор героя, вопрос, подтверждение и ответ с фото видны без прокрутки', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 320, height: 568 } });
  async function checkFit(selectors) {
    const overflow = await player.locator('main, ' + selectors).evaluateAll(elements => elements
      .filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map(el => el.id || el.className || el.tagName));
    assert.deepEqual(overflow, []);
  }
  await player.goto(base + '/play');
  await control(player, 'hero-14').waitFor();
  await checkFit('.choices, .hero');
  await control(player, 'hero-14').tap();
  await player.getByText('Вы в игре').waitFor();
  await openBoard(host);
  await player.locator('#round-board').waitFor();
  await checkFit('#round-board, #name-form');
  await startTask(host, 'card-0-1');
  await control(player, 'answer').tap();
  await player.setViewportSize({ width: 320, height: 290 });
  await control(player, 'answer').fill('Открытка');
  await player.waitForFunction(() => {
    const form = document.querySelector('#answer-form').getBoundingClientRect();
    return form.top >= 0 && form.bottom <= innerHeight + 1;
  }, null, { timeout: 3000 });
  await player.setViewportSize({ width: 320, height: 568 });
  await control(player, 'send-answer').tap();
  await player.getByText('Ответ отправлен').waitFor();
  await checkFit('.question-intro, .prompt, #answer-form');
  await control(host, 'reveal').click();
  await player.waitForFunction(() => document.querySelector('.answer img')?.naturalWidth > 0);
  await checkFit('.answer, .media-wrap, #answer-form');
});

test('На телефоне фото вопроса и ответа увеличивается без потери черновика', async t => {
  const { base, browser, host } = await startGame(t);
  const image = { type: 'image', src: 'photo.jpg', label: 'Открытка' };
  const question = { id: 'photo', points: 100, prompt: 'Что на фото?', answer: 'Дом',
    questionMedia: [image], answerMedia: [image] };
  const source = JSON.stringify({ schemaVersion: 1, title: 'Фото', rounds: [
    { title: 'Зима', categories: [{ title: 'Почта', questions: [question] }] }
  ] });
  const files = { 'photo.jpg': require('node:fs').readFileSync(join(__dirname,'../media/winter-post.jpg')).toString('base64') };
  const load = await host.request.post(base + '/api/host', {
    headers: { origin: base }, data: { action: 'load', source, files }
  });
  assert.equal(load.status(), 200);
  await host.reload();
  const player = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  player.setDefaultTimeout(6000);
  await player.goto(base + '/play');
  await control(player, 'hero-0').tap();
  await player.getByText('Вы в игре').waitFor();
  await control(host, 'start').click();
  await startTask(host, 'card-0-0');
  const photo = player.locator('#scene img.question-asset');
  const viewer = player.getByRole('dialog', { name: 'Просмотр фото' });
  async function checkFrame() {
    await photo.evaluate(img => img.decode());
    const frame = await player.locator('#scene .photo-open.photo-mount').boundingBox();
    const image = await photo.boundingBox();
    assert(frame.width > image.width && frame.width - image.width <= 16);
    assert(frame.height > image.height && frame.height - image.height <= 20);
  }
  await control(player, 'answer').fill('Черновик');
  await checkFrame();
  await photo.tap();
  await viewer.waitFor();
  const enlarged = viewer.locator('img');
  const preview = await photo.getAttribute('src');
  assert.match(preview, /\?preview=1$/);
  await player.waitForFunction(() => document.querySelector('#photo-viewer img')?.naturalWidth > 960);
  assert.equal(await enlarged.getAttribute('src'), preview.split('?')[0]);
  const fit = await enlarged.boundingBox();
  assert(fit.width > (await photo.boundingBox()).width);
  await viewer.getByRole('button', { name: 'Увеличить вдвое' }).tap();
  assert(Math.abs((await enlarged.boundingBox()).width - fit.width * 2) < 1);
  await viewer.getByRole('button', { name: 'Закрыть' }).tap();
  await viewer.waitFor({ state: 'hidden' });
  assert.equal(await control(player, 'answer').inputValue(), 'Черновик');
  await photo.tap();
  await viewer.waitFor();
  await control(host, 'reveal').click();
  await player.locator('.answer img').waitFor();
  await viewer.waitFor({ state: 'hidden' });
  await checkFrame();
  await photo.tap();
  await viewer.waitFor();
  assert.match(await enlarged.getAttribute('src'), /revealed-attachment/);
  await control(host, 'board').click();
  await viewer.waitFor({ state: 'hidden' });
});

test('«Ответить» фокусирует поле и показывает форму над клавиатурой без отправки пустого ответа', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  const submitted = [];
  player.on('request', request => {
    if (request.method() === 'POST' && request.postDataJSON()?.action === 'answer') {
      submitted.push(request.postDataJSON().text);
    }
  });
  await player.goto(base + '/play');
  await control(player, 'hero-0').tap();
  await player.getByText('Вы в игре').waitFor();
  await openBoard(host);
  await startTask(host, 'card-0-0');
  const answer = control(player, 'answer');
  const button = control(player, 'send-answer');
  await button.waitFor();
  assert.equal(await button.innerText(), 'Ответить');
  await button.tap();
  assert(await answer.evaluate(input => input === document.activeElement));
  // Клавиатура перекрывает страницу, размеры окна документа остаются прежними.
  await player.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 520 });
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await player.waitForFunction(() => {
    const form = document.querySelector('#answer-form').getBoundingClientRect();
    return form.top >= 0 && form.bottom <= visualViewport.height + 1;
  }, null, { timeout: 3000 });
  await answer.fill('Снег');
  assert.equal(await button.innerText(), 'Отправить ответ');
  assert.deepEqual(submitted, []);
  await button.tap();
  await player.getByText('Ответ отправлен').waitFor();
  assert.deepEqual(submitted, ['Снег']);
  await player.evaluate(() => {
    delete visualViewport.height;
    visualViewport.dispatchEvent(new Event('resize'));
  });
  await player.waitForFunction(() => document.body.clientHeight === innerHeight);
});

test('На телефоне у игрока четыре кнопки без полноэкранного режима и настроек ведущего', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ hasTouch: true, viewport: { width: 320, height: 568 } });
  player.setDefaultTimeout(10000);
  await player.goto(base + '/play');
  assert.equal(await player.locator('#role .portrait').count(), 0);
  await control(player, 'hero-11').tap();
  await player.getByText('Вы в игре').waitFor();
  const avatar = player.locator('#role .portrait-11');
  assert(await avatar.isVisible());
  assert.equal(await player.locator('#role').innerText(), 'Красная панда');
  const role = await player.locator('#role').boundingBox();
  const panelBox = await player.locator('.scene-controls').boundingBox();
  assert(role.x + role.width <= panelBox.x);
  const buttons = player.locator('.scene-controls').getByRole('button');
  assert.deepEqual(await buttons.evaluateAll(list => list.map(b => b.dataset.tid)),
    ['music', 'sound', 'snow', 'frame-timer']);
  assert.equal(await player.locator('#settings, [data-tid=settings]').count(), 0);
  assert(await buttons.evaluateAll(list => list.every(b => {
    const box = b.getBoundingClientRect();
    return box.width >= 36 && box.left >= 0 && box.right <= innerWidth;
  })));
  const background = player.locator('#background-music');
  const volume = control(player, 'music-volume');
  const music = control(player, 'music');
  // Мобильный браузер может имитировать наведение до отправки click.
  await music.hover();
  assert(await volume.isHidden(), 'До первого тапа ползунок не перехватывает нажатие');
  await music.tap();
  await player.waitForFunction(() => {
    const audio = document.querySelector('#background-music');
    return audio.currentTime > 0 && !audio.paused && !audio.muted && audio.volume > 0;
  });
  assert(await volume.isVisible());
  assert.equal(await music.getAttribute('aria-pressed'), 'true');
  const panel = await player.locator('.volume-panel').boundingBox();
  assert(panel.x >= 0 && panel.x + panel.width <= 320);
  await volume.fill('35');
  assert.equal(await background.evaluate(audio => audio.volume), 0.35);
  await control(player, 'snow').tap();
  assert(await player.locator('#snowfall i').first().isVisible());
  assert(await host.locator('#snowfall').isHidden());
  assert(await host.locator('#background-music').evaluate(audio => audio.paused));
  await player.setViewportSize({ width: 844, height: 390 });
  assert(await control(player, 'fullscreen').isHidden());
  await player.setViewportSize({ width: 320, height: 568 });
  await control(player, 'snow').tap();
  assert(await player.locator('#snowfall').isHidden());
  await control(player, 'sound').tap();
  assert(await background.evaluate(audio => audio.muted));
  await openBoard(host);
  await startTask(host, 'card-2-0');
  await control(host, 'reveal').click();
  const video = player.locator('video.question-asset');
  await player.waitForFunction(() => document.querySelector('video.question-asset')?.currentTime > 0);
  assert(await video.evaluate(el => el.muted));
  await control(player, 'sound').tap();
  assert(await video.evaluate(el => !el.muted));
  await player.waitForFunction(() => document.querySelector('#background-music').muted);
  await video.evaluate(el => el.pause());
  await player.waitForFunction(() => !document.querySelector('#background-music').muted);
  await control(player, 'music').tap();
  assert(await background.evaluate(audio => audio.paused));
  await player.reload();
  await avatar.waitFor();
  assert.equal(await volume.inputValue(), '35');
  assert.equal(await control(host, 'music-volume').inputValue(), '20');
});

test('На компьютере игрок переключает полный экран независимо от ведущего', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage();
  await player.goto(base + '/play');
  await control(player, 'fullscreen').click();
  await player.waitForFunction(() => Boolean(document.fullscreenElement));
  assert(await host.evaluate(() => !document.fullscreenElement));
  await control(player, 'fullscreen').click();
  await player.waitForFunction(() => !document.fullscreenElement);
});

test('Игрок выбирает таймер независимо от ведущего и других игроков, сохраняя время и черновик', async t => {
  const { base, browser, host } = await startGame(t);
  // Ведущий и первый игрок используют одно хранилище браузера.
  const player = await host.context().newPage();
  const other = await browser.newPage();
  await player.setViewportSize({ width: 375, height: 667 });
  for (const [i, page] of [player, other].entries()) {
    await page.goto(base + '/play');
    await control(page, 'hero-' + i).click();
    await page.getByText('Вы в игре').waitFor();
  }
  const toggle = control(player, 'frame-timer');
  const sparks = player.locator('quiz-frame-track .ember');
  const dial = player.locator('#progress');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await toggle.click();
  await host.reload();
  await openBoard(host);
  await startTask(host, 'card-0-0');
  for (const page of [host, other]) {
    const lights = page.locator('quiz-frame-track .ember');
    await lights.first().waitFor();
    assert.equal(await lights.count(), 4);
  }
  await player.reload();
  await dial.waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const answer = control(player, 'answer');
  await answer.fill('Черновик');
  const deadline = await dial.evaluate(el => el.deadline);
  await toggle.click();
  assert.equal(await sparks.count(), 4);
  assert(await dial.isHidden());
  await toggle.click();
  assert.equal(await sparks.count(), 0);
  assert(await dial.isVisible());
  await toggle.click();
  assert.equal(await dial.evaluate(el => el.deadline), deadline);
  assert.equal(await answer.inputValue(), 'Черновик');
  await player.reload();
  await sparks.first().waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await answer.inputValue(), 'Черновик');
  assert(await other.locator('quiz-frame-track').isVisible());
  await control(player, 'send-answer').click();
  await player.getByText('Ответ отправлен').waitFor();
  assert.equal(await sparks.count(), 4);
  await control(host, 'reveal').click();
  await player.locator('.answer h2').waitFor();
  assert.equal(await sparks.count(), 0);
});

test('Ведущий видит аватар первого ответившего, а игрок называет вопрос вслух', async t => {
  const { base, browser, host } = await startGame(t);
  const first = await browser.newPage({ viewport: { width: 320, height: 568 } });
  const second = await browser.newPage();
  for (const [page, hero] of [[first, 10], [second, 0]]) {
    page.setDefaultTimeout(8000);
    await page.goto(base + '/play');
    await control(page, 'hero-' + hero).click();
    await control(page, 'player-name').waitFor();
  }
  const chooser = host.locator('.chooser');
  await openBoard(host);
  assert.equal(await chooser.count(), 0);
  await startTask(host, 'card-0-0');
  async function answer(page, text) {
    await control(page, 'answer').fill(text);
    await control(page, 'send-answer').click();
    await page.locator('#saved').getByText('Ответ отправлен').waitFor();
  }
  await answer(first, 'Снеговику');
  await answer(second, 'Деду Морозу');
  await control(host, 'reveal').click();
  await showAnswers(host);
  await host.locator('.review-card').filter({ hasText: 'Деду Морозу' }).getByRole('button').click();
  await control(host, 'review-board').click();
  await chooser.getByRole('img', { name: 'Пингвин' }).waitFor();
  await host.reload();
  await chooser.getByText('Пингвин', { exact: true }).waitFor();
  await first.getByText(/Назовите тему и цену вслух/).waitFor();
  assert.equal(await first.locator('#round-board button').count(), 0);
  await second.locator('#round-board .played').waitFor();
  assert.equal(await second.locator('.your-choice').count(), 0);
  await control(first, 'player-name').fill('Ира <b>');
  await control(first, 'save-name').click();
  await chooser.getByText('Ира <b>', { exact: true }).waitFor();

  await startTask(host, 'card-2-1');
  await answer(second, 'Мандарин');
  await control(host, 'reveal').click();
  await control(host, 'board').click();
  await chooser.getByRole('img', { name: 'Лиса' }).waitFor();
  await startTask(host, 'card-3-0');
  await control(host, 'reveal').click();
  await control(host, 'board').click();
  await control(host, 'card-3-0').waitFor();
  assert.equal(await chooser.count(), 0);
});

test('Игрок видит табло без управления, сыгранные вопросы и места после раунда', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true });
  player.setDefaultTimeout(7000);
  await player.goto(base + '/play');
  await control(player, 'hero-0').tap();
  await player.getByText('Вы в игре').waitFor();
  const board = player.getByRole('region', { name: 'Вопросы раунда' });
  assert.equal(await board.count(), 0);
  await control(player, 'player-name').fill('Ира');
  await openBoard(host);
  await board.waitFor();
  assert.equal(await control(player, 'player-name').inputValue(), 'Ира');
  for (const selector of ['.topic', '.price']) {
    assert.deepEqual(await board.locator(selector).allInnerTexts(), await host.locator(selector).allInnerTexts());
  }
  assert.equal(await board.locator('button, a, [tabindex], [data-action]').count(), 0);
  assert(await player.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth));
  await board.locator('.price').first().tap();
  assert.equal(await control(player, 'answer').count(), 0);
  const denied = await player.request.post(base + '/api/play', {
    headers: { origin: base }, data: { action: 'open', id: '0-0', round: 0, seconds: 30 }
  });
  assert.equal(denied.status(), 403);
  await startTask(host, 'card-0-0');
  await control(player, 'answer').waitFor();
  assert.equal(await board.count(), 0);
  await control(host, 'reveal').click();
  await control(host, 'board').click();
  await board.locator('.played').waitFor();
  await player.reload();
  await board.getByLabel('100 очков, сыграно').waitFor();
  assert.equal(await board.locator('.played').count(), 1);
  await control(host, 'finish').click();
  await player.getByRole('table', { name: 'Турнирная таблица' }).waitFor();
  assert.equal(await board.count(), 0);
  await control(host, 'restart').click();
  await board.waitFor();
  assert.equal(await board.locator('.played').count(), 0);
});

test('Настройки ведущего меняют набор, раунд и время для подключённого игрока',async t=>{
  const { base,browser,host }=await startGame(t);
  const guest=await browser.newPage();
  await guest.goto(base+'/play');
  await control(guest,'hero-3').click();
  await guest.getByText('Вы в игре').waitFor();
  await control(host,'settings').click();
  await control(host,'question-seconds').fill('47');
  await control(host,'quiz-file').setInputFiles(join(__dirname,'..','quiz-example.json'));
  await control(host,'save-settings').click();
  await control(host,'start').waitFor();
  await control(host,'start').click();
  await host.getByText('Музыкальное письмо').waitFor();
  await guest.getByText('Песни по описанию', { exact: true }).waitFor();
  await startTask(host, 'card-0-0');
  await control(guest,'answer').waitFor();
  assert.equal(await guest.locator('#progress').getAttribute('aria-valuemax'),'47');
  await control(host,'reveal').click();
  await host.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
  await control(host,'board').click();
  await control(host,'next-round').click();
  await guest.getByText('Итоги раунда').waitFor();
  assert.equal(await guest.locator('.standings tbody tr').count(),1);
  assert.equal(await guest.locator('.standings .competitor').innerText(),'Сова');
  await host.reload();
  await control(host,'continue').click();
  await host.getByText('Зимние традиции').waitFor();
  await guest.getByText('Праздничный стол', { exact: true }).waitFor();
  assert.equal(await guest.locator('.price').innerText(), '250');
  await startTask(host, 'card-0-0');
  await guest.getByText('Праздничный стол · 250 очков').waitFor();
  await control(guest,'answer').fill('Мандарин');
  await control(guest,'send-answer').click();
  await guest.getByText('Ответ отправлен').waitFor();
  await control(host,'reveal').click();
  await showAnswers(host);
  await control(host,'mark').click();
  await host.waitForFunction(()=>document.querySelectorAll('.score-number')[3].textContent==='250');
});

test('На табло 15 разных героев и их очки помещаются в один ряд', async t => {
  const { base, host } = await startGame(t);
  for (let hero = 0; hero < 15; hero++) {
    const first = await fetch(base + '/api/play');
    const cookie = first.headers.get('set-cookie').split(';')[0];
    const response = await fetch(base + '/api/play', {
      method: 'POST',
      headers: { origin: base, 'content-type': 'application/json', cookie },
      body: JSON.stringify({ action: 'join', hero })
    });
    assert.equal(response.status, 200);
  }
  const state = await (await fetch(base + '/api/host')).json();
  assert.equal(state.heroes.length, 15);
  assert.equal(state.heroes.filter(hero => hero.taken).length, 15);
  assert.equal(state.heroes[14].name, 'Белый медведь');

  await host.getByText('Подключились · 15 из 15').waitFor();
  await openBoard(host);
  const strip = host.locator('#players');
  for (const [width, height] of [[1203, 691], [1512, 982], [1024, 768]]) {
    await host.setViewportSize({ width, height });
    const fits = await strip.evaluate(list => {
      const portraits = [...list.querySelectorAll('.connected .portrait')];
      const scores = [...list.querySelectorAll('.connected .score-number')];
      const oneRow = items => items.length === 15 && items.every((item, i) => {
        const box = item.getBoundingClientRect();
        return box.width > 0 && box.top === items[0].getBoundingClientRect().top &&
          (!i || box.left >= items[i - 1].getBoundingClientRect().right);
      });
      return oneRow(portraits) && oneRow(scores) && list.scrollWidth <= list.clientWidth &&
        list.scrollHeight <= list.clientHeight;
    });
    assert(fits, `Портреты и очки должны быть видны без прокрутки при ${width}×${height}`);
  }
  const pencil = control(host, 'edit-score-14');
  assert.equal(await pencil.evaluate(el => getComputedStyle(el).opacity), '0');
  await strip.locator('li').last().hover();
  assert.equal(await pencil.evaluate(el => getComputedStyle(el).opacity), '1');
  await setScore(host, 14, 150);

  await host.setViewportSize({ width: 390, height: 844 });
  assert(await strip.evaluate(list => list.scrollWidth > list.clientWidth && list.scrollHeight <= list.clientHeight));
  await strip.locator('li').last().scrollIntoViewIfNeeded();
  await setScore(host, 14, -25);
  await setScore(host, 14, 100);
  await control(host, 'finish').click();
  await host.locator('.leader .winner-cup').waitFor();
  await host.locator('.standings').evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a => a.finished)));
  assert.equal(await host.locator('.standings tbody tr').count(), 15);
  for (const [width,height] of [[320,568], [1024,768], [1280,720]]) {
    await host.setViewportSize({width,height});
    const fits = await host.locator('main').evaluate(el =>
      el.scrollWidth <= el.clientWidth && (innerWidth < 700 || el.scrollHeight <= el.clientHeight));
    assert(fits, `Итоги для 15 игроков при ${width}×${height}`);
  }
});

test('Музыка включается и выключается в обоих режимах, таймер добавляет звуковой сигнал', async t => {
  const { browser, host } = await startGame(t);
  const offline = await browser.newPage();
  await offline.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  for (const page of [host, offline]) {
    const music = control(page, 'music');
    assert.equal(await music.getAttribute('aria-pressed'), 'false');
    await music.click();
    await page.waitForFunction(() => document.querySelector('[data-tid=music]').getAttribute('aria-pressed') === 'true');
    await page.waitForFunction(() => {
      const music = document.querySelector('#background-music');
      return !music.paused && music.currentTime > 0 && music.duration > 1500;
    });
    await music.click();
    assert.equal(await music.getAttribute('aria-pressed'), 'false');
  }
  await control(offline, 'music').click();
  await control(offline, 'frame-timer').click();
  await setSeconds(offline, '2');
  await control(offline, 'board').click();
  await startTask(offline, 'card-0-0');
  assert.equal(await offline.getByRole('timer').innerText(), '1');
  assert(await offline.locator('#timer-clock').evaluate(audio => audio.paused));
  await offline.waitForFunction(() => !document.querySelector('#timer-clock').paused);
  await control(offline, 'reveal').click();
  await control(offline, 'music').click();
});

test('Онлайн-таймер подаёт звук только на нуле', async t => {
  const { host } = await startGame(t);
  await control(host, 'frame-timer').click();
  await setSeconds(host, '3');
  await control(host, 'start').click();
  await host.evaluate(() => {
    window.sounds = [];
    document.addEventListener('playing', event => {
      window.sounds.push([event.target.id, document.querySelector('.countdown-time')?.textContent]);
    }, true);
  });
  await startTask(host, 'card-0-0');
  assert.equal(await host.locator('#timer-sparkler').count(), 0);
  assert.equal(await host.getByRole('timer').innerText(), '2');
  assert(await host.locator('#timer-clock').evaluate(audio => audio.paused));
  await host.waitForFunction(() => window.sounds.length > 0);
  assert.deepEqual(await host.evaluate(() => window.sounds), [['timer-clock', '0']]);
  assert.match(await host.locator('#timer-clock').getAttribute('src'), /timer-end\.wav$/);
  assert.equal(await host.locator('#timer-clock').evaluate(audio => audio.volume), 0.9);
  assert.equal(await host.locator('#timer-clock').evaluate(audio => audio.muted), false);
  await control(host, 'board').click();
  await startTask(host, 'card-0-1');
  await control(host, 'reveal').click();
  assert(await host.locator('#timer-clock').evaluate(audio => audio.paused));
});

test('По окончании времени ответ и вложение остаются скрыты до нажатия ведущего', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage();
  await player.goto(base + '/play');
  await control(player, 'hero-0').click();
  await setSeconds(host, '2');
  await control(host, 'start').click();
  await startTask(host, 'card-0-1');
  const frame = await host.locator('.question-window').boundingBox();
  await host.getByText('Время вышло', {exact:true}).waitFor();
  const stamp = await host.locator('.countdown-end').boundingBox();
  assert(stamp.width > frame.width / 2, 'Штамп занимает больше половины ширины окна вопроса');
  assert(Math.abs(stamp.x + stamp.width / 2 - frame.x - frame.width / 2) < 1);
  assert(Math.abs(stamp.y + stamp.height / 2 - frame.y - frame.height / 2) < 1);
  assert.deepEqual(await host.locator('.question-window').boundingBox(), frame);
  await player.locator('#answer:disabled').waitFor();
  assert(await player.getByText('Время вышло', {exact:true}).isVisible());
  assert.equal(await player.locator('quiz-frame-track').count(), 0);
  for (const [width, height] of [[390, 844], [320, 568], [1280, 720]]) {
    await player.setViewportSize({ width, height });
    const box = await player.locator('.question-window').boundingBox();
    const label = await player.locator('.countdown-end').boundingBox();
    const dx = label.x + label.width / 2 - (box.x + box.width / 2);
    const dy = label.y + label.height / 2 - (box.y + box.height / 2);
    assert(Math.abs(dx) < 1 && Math.abs(dy) < 1,
      `«Время вышло» смещено от центра вопроса при ${width}×${height} на ${dx}, ${dy} пикселей`);
  }
  for (const page of [host, player]) await page.reload();
  await host.getByText('Время вышло', {exact:true}).waitFor();
  assert.equal(await host.locator('.countdown-end:not(:empty)').count(), 1);
  assert(await host.locator('.answer').evaluate(el => el.inert));
  assert(await control(host, 'reveal').isVisible());
  const state = await player.evaluate(() => fetch('/api/play').then(r => r.json()));
  assert.equal(state.phase, 'open');
  assert.equal('correct' in state, false);
  assert.equal('media' in state, false);
  assert.equal((await player.request.get(base + '/revealed-attachment/' + state.question.turn + '/0')).status(), 403);
  const late = await player.evaluate(turn => fetch('/api/play', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({action:'answer',turn,text:'Поздний ответ'})}).then(r => r.status), state.question.turn);
  assert.equal(late, 409);
  await control(host, 'reveal').click();
  await host.locator('.answer:not([inert])').waitFor();
  await player.getByText('Время вышло · Правильный ответ', {exact:true}).waitFor();
  await player.locator('.question-asset').waitFor();
  assert.equal(await host.locator('.countdown-end:not(:empty)').count(), 0);
});

test('Ведущий восстанавливает демо-вопрос после F5 даже со старой оболочкой без элементов звука', async t => {
  const { host } = await startGame(t);
  const errors = [];
  host.on('pageerror', error => errors.push(error.message));
  await control(host,'start').click();
  await control(host,'settings').click();
  await control(host,'quiz-file').setInputFiles(join(__dirname,'..','demo.json'));
  await control(host,'save-settings').click();
  await host.getByText('Фильм, сериал или игра', {exact:true}).waitFor();
  await startTask(host, 'card-0-0');
  const prompt = await host.locator('.prompt > span').first().textContent();
  await host.route('**/host', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/\s*<audio id="timer-(?:sparkler|clock)"[^>]*><\/audio>/g, '');
    await route.fulfill({response, body});
  });
  await host.reload();
  await control(host,'reveal').waitFor();
  assert.equal(await host.locator('.prompt > span').first().textContent(), prompt);
  await control(host,'reveal').click();
  await host.locator('.answer:not([inert])').waitFor();
  await host.reload();
  await host.locator('.answer:not([inert])').waitFor();
  assert.equal(await host.locator('.answer h2').textContent(),'Матрица');
  assert.deepEqual(errors, []);
});

test('Громкость музыки меняется и сохраняется после обновления', async t => {
  const { host } = await startGame(t);
  const musicButton = control(host, 'music');
  const slider = control(host, 'music-volume');
  await musicButton.hover();
  assert(await slider.isVisible());
  await slider.fill('65');
  assert.equal(await host.locator('#background-music').evaluate(audio => audio.volume), 0.65);
  assert.equal(await host.locator('#music-volume-value').innerText(), '65%');
  await host.reload();
  await musicButton.waitFor();
  assert.equal(await slider.inputValue(), '65');
  assert.equal(await host.locator('#background-music').evaluate(audio => audio.volume), 0.65);
  await musicButton.focus();
  assert(await slider.isVisible());
});

test('Общий выключатель отключает музыку, звуки таймера и звук ответа', async t => {
  const { host } = await startGame(t);
  const sound = control(host, 'sound');
  await control(host, 'music').click();
  await host.waitForFunction(() => !document.querySelector('#background-music').paused);
  await sound.click();
  assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  assert(await host.locator('#background-music').evaluate(audio => audio.muted && !audio.paused));
  await control(host, 'start').click();
  await startTask(host, 'card-1-0');
  assert(await host.locator('#timer-clock').evaluate(audio => audio.muted));
  await control(host, 'reveal').click();
  await host.waitForFunction(() => document.querySelector('.media-stage audio')?.readyState >= 1);
  assert(await host.locator('.media-stage audio').evaluate(audio => audio.muted));
  await sound.click();
  assert.equal(await sound.getAttribute('aria-pressed'), 'false');
  assert.equal(await host.locator('#timer-clock').evaluate(audio => audio.muted), false);
  assert.equal(await host.locator('.media-stage audio').evaluate(audio => audio.muted), false);
});

test('После каждого вопроса короткий сигнал воспроизводится полностью', async t => {
  const { host } = await startGame(t);
  await setSeconds(host, '1');
  await control(host, 'start').click();
  for (const card of ['0-0', '0-1']) {
    await startTask(host, 'card-' + card);
    await host.waitForFunction(() => !document.querySelector('#timer-clock').paused);
    await host.waitForFunction(() => {
      const clock = document.querySelector('#timer-clock');
      return clock.ended && clock.duration > 0 && clock.duration < 1.5;
    });
    await control(host, 'board').click();
  }
});

test('Медиа загруженного пака доступны игроку вовремя и сохраняются при обновлении', async t => {
  const {base, browser, host} = await startGame(t);
  const source = JSON.stringify({schemaVersion:1,title:'Медиа',rounds:[{title:'Раунд',categories:[{title:'Тема',questions:[{id:'media',points:100,prompt:'Вопрос',answer:'Секретный ответ',questionMedia:[{type:'image',src:'media/q.jpg'}],answerMedia:[{type:'audio',src:'media/a.wav'}]}]}]}]});
  const fs=require('node:fs');
  const files={'media/q.jpg':fs.readFileSync(join(__dirname,'../media/winter-post.jpg')).toString('base64'),'media/a.wav':fs.readFileSync(join(__dirname,'../media/jingle-bells.wav')).toString('base64')};
  const load=await host.request.post(base+'/api/host',{headers:{origin:base},data:{action:'load',source,files}});
  assert.equal(load.status(),200);
  await host.reload();
  const player=await browser.newPage();
  await player.goto(base+'/play');
  await control(player,'hero-0').click();
  await control(host,'start').click();
  await startTask(host, 'card-0-0');
  await player.locator('img.question-asset').waitFor();
  let state=await (await player.request.get(base+'/api/play')).json();
  assert.equal(state.correct,undefined);
  assert.equal(state.media,undefined);
  assert.equal(JSON.stringify(state).includes('Секретный ответ'),false);
  assert.equal((await player.request.get(base+'/revealed-attachment/'+state.question.turn+'/0')).status(),403);
  assert.equal((await player.request.get(base+state.question.media[0].url)).status(),200);
  await player.reload();
  await player.locator('img.question-asset').waitFor();
  await host.reload();
  await host.locator('.question-media-stage img').waitFor();
  await control(host,'reveal').click();
  await player.locator('.track-play').waitFor();
  state=await (await player.request.get(base+'/api/play')).json();
  assert.equal(state.correct,'Секретный ответ');
  assert.equal((await player.request.get(base+state.media[0].url)).status(),200);
  const fragment=await player.request.get(base+state.media[0].url,{headers:{Range:'bytes=8-15'}});
  const bytes=Buffer.from(files['media/a.wav'],'base64');
  assert.equal(fragment.status(),206);
  assert.equal(fragment.headers()['content-range'],'bytes 8-15/'+bytes.length);
  assert.deepEqual(await fragment.body(),bytes.subarray(8,16));
  await player.reload();
  await player.locator('.track-play').waitFor();
});

test('Локальный пак показывает медиа вопроса до ответа и медиа ответа после него', async t => {
  const {browser}=await startGame(t);
  const page=await browser.newPage();
  await page.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  const source=JSON.stringify({schemaVersion:1,title:'Пак',rounds:[{title:'Раунд',categories:[{title:'Тема',questions:[{id:'q',points:100,prompt:'Вопрос',answer:'Ответ',questionMedia:[{type:'image',src:'media/winter-post.jpg'}],answerMedia:[{type:'audio',src:'media/jingle-bells.wav'}]}]}]}]});
  await control(page,'settings').click();
  await control(page,'quiz-file').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(source)});
  await control(page,'save-settings').click();
  await startTask(page, 'card-0-0');
  await page.waitForFunction(()=>document.querySelector('.question-media-stage img')?.naturalWidth>0);
  assert.equal(await page.locator('.answer').getAttribute('inert'),'');
  await control(page,'reveal').click();
  assert.equal(await page.locator('.question-media-stage').count(),0);
  await page.waitForFunction(()=>document.querySelector('.answer audio')?.readyState>=1);
});

test('Папка загруженного пака передаёт медиа на сервер', async t => {
  const fs=require('node:fs');
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'quiz-pack-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.mkdirSync(join(dir,'media'));
  fs.copyFileSync(join(__dirname,'../media/winter-post.jpg'),join(dir,'media','picture.jpg'));
  const source=JSON.stringify({schemaVersion:1,title:'Загрузка',rounds:[{title:'Раунд',categories:[{title:'Тема',questions:[{id:'q',points:100,prompt:'Вопрос',answer:'Ответ',questionMedia:[{type:'image',src:'media/picture.jpg'}]}]}]}]});
  fs.writeFileSync(join(dir,'quiz.json'),source);
  const {base,browser,host}=await startGame(t);
  await control(host,'settings').click();
  await control(host,'quiz-file').setInputFiles(join(dir,'quiz.json'));
  await control(host,'pack-folder').setInputFiles(dir);
  await control(host,'save-settings').click();
  await control(host,'start').click();
  const player=await browser.newPage(); await player.goto(base+'/play'); await control(player,'hero-0').click();
  await startTask(host, 'card-0-0');
  await player.waitForFunction(()=>document.querySelector('img.question-asset')?.naturalWidth>0);
  await host.reload();
  await host.waitForFunction(()=>document.querySelector('.question-media-stage img')?.naturalWidth>0);
});

test('Офлайн в окне начисления доступно несколько игроков без ответов и отдельная отмена',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  const strip=page.locator('#players');
  const mark=i=>control(page,'mark').nth(i);
  assert.equal(await strip.isVisible(),false);
  await control(page,'board').click();
  assert.equal(await strip.locator('li:visible').count(),6);
  await startTask(page, 'card-0-2');
  assert.equal(await strip.isVisible(),false);
  await control(page,'reveal').click();
  assert.equal(await strip.isVisible(),false);
  await showAnswers(page, 'Начислить баллы');
  assert.equal(await page.locator('.review-card').count(),6);
  assert.equal(await page.locator('.review-key,.review-card p,.unanswered').count(),0);
  assert.equal(await mark(0).innerText(),'Засчитать +300');
  await mark(0).click();
  await mark(1).click();
  assert.deepEqual(await page.locator('.review-card strong').allTextContents(),
    ['300 очк.','300 очк.', ...Array(4).fill('0 очк.')]);
  await page.keyboard.press('Escape');
  await page.locator('.review').waitFor({state:'detached'});
  assert(await page.locator('.answer h2').isVisible());
  await page.reload();
  await showAnswers(page, 'Начислить баллы');
  assert.equal(await mark(0).getAttribute('aria-pressed'),'true');
  assert.equal(await mark(1).getAttribute('aria-pressed'),'true');
  assert.equal(await strip.isVisible(),false);
  await mark(0).click();
  await control(page,'review-board').click();
  assert.deepEqual(await strip.locator('.score-number').allTextContents(),['0','300','0','0','0','0']);
  await startTask(page, 'card-0-2');
  await control(page,'reveal').click();
  await showAnswers(page, 'Начислить баллы');
  await mark(1).click();
  await control(page,'close-review').click();
  await control(page,'board').click();
  assert.deepEqual(await strip.locator('.score-number').allTextContents(),Array(6).fill('0'));
  await control(page,'finish').click();
  assert.equal(await strip.isVisible(),false);
});

test('Офлайн старое начисление одному игроку можно дополнить в узком окне', async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:375,height:667}});
  await page.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  await control(page,'board').click();
  await startTask(page,'card-0-0');
  await control(page,'reveal').click();
  await page.evaluate(()=>{
    const key='winter-quiz.game-session';
    const saved=JSON.parse(sessionStorage.getItem(key));
    delete saved.playerCount;
    saved.awards=[['0-0',{player:0,points:100}]];
    sessionStorage.setItem(key, JSON.stringify(saved));
  });
  await page.reload();
  await showAnswers(page,'Начислить баллы');
  assert.equal(await page.locator('.review').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
  assert.equal(await control(page,'mark').first().getAttribute('aria-pressed'),'true');
  await control(page,'mark').last().click();
  await control(page,'review-board').click();
  assert.deepEqual(await page.locator('#players .score-number').allTextContents(),['100','0','0','0','0','100']);
});

test('Два ведущих независимо проводят игры с телефонами, сменой пака и повторным входом', async t => {
  const base = await startServer(t);
  const browser = await chromium.launch({ channel:'chrome' });
  t.after(() => browser.close());
  async function newRoom() {
    const host = await browser.newPage();
    host.setDefaultTimeout(8000);
    await host.goto(base + '/rooms');
    await host.getByRole('button', {name:'Создать игру'}).click();
    await control(host,'start').waitFor();
    const id = host.url().split('/').pop();
    await control(host,'settings').click();
    await control(host,'settings-invite').click();
    const invite = await host.locator('#links a').first().getAttribute('href');
    assert.equal(new URL(invite).pathname, '/play/' + id);
    await control(host,'close-invite').click();
    await host.keyboard.press('Escape');
    return {host,id,invite};
  }
  const [a,b] = await Promise.all([newRoom(),newRoom()]);
  assert.notEqual(a.id,b.id);
  const guests = await browser.newContext();
  async function joinRoom(room) {
    const page = await guests.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base + new URL(room.invite).pathname);
    await control(page,'hero-0').click();
    await page.getByText('Вы в игре').waitFor();
    return page;
  }
  const [one,two] = await Promise.all([joinRoom(a),joinRoom(b)]);
  await setSeconds(a.host,'60');
  await setSeconds(b.host,'90');
  await control(a.host,'settings').click();
  await control(a.host,'quiz-file').setInputFiles(join(__dirname,'..','quiz-example.json'));
  await control(a.host,'save-settings').click();
  await a.host.getByRole('heading',{name:'Зимние письма'}).waitFor();
  await control(a.host,'start').click();
  await openBoard(b.host);
  await startTask(a.host,'card-0-0');
  await startTask(b.host,'card-0-0');
  const current = async page => (await (await page.request.get(base + '/api' + new URL(page.url()).pathname)).json()).question;
  const [first,second] = await Promise.all([current(one),current(two)]);
  assert.equal(first.duration,60);
  assert.equal(second.duration,90);
  assert.notEqual(first.turn,second.turn);
  const wrongTurn = await two.request.post(base + '/api/play/' + b.id, {
    headers:{origin:base}, data:{action:'answer',turn:first.turn,text:'Не тот вопрос'}
  });
  assert.equal(wrongTurn.status(),409);
  await control(one,'answer').fill('Сани');
  await control(one,'send-answer').click();
  await one.getByText('Ответ отправлен').waitFor();
  await control(two,'answer').fill('Письмо');
  await control(two,'send-answer').click();
  await two.getByText('Ответ отправлен').waitFor();
  await control(a.host,'reveal').click();
  await showAnswers(a.host);
  assert.equal(await a.host.locator('.review-card p').textContent(),'Сани');
  await control(a.host,'mark').click();
  await control(a.host,'review-board').click();
  await a.host.reload();
  await one.reload();
  await one.getByText('Ваш счёт · 100').waitFor();
  await two.reload();
  assert.equal(await control(two,'answer').inputValue(),'Письмо');
  await control(b.host,'reveal').click();
  await showAnswers(b.host);
  assert.equal(await b.host.locator('.review-card p').textContent(),'Письмо');
  assert.equal(await b.host.locator('.review-card strong').textContent(),'0 очк.');
  await a.host.goto(base+'/rooms');
  await a.host.getByRole('link',{name:new RegExp(a.id)}).click();
  await control(a.host,'next-round').click();
  await one.getByText('Итоги раунда').waitFor();
  assert.equal(await one.locator('.gain').innerText(),'+100');
  await control(a.host,'continue').click();
  await a.host.getByText('Праздничный стол').waitFor();
  await a.host.goto(base+'/rooms');
  a.host.once('dialog',dialog=>dialog.accept());
  await a.host.getByRole('button',{name:/Закрыть комнату/}).click();
  await one.getByText(/Комната закрыта/).waitFor();
  await control(b.host,'review-board').click();
  await two.getByText('Ваш счёт · 0').waitFor();
});

test('Один ведущий загружает в две комнаты разные паки с одинаковыми именами вложений', async t => {
  const base = await startServer(t);
  const lobby = await fetch(base + '/api/rooms');
  const cookie = lobby.headers.get('set-cookie').split(';')[0];
  const post = (route,data) => fetch(base + route, {
    method:'POST', headers:{origin:base,cookie,'content-type':'application/json'}, body:JSON.stringify(data)
  });
  async function play(title) {
    const {id} = await (await post('/api/rooms',{action:'create'})).json();
    const host = '/api/host/' + id;
    const image = {type:'image',src:'photo.jpg'};
    const question = {id:'q',points:100,prompt:title,answer:title,questionMedia:[image],answerMedia:[image]};
    const source = JSON.stringify({schemaVersion:1,title,rounds:[{title,categories:[{title,questions:[question]}]}]});
    const files = {'photo.jpg':Buffer.from(title).toString('base64')};
    assert.equal((await post(host,{action:'load',source,files})).status,200);
    const open = await (await post(host,{action:'open',round:0,id:'q',seconds:30})).json();
    assert.equal(open.question.prompt,title);
    return {id,host,title,turn:open.question.turn,media:open.question.media[0].url};
  }
  const [a,b] = await Promise.all([play('Зима'),play('Лето')]);
  for (const room of [a,b]) {
    assert.equal(await (await fetch(base + room.media)).text(),room.title);
  }
  assert.equal((await fetch(base + a.media.replace(a.id,b.id))).status,403);
  await post(a.host,{action:'lock',turn:a.turn});
  const answer = await (await fetch(base + '/api/play/' + a.id)).json();
  const other = await (await fetch(base + '/api/play/' + b.id)).json();
  assert.equal(answer.phase,'review');
  assert.equal(other.phase,'open');
  assert.equal(other.correct,undefined);
  await post('/api/rooms',{action:'close',id:a.id});
  assert.equal((await fetch(base + a.media)).status,404);
  assert.equal(await (await fetch(base + b.media)).text(),b.title);
});

test('Офлайн таблица переживает перезагрузку, показывает обгон и делит кубок', async t => {
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, reducedMotion: 'no-preference' });
  page.setDefaultTimeout(5000);
  await page.goto(require('node:url').pathToFileURL(join(__dirname, '..', 'index.html')).href);
  await control(page, 'settings').click();
  await control(page, 'quiz-file').setInputFiles(join(__dirname, '..', 'quiz-example.json'));
  await control(page, 'save-settings').click();
  await setScore(page, 0, 100);
  await control(page, 'next-round').click();
  await page.reload();
  await page.getByText('Итоги раунда').waitFor();
  assert.equal(await page.locator('.movement, .winner-cup').count(), 0);
  await control(page, 'continue').click();
  await page.reload();
  await setScore(page, 1, 200);
  await setScore(page, 5, 200);
  await control(page, 'finish').click();
  const podium = page.locator('.standings tbody tr');
  assert(await podium.first().evaluate(el => el.getAnimations().length > 0));
  await page.locator('.standings').evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a => a.finished)));
  assert.deepEqual(await podium.locator('.place').allTextContents(), ['1','1','3','4','4','4']);
  assert.deepEqual(await podium.locator('.total').allTextContents(), ['200','200','100','0','0','0']);
  assert.equal(await podium.locator('.winner-cup').count(), 2);
  assert.equal(await podium.first().locator('.up').innerText(), '▲1');
  assert.equal(await podium.nth(2).locator('.down').innerText(), '▼2');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await control(page, 'restart').waitFor();
  assert.equal(await podium.locator('.winner-cup').count(), 2);
  assert.equal(await page.locator('.standings').evaluate(el => el.getAnimations({subtree:true}).length), 0);
  await control(page, 'restart').click();
  await control(page, 'next-round').click();
  await page.getByText('У всех поровну').waitFor();
  assert.equal(await podium.locator('.movement, .leader').count(), 0);
});

test('Игрок меняет только своё имя, сохраняет очки и может вернуть имя героя', async t => {
  const { base, browser, host } = await startGame(t);
  const player = await browser.newPage({ viewport: { width: 320, height: 568 } });
  player.setDefaultTimeout(7000);
  await player.goto(base + '/play');
  const rename = name => player.evaluate(async name => {
    const response = await fetch('/api/play', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'rename', name, hero: 1 })
    });
    return response.status;
  }, name);
  await control(player, 'hero-0').waitFor();
  assert.equal(await rename('Ира'), 403);
  await control(player, 'hero-0').click();
  const input = control(player, 'player-name');
  const save = control(player, 'save-name');
  assert.equal(await input.getAttribute('placeholder'), 'Лиса');
  assert.equal(await input.inputValue(), '');
  assert.equal(await rename('а'.repeat(25)), 400);
  const name = 'Ира <b> & "Я"';
  await input.fill('  ' + name + '  ');
  await save.click();
  await player.locator('#role').getByText(name).waitFor();
  await player.reload();
  await input.waitFor();
  assert.equal(await input.inputValue(), name);
  assert.equal(await input.getAttribute('placeholder'), 'Лиса');
  await control(host,'settings').click();
  await control(host,'quiz-file').setInputFiles(join(__dirname,'..','quiz-example.json'));
  await control(host,'save-settings').click();
  await control(host,'start').click();
  const caption = host.locator('#players .player-nickname').first();
  await caption.getByText(name).waitFor();
  assert.equal(await control(host, 'edit-score-0').getAttribute('aria-label'), name + ', изменить счёт');
  await startTask(host,'card-0-0');
  await control(host,'reveal').click();
  await showAnswers(host);
  assert.equal(await host.locator('.review-card h3').innerText(), name);
  await control(host, 'oral-0').click();
  await host.locator('.review-card strong').getByText('100 очк.').waitFor();
  await control(host,'review-board').click();
  await control(host, 'next-round').click();
  for (const page of [player, host]) {
    await page.locator('.competitor-name').getByText(name).waitFor();
    assert.equal(await page.locator('.competitor-name b').count(), 0);
  }
  await control(host, 'continue').click();
  await input.fill('   ');
  await save.click();
  await player.locator('#role').getByText('Лиса').waitFor();
  assert.equal(await input.inputValue(), '');
  await player.getByText('Ваш счёт · 100').waitFor();
  await caption.waitFor({ state:'hidden' });
  assert.equal(await rename('  Саша   М.  '), 200);
  await caption.getByText('Саша М.').waitFor();
  const { heroes } = await (await fetch(base + '/api/host')).json();
  assert.equal(heroes[0].nickname, 'Саша М.');
  assert.equal(heroes[1].nickname, undefined);
  await control(host, 'finish').click();
  await player.locator('.leader .competitor-name').getByText('Саша М.').waitFor();
  await control(host, 'restart').click();
  await input.waitFor();
  assert.equal(await input.inputValue(), 'Саша М.');
});

test('Бонус до подсказки на телефоне, обычная цена после неё и мгновенная подсказка офлайн', async t => {
  const {base,browser,host} = await startGame(t);
  const first = await browser.newPage({viewport:{width:375,height:812}});
  const second = await browser.newPage();
  const offline = await browser.newPage({offline:true});
  const q = {id:'test',points:300,prompt:'Какой фрукт?',hint:'Оранжевый цитрус',answer:'Мандарин'};
  const pack = {schemaVersion:1,title:'Бонус',rounds:[{title:'Раунд',categories:[{title:'Праздник',questions:[q]}]}]};
  await offline.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  for (const page of [host,offline]) {
    await control(page,'settings').click();
    await control(page,'question-seconds').fill('11');
    await control(page,'quiz-file').setInputFiles({name:'quiz.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
    await control(page,'save-settings').click();
  }
  await startTask(offline,'card-0-0');
  assert.equal(await offline.locator('.question-note').textContent(),q.hint);
  await control(offline,'reveal').click();
  await showAnswers(offline,'Начислить баллы');
  assert.equal(await control(offline,'mark').first().textContent(),'Засчитать +300');

  for (const [i,player] of [first,second].entries()) {
    player.setDefaultTimeout(10000);
    await player.goto(base+'/play');
    await control(player,'hero-'+i).click();
    await player.getByText('Вы в игре').waitFor();
  }
  await control(host,'start').click();
  await startTask(host,'card-0-0');
  await first.locator('.question-note').filter({hasText:'+50%'}).waitFor();
  assert(!((await (await first.request.get(base+'/api/play')).text()).includes(q.hint)));
  await control(first,'answer').fill(q.answer);
  await control(first,'send-answer').click();
  await first.locator('#saved').filter({hasText:'+150'}).waitFor();
  await control(second,'answer').fill(q.answer);
  await first.reload();
  await first.locator('#saved').filter({hasText:'+150'}).waitFor();
  await Promise.all([host,first,second].map(page=>page.getByText(q.hint,{exact:true}).waitFor()));
  assert.equal(await control(second,'answer').inputValue(),q.answer);
  await control(second,'send-answer').click();
  await second.getByText('Ответ отправлен').waitFor();
  await control(host,'reveal').click();
  await showAnswers(host);
  const buttons = control(host,'mark');
  assert.deepEqual(await buttons.allTextContents(),['Засчитать +300 +150 бонус','Засчитать +300']);
  assert.equal(await host.locator('.review-card small').textContent(),'До подсказки · всего 450 очков (+50%)');
  await buttons.first().click();
  await host.getByText('450 очк.',{exact:true}).waitFor();
  await buttons.last().click();
  await host.getByText('300 очк.',{exact:true}).waitFor();
  await control(host,'review-board').click();
  await first.getByText('Ваш счёт · 450').waitFor();
  await second.getByText('Ваш счёт · 300').waitFor();
  await control(host,'finish').click();
  for (const page of [host,first,second]) {
    await page.locator('.standings .round-bonus').first().waitFor();
    assert.deepEqual(await page.locator('.standings .round-bonus').allTextContents(),['+150','0']);
    assert.deepEqual(await page.locator('.standings .gain').allTextContents(),['+450','+300']);
  }
  await first.reload();
  await first.locator('.standings [aria-current] .round-bonus').filter({hasText:'+150'}).waitFor();
});
