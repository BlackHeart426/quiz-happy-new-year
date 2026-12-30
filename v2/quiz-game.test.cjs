const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
require('../quiz-game.js');
require('../quiz-pack.js');

test('Одинаковые действия ведущего дают одинаковые раунды, сыгранные вопросы и счёт', () => {
  const source = readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8');

  function play(online) {
    const game = new QuizGame(parseQuizPack(source), { online });
    if (online) game.heroes[0].taken = true;
    const steps = [];
    function send(action, data = {}) {
      game.act({ action, round: game.roundIndex, turn: game.current?.turn, ...data });
      const { phase, roundIndex, used, heroes, marked } = game.snapshot({ host: true });
      steps.push({ phase, roundIndex, used, marked, score: heroes[0].score });
    }

    send('start');
    for (const round of game.pack.rounds) {
      const { id, points } = round.topics[0].cards[0];
      send('open', { id, seconds: 30 });
      send('board');
      assert(!steps.at(-1).used.includes(id));
      send('open', { id, seconds: 30 });
      send('lock');
      const before = steps.at(-1).score;
      send('mark', { hero: 0, correct: true });
      send('mark', { hero: 0, correct: true });
      assert.equal(steps.at(-1).score, before + points);
      send('mark', { hero: 0, correct: false });
      assert.equal(steps.at(-1).score, before);
      send('board');
      send('set-score', { hero: 0, score: before + 125 });
      assert.equal(steps.at(-1).score, before + 125);
      send('advance');
      if (round !== game.pack.rounds.at(-1)) {
        assert.equal(steps.at(-1).phase, 'results');
        send('continue');
      }
    }
    assert.equal(steps.at(-1).phase, 'finish');
    send('restart');
    assert.deepEqual(steps.at(-1), steps[0]);
    return steps;
  }

  assert.deepEqual(play(true), play(false));
});

test('На табло игрока только темы, цены и отметки текущего раунда', () => {
  const source = readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8');
  const game = new QuizGame(parseQuizPack(source), { online: true });
  game.heroes[0].taken = true;
  const player = () => game.snapshot({ host: false, hero: 0 });
  const send = (action, data) => game.act({ action, round: game.roundIndex, turn: game.current?.turn, ...data });
  assert.equal(player().topics, undefined);
  send('start');
  assert.equal(game.snapshot({ host: false }).topics, undefined);
  assert.equal(player().rounds, undefined);
  assert.deepEqual(player().topics, [{ title: 'Песни по описанию', cards: [{ points: 100, played: false }] }]);
  send('open', { id: 'sleigh-bells', seconds: 30 });
  assert.equal(player().topics, undefined);
  send('board');
  assert.equal(player().topics[0].cards[0].played, false);
  send('open', { id: 'sleigh-bells', seconds: 30 });
  send('lock');
  send('board');
  assert.equal(player().topics[0].cards[0].played, true);
  send('advance');
  assert.equal(player().topics, undefined);
  assert.deepEqual(player().standings, game.snapshot({ host: true }).standings);
  send('continue');
  assert.deepEqual(player().topics, [{ title: 'Праздничный стол', cards: [{ points: 250, played: false }] }]);
});

test('Следующий вопрос выбирает первый ответивший независимо от исправлений и зачёта', () => {
  const pack = parseQuizPack(readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8'));
  const game = new QuizGame(pack, { online: true });
  game.heroes[0].taken = game.heroes[2].taken = true;
  const host = () => game.snapshot({ host: true });
  const send = (action, data) => game.act({ action, round: game.roundIndex, turn: game.current?.turn, ...data });
  send('start');
  assert.equal(host().chooser, undefined);
  send('open', { id: 'sleigh-bells', seconds: 30 });
  const { turn } = game.current;
  assert.throws(() => game.submitAnswer(0, turn, '  '));
  assert.throws(() => game.submitAnswer(0, 'старый вопрос', 'ответ'));
  game.submitAnswer(2, turn, 'Не знаю');
  game.submitAnswer(0, turn, game.current.card.answer);
  game.submitAnswer(2, turn, 'Другой ответ');
  assert.equal(host().chooser, undefined);
  send('lock');
  send('mark', { hero: 0, correct: true });
  send('board');
  assert.equal(host().chooser, undefined, 'В раунде больше нет карточек');
  send('advance');
  send('continue');
  assert.equal(host().chooser, 2);
  assert.equal(game.snapshot({ host: false, hero: 2 }).chooser, 2);
  assert.equal(game.snapshot({ host: false, hero: 0 }).chooser, undefined);
  send('open', { id: 'fruit', seconds: 30 });
  send('board');
  assert.equal(host().chooser, 2, 'Выход без розыгрыша сохраняет очередь');
  send('restart', { fromBoard: true });
  assert.equal(host().started, true);
  assert.equal(host().chooser, undefined);
});

test('Ведущий задаёт общий счёт только участнику на табло текущего раунда', () => {
  const game = new QuizGame(parseQuizPack(readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8')), { online: true });
  game.heroes[0].taken = true;
  const setScore = (score, hero = 0, round = 0) => game.act({ action: 'set-score', hero, round, score });
  assert.throws(() => setScore(50));
  game.act({ action: 'start' });
  setScore(150);
  setScore(-12.5);
  setScore(-12.5);
  for (const value of [null, '', '25', NaN, Infinity, 1.25]) assert.throws(() => setScore(value));
  assert.throws(() => setScore(50, 1));
  assert.throws(() => setScore(50, 0, 1));
  assert.deepEqual(game.scores().slice(0, 2), [-12.5, 0]);
  game.act({ action: 'advance', round: 0 });
  assert.throws(() => setScore(50));
});

test('Места, равенство, поправки и позднее подключение между раундами', () => {
  const source = readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8');
  const game = new QuizGame(parseQuizPack(source), { online: true });
  for (const hero of game.heroes.slice(0, 3)) hero.taken = true;
  const send = (action, data) => game.act({ action, round: game.roundIndex, ...data });
  const standings = () => game.snapshot({ host: true }).standings;
  send('start');
  assert.throws(() => send('continue'));
  send('set-score', { hero: 2, score: 100 });
  send('set-score', { hero: 1, score: -100 });
  send('advance');
  assert.deepEqual(standings().map(row => row.hero), [2, 0, 1]);
  assert.throws(() => send('advance'));
  assert.throws(() => send('open', { id: 'sleigh-bells', seconds: 30 }));
  send('continue');
  assert.throws(() => send('continue'));
  game.heroes[4].taken = true;
  send('open', { id: 'fruit', seconds: 30 });
  const turn = game.current.turn;
  send('lock', { turn });
  send('mark', { turn, hero: 1, correct: true });
  send('board', { turn });
  send('set-score', { hero: 0, score: 100 });
  send('advance');
  const result = standings();
  assert.deepEqual(result.map(row => row.hero), [1, 2, 0, 4]);
  assert.deepEqual(result.map(row => row.rank), [1, 2, 2, 4]);
  assert.deepEqual(result.map(row => row.previousRank), [3, 1, 2, undefined]);
  assert.deepEqual(result.map(row => row.gained), [250, 0, 100, 0]);
  assert.deepEqual(game.snapshot({ host: false, hero: 1 }).standings, result);
  send('restart');
  send('advance');
  assert(standings().every(row => row.rank === 1 && !row.previousRank && !row.score && !row.gained));
});

test('Подсказка и бонус 50% зависят от времени последнего изменения ответа на сервере', t => {
  let now = 100000;
  t.mock.method(Date,'now',() => now);
  const raw = readFileSync(join(__dirname, '..', 'novogodniy-kviz', 'quiz.json'), 'utf8');
  const game = new QuizGame(parseQuizPack(raw), {online:true});
  for (const hero of game.heroes.slice(0,5)) hero.taken = true;
  game.open('grinch',30);
  const turn = game.current.turn;
  const host = () => game.snapshot({host:true});
  const phone = hero => game.snapshot({host:false,hero});
  const hint = game.current.card.hint;
  assert.equal(host().question.hintAt,114500);
  assert.equal(phone(0).question.hintBonus,150);
  assert(!JSON.stringify(host()).includes(hint));
  assert(!JSON.stringify(phone(0)).includes(hint));
  now = 114499;
  game.submitAnswer(0,turn,'Ктоград');
  game.submitAnswer(1,turn,'Черновик');
  game.submitAnswer(4,turn,'Неверный ответ');
  assert.equal(phone(0).ownBonus,150);
  assert.equal(phone(2).ownBonus,0);
  assert.equal(phone(2).bonuses,undefined);
  assert.equal(phone(0).heroes[0].score,0);
  now++;
  assert.equal(phone(0).question.hint,hint);
  assert.equal(host().question.hint,hint);
  game.submitAnswer(0,turn,' Ктоград ');
  game.submitAnswer(1,turn,'Ктоград');
  game.submitAnswer(2,turn,'Ктоград');
  assert.equal(phone(0).ownBonus,150);
  assert.equal(phone(1).ownBonus,0);
  assert.equal(phone(2).ownBonus,0);
  now = game.current.deadline;
  assert.throws(()=>game.submitAnswer(0,turn,'Поздно'),/закрыт/);
  game.act({action:'lock',turn});
  const mark = (hero, correct) => game.act({action:'mark',turn,hero,correct});
  for(const hero of [0,1,2,3]) mark(hero,true);
  mark(0,true);
  assert.deepEqual(game.scores().slice(0,5),[450,300,300,300,0]);
  mark(0,false);
  assert.equal(game.scores()[0],0);
  mark(0,true);
  game.act({action:'board',turn});
  game.act({action:'advance',round:0});
  assert.equal(host().standings[0].gained,450);
  assert.deepEqual(host().standings.map(row => row.roundBonus),[150,0,0,0,0]);
  assert.deepEqual(phone(1).standings,host().standings);
  assert.equal(phone(0).standings[0].score,450);
});

test('Бонусы в итогах суммируются только за текущий раунд и только по зачтённым ответам', () => {
  const raw = readFileSync(join(__dirname,'..','dachnyy-kviz','quiz.json'),'utf8');
  const game = new QuizGame(parseQuizPack(raw), {online:true});
  game.heroes[0].taken = game.heroes[1].taken = true;
  const play = (index, cancel = false) => {
    const card = game.pack.rounds[game.roundIndex].topics[0].cards[index];
    game.open(card.id,30);
    const {turn} = game.current;
    for (const hero of [0,1]) game.submitAnswer(hero,turn,card.answer);
    game.act({action:'lock',turn});
    for (const hero of [0,1]) game.act({action:'mark',turn,hero,correct:true});
    if (cancel) game.act({action:'mark',turn,hero:1,correct:false});
    game.act({action:'board',turn});
  };
  const totals = () => game.snapshot({host:true}).standings.map(
    ({hero,gained,roundBonus,score}) => [hero,gained,roundBonus,score]);
  play(0);
  play(2,true);
  game.act({action:'set-score',hero:1,score:250,round:0});
  game.act({action:'advance',round:0});
  assert.deepEqual(totals(),[[0,600,200,600],[1,250,50,250]]);
  game.act({action:'continue',round:0});
  play(1);
  game.act({action:'advance',round:1});
  assert.deepEqual(totals(),[[0,300,100,900],[1,300,100,550]]);
  game.act({action:'continue',round:1});
  game.act({action:'advance',round:2});
  assert.deepEqual(totals(),[[0,0,0,900],[1,0,0,550]]);
});

test('Каждая карточка обоих квизов даёт бонус онлайн и сразу показывает подсказку офлайн', t => {
  let now = 100000;
  t.mock.method(Date,'now',() => now);
  for (const id of ['novogodniy-kviz','dachnyy-kviz']) {
    const pack = parseQuizPack(readFileSync(join(__dirname,'..',id,'quiz.json'),'utf8'));
    const online = new QuizGame(pack,{online:true});
    const offline = new QuizGame(pack,{online:false});
    let count = 0;
    for (const [index,round] of pack.rounds.entries()) {
      online.roundIndex = offline.roundIndex = index;
      for (const card of round.topics.flatMap(topic => topic.cards)) {
        const label = id + ' / ' + card.id;
        assert.ok(card.hint, label);
        offline.open(card.id,30);
        const local = offline.snapshot({host:true}).question;
        assert.equal(local.hint,card.hint,label);
        assert.equal(local.hintBonus,undefined,label);
        online.open(card.id,30);
        const question = online.snapshot({host:false,hero:0}).question;
        assert.equal(question.hint,undefined,label);
        assert.equal(question.hintBonus,card.points/2,label);
        const {turn} = question;
        online.submitAnswer(0,turn,card.answer);
        now += 14500;
        assert.equal(online.snapshot({host:false,hero:1}).question.hint,card.hint,label);
        online.submitAnswer(1,turn,card.answer);
        const before = online.scores();
        online.act({action:'lock',turn});
        for (const hero of [0,1]) online.act({action:'mark',turn,hero,correct:true});
        assert.equal(online.scores()[0]-before[0],card.points*1.5,label);
        assert.equal(online.scores()[1]-before[1],card.points,label);
        count++;
      }
    }
    assert.equal(count,64,id);
  }
});

test('Вопросы без подсказки в пользовательском паке сохраняют обычную цену', () => {
  const pack = parseQuizPack(readFileSync(join(__dirname,'..','quiz-example.json'),'utf8'));
  const game = new QuizGame(pack,{online:true});
  const card = pack.rounds[0].topics[0].cards[0];
  game.open(card.id,30);
  const {turn,hintBonus} = game.snapshot({host:true}).question;
  assert.equal(hintBonus,undefined);
  game.submitAnswer(0,turn,card.answer);
  game.act({action:'lock',turn});
  game.act({action:'mark',turn,hero:0,correct:true});
  assert.equal(game.scores()[0],card.points);
});
