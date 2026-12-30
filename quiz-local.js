function createLocalSession(update) {
  const key = 'winter-quiz.game-session' + (globalThis.quizPackVersion ? '.' + globalThis.quizPackVersion : '');
  let game;
  let packId = 0;
  const library = globalThis.quizPacks || [];
  const packList = library.map(({id, pack}) => ({id, title: pack.title}));
  let builtin = library[0];

  function restore(questionSeconds) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (!saved?.pack?.rounds?.[saved.roundIndex]?.topics || !['cover', 'board', 'card', 'results', 'finish'].includes(saved.screen)) return;
      const entry = library.find(item => item.id === saved.builtinId);
      if (saved.builtinId && (!entry || entry.version !== saved.builtinVersion)) return;
      const restored = new QuizGame(saved.pack, { online: false, playerCount: saved.playerCount });
      restored.roundIndex = saved.roundIndex;
      // В старых сохранениях после первого раунда неизвестен стартовый счёт.
      restored.previousStandings = saved.previousStandings ?? (saved.roundIndex ? null : []);
      restored.started = saved.screen !== 'cover';
      restored.used = new Set(saved.played);
      for (const [id, award] of saved.awards) {
        // В старых партиях за вопрос был только один получатель.
        restored.awards.set(id, { players: award.players ?? [award.player], points: award.points });
      }
      saved.adjustments.forEach((value, i) => {
        if (i < restored.adjustments.length) restored.adjustments[i] = value;
      });
      if (saved.screen === 'card') {
        const card = saved.pack.rounds[saved.roundIndex].topics[saved.row].cards[saved.col];
        restored.open(card.id, saved.questionDuration || questionSeconds, saved.questionDeadline || undefined);
        if (saved.cardPhase === 'review' || saved.revealed) restored.phase = 'review';
      } else if (saved.screen === 'finish' || saved.screen === 'results') restored.phase = saved.screen;
      builtin = entry ?? (saved.builtinId === undefined && JSON.stringify(saved.pack) === JSON.stringify(library[0]?.pack) ? library[0] : null);
      return restored;
    } catch { /* Повреждённое сохранение не мешает начать новую игру. */ }
  }

  function save(state) {
    const { current, pack, roundIndex, phase, used, awards, adjustments } = game;
    try {
      sessionStorage.setItem(key, JSON.stringify({
        pack, builtinId: builtin?.id ?? null, builtinVersion: builtin?.version, playerCount: game.heroes.length,
        roundIndex, row: current?.row, col: current?.col, screen: gameScreen(state),
        played: [...used], awards: [...awards], adjustments, previousStandings: game.previousStandings,
        questionDeadline: current?.deadline,
        questionDuration: game.duration, cardPhase: phase
      }));
    } catch { /* Игра продолжится без восстановления после обновления. */ }
  }

  function publish(files, persist = true) {
    const state = game.snapshot({ host: true });
    if (persist) save(state);
    update({ ...state, packId, builtinId: builtin?.id, packList }, files);
  }

  return {
    connect(questionSeconds) {
      game = restore(questionSeconds) || new QuizGame(globalThis.demoPack, { online: false });
      publish(undefined, false);
    },
    setPlayerCount(playerCount) {
      if (game.started) return;
      game = new QuizGame(game.pack, { online: false, playerCount });
      publish();
    },
    send(data) {
      game.act(data);
      publish();
    },
    load(pack, source, files) {
      game.reset(pack);
      builtin = null;
      game.started = true;
      packId++;
      publish(files);
    },
    selectPack(id) {
      if (id === builtin?.id) return;
      const entry = library.find(item => item.id === id);
      if (!entry) throw new Error('Такого пака нет в списке.');
      game.reset(entry.pack);
      builtin = entry;
      packId++;
      publish();
    }
  };
}
