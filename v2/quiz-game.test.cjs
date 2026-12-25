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
      send('adjust', { hero: 0, delta: 100 });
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

test('Места, равенство, поправки и позднее подключение между раундами', () => {
  const source = readFileSync(join(__dirname, '..', 'quiz-example.json'), 'utf8');
  const game = new QuizGame(parseQuizPack(source), { online: true });
  for (const hero of game.heroes.slice(0, 3)) hero.taken = true;
  const send = (action, data) => game.act({ action, round: game.roundIndex, ...data });
  const standings = () => game.snapshot({ host: true }).standings;
  send('start');
  assert.throws(() => send('continue'));
  send('adjust', { hero: 2, delta: 100 });
  send('adjust', { hero: 1, delta: -100 });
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
  send('adjust', { hero: 0, delta: 100 });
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
