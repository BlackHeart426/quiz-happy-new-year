const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const control = (page, id) => page.locator('[data-tid="' + id + '"]');

async function showAnswers(host) {
  await control(host, 'show-answers').waitFor();
  assert(await host.locator('.answer h2').isVisible());
  assert.equal(await host.locator('.review-card').count(), 0);
  await control(host, 'show-answers').click();
  await host.getByRole('dialog', {name:'Ответы игроков'}).waitFor();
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
  await control(host, 'card-1-0').click();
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
  await control(host, 'card-2-1').click();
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
  await showAnswers(host);
  await host.locator('.review-card').filter({hasText: 'Мандарин'}).waitFor();
  assert.equal(await host.locator('.review-card').count(), 2);
  assert.equal(await host.locator('.review-card').first().locator('p').textContent(), 'Мандарин');
  assert.equal(await host.locator('.unanswered p').textContent(), 'Без ответа');
  assert.equal(await host.locator('.unanswered button').count(), 0);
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

test('Четыре игрока видят одинаковый счёт после исправления и задержки сети', async t => {
  const { browser, host } = await startGame(t);
  await control(host,'invite').click();
  const invitation = await host.locator('.invitation a').first().getAttribute('href');
  const players = await Promise.all([360, 375, 390, 430].map(async (width, index) => {
    const player = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true });
    await player.goto(invitation);
    await control(player, 'hero-' + index).tap();
    await player.getByText('Вы в игре').waitFor();
    return player;
  }));
  await host.getByText('Выбрали героя: 4 из 6').waitFor();
  await control(host,'close-invite').click();
  await openBoard(host);
  await control(host, 'card-1-0').click();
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
  assert.deepEqual(await host.locator('.score-number').allTextContents(), ['100','0','100','0','0','0']);
  await Promise.all(players.map(async page => {
    await page.locator('.scores strong').first().waitFor();
    assert.deepEqual(await page.locator('.scores strong').allTextContents(), ['100', '0', '100', '0']);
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
  await control(host,'invite').click();
  await host.getByText('Выбрали героя: 1 из 6').waitFor();
  await control(host,'close-invite').click();
  await openBoard(host);
  await control(host, 'card-1-0').click();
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
  assert.equal(await host.locator('h1').innerText(),await offline.locator('h1').innerText());
  assert.equal(await control(offline,'invite').count(),0);
  await control(offline,'board').click();
  await openBoard(host);
  assert.deepEqual(await host.locator('.board-grid').boundingBox(),await offline.locator('.board-grid').boundingBox());
  assert.deepEqual(await host.locator('.price').allTextContents(),await offline.locator('.price').allTextContents());
  assert.equal((await (await host.request.get(base+'/api/host')).json()).question,null);
  await control(host,'invite').click();
  await host.getByText('Выбрали героя: 0 из 6').waitFor();
  await control(host,'close-invite').click();
  await control(host,'card-2-2').click();
  await control(host,'reveal').waitFor();
  assert.equal(await host.locator('.countdown-track .ember span').count(),44);
  await control(host,'board').click();
  await control(host,'card-2-2').waitFor();
  assert(await control(host,'card-2-2').isEnabled());
  for (const [id,tag] of [['0-1','img'],['2-0','video'],['1-0','audio']]) {
    await control(host,'card-'+id).click();
    await control(host,'reveal').click();
    await host.waitForFunction(tag=>{
      const media=document.querySelector('.media-stage '+tag);
      return media && (tag==='img' ? media.naturalWidth>0 : media.readyState>=1);
    },tag);
    await control(host,'board').click();
    await control(host,'card-'+id).waitFor();
    assert(await control(host,'card-'+id).isDisabled());
  }
  await control(host,'card-2-2').click();
  await control(host,'reveal').click();
  await host.locator('.answer:not([inert])').waitFor();
  assert(await control(host,'show-answers').isHidden());
  const checkScore = value=>host.waitForFunction(value=>document.querySelector('.score-number').textContent===value,String(value));
  await control(host,'award-0').click();
  await checkScore(300);
  await control(host,'undo-award').click();
  await checkScore(0);
  await host.locator('#players li').first().hover();
  await control(host,'score-up-0').click();
  await checkScore(100);
  await host.reload();
  await checkScore(100);
  await control(host,'score-down-0').click();
  await checkScore(0);
  await control(host,'board').click();
  await control(host,'finish').click();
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
  await host.getByText('Музыкальное письмо').waitFor();
  await control(host,'card-0-0').click();
  await control(guest,'answer').waitFor();
  assert.equal(await guest.locator('#progress').getAttribute('aria-valuemax'),'47');
  await control(host,'reveal').click();
  await host.waitForFunction(()=>document.querySelector('audio')?.readyState>=1);
  await control(host,'board').click();
  await control(host,'next-round').click();
  await host.getByText('Зимние традиции').waitFor();
  await control(host,'card-0-0').click();
  await guest.getByText('Праздничный стол · 250 очков').waitFor();
  await control(guest,'answer').fill('Мандарин');
  await control(guest,'send-answer').click();
  await guest.getByText('Ответ отправлен').waitFor();
  await control(host,'reveal').click();
  await showAnswers(host);
  await control(host,'mark').click();
  await host.waitForFunction(()=>document.querySelectorAll('.score-number')[3].textContent==='250');
});
