// Одни правила для локальной партии в браузере и сетевой партии на сервере.
globalThis.QuizGame = class QuizGame {
  constructor(pack, { online }) {
    this.online = online;
    const names = ['Лиса', 'Заяц', 'Медведь', 'Сова', 'Снегирь', 'Ёж'];
    if (online) names.push('Белка', 'Волк', 'Олень', 'Енот', 'Пингвин', 'Красная панда', 'Кот', 'Собака', 'Белый медведь');
    this.heroes = names.map(name => ({ name, taken: !online }));
    this.started = false;
    this.duration = 30;
    this.reset(pack);
  }

  reset(pack) {
    this.pack = pack;
    this.roundIndex = 0;
    this.phase = 'board';
    this.current = null;
    this.used = new Set();
    this.awards = new Map();
    this.adjustments = this.heroes.map(() => 0);
    this.previousStandings = [];
  }

  open(id, seconds, deadline = Date.now() + (seconds - 1) * 1000) {
    const topics = this.pack.rounds[this.roundIndex].topics;
    const row = topics.findIndex(topic => topic.cards.some(card => card.id === id));
    const topic = topics[row];
    const col = topic?.cards.findIndex(card => card.id === id);
    const card = topic?.cards[col];
    check(card && (!this.online || !this.used.has(id)), 409, 'Вопрос недоступен.');
    check(Number.isInteger(seconds) && seconds >= 1 && seconds <= 600, 400, 'Укажите от 1 до 600 секунд.');
    this.duration = seconds;
    this.current = { row, col, card, category: topic.title, turn: this.online ? crypto.randomUUID() : id, deadline, answers: {} };
    this.started = true;
    this.phase = 'open';
  }

  act(data) {
    const { current, phase, heroes } = this;
    const validHero = Number.isInteger(data.hero) && data.hero >= 0 && data.hero < heroes.length;
    const sameTurn = current && data.turn === current.turn;
    switch (data.action) {
      case 'start':
        check(phase === 'board', 409, 'Обновите табло.');
        this.started = true;
        break;
      case 'adjust':
        check(validHero && [100, -100].includes(data.delta), 400, 'Неверная поправка счёта.');
        this.adjustments[data.hero] += data.delta;
        break;
      case 'open':
        check(phase === 'board' && data.round === this.roundIndex, 409, 'Обновите табло.');
        this.open(data.id, data.seconds);
        break;
      case 'lock':
        check(sameTurn, 409, 'Вопрос уже сменился.');
        this.used.add(current.card.id);
        this.phase = 'review';
        break;
      case 'mark': {
        check(phase === 'review' && sameTurn, 409, 'Проверка завершена.');
        check(validHero && typeof data.correct === 'boolean', 400, 'Выберите участника.');
        const { id, points } = current.card;
        const marked = new Set(this.awards.get(id)?.players);
        if (data.correct === marked.has(data.hero)) break;
        if (data.correct) marked.add(data.hero);
        else marked.delete(data.hero);
        if (marked.size) this.awards.set(id, { players: [...marked], points });
        else this.awards.delete(id);
        break;
      }
      case 'board':
        check(sameTurn, 409, 'Вопрос уже сменился.');
        check(phase !== 'open' || !Object.keys(current.answers).length, 409, 'Уже есть ответы. Сначала покажите правильный ответ.');
        this.current = null;
        this.phase = 'board';
        break;
      case 'advance':
        check(phase === 'board' && data.round === this.roundIndex, 409, 'Раунд уже сменился.');
        this.phase = this.roundIndex + 1 < this.pack.rounds.length ? 'results' : 'finish';
        break;
      case 'continue':
        check(phase === 'results' && data.round === this.roundIndex, 409, 'Раунд уже сменился.');
        this.previousStandings = this.standings(this.scores()).map(({ hero, score, rank }) => ({ hero, score, rank }));
        this.roundIndex++;
        this.phase = 'board';
        break;
      case 'restart':
        check(phase === 'finish', 409, 'Игра ещё идёт.');
        this.reset(this.pack);
        break;
      default: check(false, 400, 'Неизвестное действие.');
    }
  }

  scores() {
    const scores = [...this.adjustments];
    for (const award of this.awards.values()) {
      for (const player of award.players) scores[player] += award.points;
    }
    return scores;
  }

  standings(scores) {
    const previous = new Map(this.previousStandings?.map(row => [row.hero, row]));
    // Новые участники стартуют после тех, кто уже был в таблице.
    const players = new Set([...previous.keys(), ...scores.keys()]);
    const rows = [];
    for (const hero of players) {
      const score = scores[hero];
      if (!this.heroes[hero].taken && !score) continue;
      const old = previous.get(hero);
      rows.push({
        hero, score, order: rows.length, previousRank: old?.rank,
        gained: this.previousStandings === null ? null : score - (old?.score ?? 0)
      });
    }
    // При равном счёте сохраняем прежний порядок и делим место (1, 1, 3).
    rows.sort((a, b) => b.score - a.score);
    rows.forEach((row, i) => {
      row.rank = rows[i - 1]?.score === row.score ? rows[i - 1].rank : i + 1;
    });
    return rows;
  }

  // Игроку передаём только его ответ. Решение доступно после раскрытия.
  snapshot({ host, hero = null, imported = false, roomSuffix = '' }) {
    const { pack, phase, current, roundIndex, duration, heroes } = this;
    const media = (items = [], route) => items.map(({ type, label, src }, i) => ({
      type, label, url: this.online ? '/' + route + roomSuffix + '/' + current.turn + '/' + i : src
    }));
    const question = current && {
      turn: current.turn, category: current.category, points: current.card.points,
      prompt: current.card.prompt, title: current.card.title, duration, deadline: current.deadline,
      media: media(current.card.questionMedia, 'question-attachment')
    };
    const scores = this.scores();
    const result = { phase, now: Date.now(), title: pack.title, round: pack.rounds[roundIndex].title, question, hero,
      heroes: heroes.map((participant, i) => ({ ...participant, score: scores[i] }))
    };
    if (phase === 'results' || phase === 'finish') {
      result.standings = this.standings(scores);
      result.roundIndex = roundIndex;
      result.roundCount = pack.rounds.length;
    }
    if (host) {
      Object.assign(result, { duration, started: this.started, roundIndex, used: [...this.used],
        rounds: pack.rounds.map(r => ({
          title: r.title, background: !this.online || imported ? r.background : '',
          topics: r.topics.map(t => ({ title: t.title, cards: t.cards.map(({ id, points }) => ({ id, points })) }))
        }))
      });
      if (current) {
        question.id = current.card.id;
        question.received = Object.keys(current.answers).length;
        if (phase === 'open' && !this.used.has(question.id)) result.used.push(question.id);
      }
      if (phase === 'review') {
        result.answers = current.answers;
        result.marked = this.awards.get(current.card.id)?.players || [];
      }
    } else if (hero != null && current) {
      result.ownAnswer = current.answers[hero] || '';
    }
    if (phase === 'review' && (host || hero != null)) {
      result.correct = current.card.answer;
      result.media = media(current.card.media, host ? 'attachment' : 'revealed-attachment');
    }
    return result;
  }
};

function check(ok, status, message) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
