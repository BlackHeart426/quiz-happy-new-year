// Одни правила для локальной партии в браузере и сетевой партии на сервере.
globalThis.QuizGame = class QuizGame {
  static heroNames = [
    'Лиса', 'Заяц', 'Медведь', 'Сова', 'Снегирь', 'Ёж', 'Белка', 'Волк', 'Олень',
    'Енот', 'Пингвин', 'Красная панда', 'Кот', 'Собака', 'Белый медведь'
  ];

  constructor(pack, { online, playerCount = 6 }) {
    this.online = online;
    const names = QuizGame.heroNames;
    const count = online ? names.length : playerCount;
    check(Number.isInteger(count) && count >= 1 && count <= names.length, 400, 'Выберите количество участников.');
    this.heroes = names.slice(0, count).map(name => ({ name, taken: !online }));
    this.started = false;
    this.duration = 30;
    this.reset(pack);
  }

  reset(pack) {
    this.pack = pack;
    this.roundIndex = 0;
    this.phase = 'board';
    this.current = null;
    this.chooser = null;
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
    this.current = { row, col, card, category: topic.title, turn: this.online ? crypto.randomUUID() : id, deadline, answers: {}, bonuses: {} };
    this.started = true;
    this.phase = 'open';
  }

  get hintAt() {
    // Первая секунда вычитается сразу. Делим пополам фактическое время на ответ.
    return this.online && this.current?.card.hint ? this.current.deadline - (this.duration - 1) * 500 : null;
  }

  hintBonus(now) {
    const hintAt = this.hintAt;
    return hintAt !== null && now < hintAt ? this.current.card.points / 2 : 0;
  }

  submitAnswer(hero, turn, text) {
    const { current } = this;
    const now = Date.now();
    check(this.phase === 'open' && turn === current.turn && now < current.deadline, 409, 'Приём ответов закрыт.');
    check(typeof text === 'string' && text.length <= 500, 400, 'До 500 символов на ответ.');
    const answer = text.trim();
    check(answer, 400, 'Введите ответ.');
    // Повтор запроса при потере связи не меняет время приёма того же ответа.
    if (answer === current.answers[hero]) return;
    current.firstResponder ??= hero;
    current.answers[hero] = answer;
    const bonus = this.hintBonus(now);
    if (bonus) current.bonuses[hero] = bonus;
    else delete current.bonuses[hero];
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
      case 'set-score':
        check(this.started && phase === 'board' && data.round === this.roundIndex, 409, 'Обновите табло.');
        check(validHero && heroes[data.hero].taken, 400, 'Выберите участника.');
        check(typeof data.score === 'number' && Number.isSafeInteger(data.score * 2), 400, 'Неверный счёт.');
        this.adjustments[data.hero] += data.score - this.scores()[data.hero];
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
        if (marked.size) this.awards.set(id, { players: [...marked], points, bonuses: current.bonuses });
        else this.awards.delete(id);
        break;
      }
      case 'board':
        check(sameTurn, 409, 'Вопрос уже сменился.');
        check(phase !== 'open' || !Object.keys(current.answers).length, 409, 'Уже есть ответы. Сначала покажите правильный ответ.');
        if (phase === 'review') this.chooser = current.firstResponder ?? null;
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
        if (data.fromBoard) {
          check(this.started && phase === 'board' && data.round === this.roundIndex, 409, 'Обновите табло.');
        } else {
          check(phase === 'finish', 409, 'Игра ещё идёт.');
        }
        this.reset(this.pack);
        if (!this.online && data.fromBoard) this.started = false;
        break;
      default: check(false, 400, 'Неизвестное действие.');
    }
  }

  scores() {
    const scores = [...this.adjustments];
    for (const award of this.awards.values()) {
      for (const player of award.players) scores[player] += award.points + (award.bonuses?.[player] || 0);
    }
    return scores;
  }

  roundBonuses() {
    if (!this.online) return;
    const cards = this.pack.rounds[this.roundIndex].topics.flatMap(topic => topic.cards);
    const bonuses = this.heroes.map(() => 0);
    for (const card of cards) {
      const award = this.awards.get(card.id);
      if (!award) continue;
      // В bonuses есть и ранние ответы, которые ведущий не засчитал.
      for (const hero of award.players) bonuses[hero] += award.bonuses[hero] || 0;
    }
    if (cards.some(card => card.hint) || bonuses.some(Boolean)) return bonuses;
  }

  standings(scores) {
    const bonuses = this.roundBonuses();
    const previous = new Map(this.previousStandings?.map(row => [row.hero, row]));
    // Новые участники стартуют после тех, кто уже был в таблице.
    const players = new Set([...previous.keys(), ...scores.keys()]);
    const rows = [];
    for (const hero of players) {
      const score = scores[hero];
      if (!this.heroes[hero].taken && !score) continue;
      const old = previous.get(hero);
      rows.push({
        hero, score, roundBonus: bonuses?.[hero], order: rows.length, previousRank: old?.rank,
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
    const media = (items = [], route) => items.map(({ type, label, src }, i) => {
      const url = this.online ? '/' + route + roomSuffix + '/' + current.turn + '/' + i : src;
      return current.previews?.has(src)
        ? { type, label, url: url + '?preview=1', originalUrl: url }
        : { type, label, url };
    });
    const question = current && {
      turn: current.turn, category: current.category, points: current.card.points,
      prompt: current.card.prompt, title: current.card.title, duration, deadline: current.deadline,
      media: media(current.card.questionMedia, 'question-attachment')
    };
    const now = Date.now();
    if (phase === 'open' && current.card.hint) {
      const bonus = this.hintBonus(now);
      if (bonus) Object.assign(question, {hintAt: this.hintAt, hintBonus: bonus});
      else question.hint = current.card.hint;
    }
    const scores = this.scores();
    const result = { phase, now, title: pack.title, round: pack.rounds[roundIndex].title, question, hero,
      heroes: heroes.map((participant, i) => ({ ...participant, score: scores[i] }))
    };
    if (phase === 'board' && this.chooser !== null && (host || hero === this.chooser) &&
        pack.rounds[roundIndex].topics.some(topic => topic.cards.some(card => !this.used.has(card.id)))) {
      result.chooser = this.chooser;
    }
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
        result.bonuses = current.bonuses;
        result.marked = this.awards.get(current.card.id)?.players || [];
      }
    } else if (hero != null && phase === 'board' && this.started) {
      result.roundIndex = roundIndex;
      result.roundCount = pack.rounds.length;
      result.topics = pack.rounds[roundIndex].topics.map(({ title, cards }) => ({
        title, cards: cards.map(({ id, points }) => ({ points, played: this.used.has(id) }))
      }));
    } else if (hero != null && current) {
      result.ownAnswer = current.answers[hero] || '';
      result.ownBonus = current.bonuses[hero] || 0;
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
