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

async function setSeconds(host, seconds) {
  await control(host,'settings').click();
  await control(host,'question-seconds').fill(seconds);
  await control(host,'save-settings').click();
}

async function openBoard(host) {
  await control(host,'start').click();
  await control(host,'card-0-0').waitFor();
  assert.equal(await host.locator('.price').count(),9);
  assert.deepEqual(await host.locator('.topic').allTextContents(),['Зимняя почта','Песни по ТЗ','Традиции']);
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
  const host = await browser.newPage();
  host.setDefaultTimeout(12000);
  await host.goto(base + '/host');
  return { base, browser, host };
}

test('Праздничный фон доступен на игровом поле', async t => {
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
  assert.equal(await host.locator('body').evaluate(el => getComputedStyle(el, '::before').backgroundSize), 'contain');
  const footerPosition = await host.locator('footer').evaluate(el => {
    const bounds = el.getBoundingClientRect();
    const frameHeight = Math.min(innerHeight, innerWidth * 910 / 1728);
    return { bottom: bounds.bottom, frameBottom: (innerHeight + frameHeight) / 2,
      center: (bounds.left + bounds.right) / 2, screenCenter: innerWidth / 2,
      before: getComputedStyle(el, '::before').content, after: getComputedStyle(el, '::after').content };
  });
  assert(footerPosition.bottom < footerPosition.frameBottom, 'Кнопки должны оставаться внутри рамки');
  assert(Math.abs(footerPosition.center - footerPosition.screenCenter) < 2, 'Кнопки должны оставаться по центру');
  assert.equal(footerPosition.before, 'none');
  assert.equal(footerPosition.after, 'none');
  await control(host, 'fullscreen').click();
  await host.waitForFunction(() => !document.fullscreenElement);
  await startTask(host, 'card-0-0');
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
  assert.equal((await fetch(base + '/host', {headers:auth})).status, 200);
  const guest = await fetch(base + '/api/play');
  assert.equal((await fetch(base + '/quiz-example.json')).status, 403);
  assert.match(guest.headers.get('set-cookie'), /; Secure/i);
  const cookie = guest.headers.get('set-cookie').split(';')[0];
  const join = {action:'join', hero:0};
  assert.equal((await post('/api/play',join,{cookie, origin:base})).status, 403);
  assert.equal((await post('/api/play',join,{cookie, origin:'https://other.example'})).status, 403);
  assert.equal((await post('/api/play',join,{cookie})).status, 200);
  const open = {action:'open', round:0, id:'1-0', seconds:30};
  assert.equal((await post('/api/host',open,{})).status, 401);
  const game = await (await post('/api/host',open,auth)).json();
  assert.deepEqual(game.invites, [origin + '/play']);
  const turn = game.question.turn;
  assert.equal(game.phase,'open');
  assert(game.question.deadline>game.now);
  assert.equal((await post('/api/play',{action:'answer',turn,text:'Jingle Bells'},{cookie})).status, 200);
  const review = await (await post('/api/host',{action:'lock',turn},auth)).json();
  assert.equal(review.answers[0], 'Jingle Bells');
  assert.equal((await fetch(base + review.media[0].url)).status, 401);
  assert.equal((await fetch(base + review.media[0].url,{headers:auth})).status, 200);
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
  await audio.waitFor();
  const playerBox = await audio.boundingBox();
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
  assert.deepEqual(await audio.boundingBox(),playerBox);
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

test('У ведущего обложка и табло V1, запуск без телефонов и вложения всех трёх типов', async t => {
  const { base, browser, host } = await startGame(t);
  const offline = await browser.newPage({offline:true});
  await offline.goto(require('node:url').pathToFileURL(join(__dirname,'..','index.html')).href);
  const errors=[];
  host.on('pageerror', error => errors.push(error.message));
  await control(host,'start').waitFor();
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
  assert.equal(await host.locator('.portrait:visible').count(),0);
  assert.equal(await host.locator('h1').innerText(),await offline.locator('h1').innerText());
  assert.equal(await control(offline,'invite').count(),0);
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
  await host.locator('#players li').first().hover();
  await control(host,'score-up-0').click();
  await checkScore(100);
  await host.reload();
  await checkScore(100);
  await control(host,'score-down-0').click();
  await checkScore(0);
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
  await startTask(host, 'card-0-0');
  await control(guest,'answer').waitFor();
  assert.equal(await guest.locator('#progress').getAttribute('aria-valuemax'),'47');
  await control(host,'reveal').click();
  await host.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
  await control(host,'board').click();
  await control(host,'next-round').click();
  await host.getByText('Зимние традиции').waitFor();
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

test('В игре могут участвовать 15 разных героев', async t => {
  const base = await startServer(t);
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
  await setSeconds(offline, '1');
  await control(offline, 'board').click();
  await startTask(offline, 'card-0-0');
  assert(await offline.locator('#timer-clock').evaluate(audio => audio.paused));
  await offline.waitForFunction(() => !document.querySelector('#timer-clock').paused);
  await control(offline, 'reveal').click();
  await control(offline, 'music').click();
});

test('Онлайн-таймер молчит во время вопроса и подаёт сигнал по окончании времени', async t => {
  const { host } = await startGame(t);
  await setSeconds(host, '2');
  await control(host, 'start').click();
  await startTask(host, 'card-0-0');
  assert.equal(await host.locator('#timer-sparkler').count(), 0);
  assert(await host.locator('#timer-clock').evaluate(audio => audio.paused));
  await host.waitForFunction(() => !document.querySelector('#timer-clock').paused);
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
  await host.getByText('Время вышло', {exact:true}).waitFor();
  await player.locator('#answer:disabled').waitFor();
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
  await player.locator('audio.question-asset').waitFor();
  state=await (await player.request.get(base+'/api/play')).json();
  assert.equal(state.correct,'Секретный ответ');
  assert.equal((await player.request.get(base+state.media[0].url)).status(),200);
  await player.reload();
  await player.locator('audio.question-asset').waitFor();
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
