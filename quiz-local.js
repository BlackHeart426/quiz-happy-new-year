function createLocalSession(update) {
  const key = 'winter-quiz.game-session' + (globalThis.quizPackVersion ? '.' + globalThis.quizPackVersion : '');
  let game;
  let packId = 0;

  function restore(questionSeconds) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key));
      if (!saved?.pack?.rounds?.[saved.roundIndex]?.topics || !['cover', 'board', 'card', 'results', 'finish'].includes(saved.screen)) return;
      const restored = new QuizGame(saved.pack, { online: false });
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
      return restored;
    } catch { /* Повреждённое сохранение не мешает начать новую игру. */ }
  }

  function save(state) {
    const { current, pack, roundIndex, phase, used, awards, adjustments } = game;
    try {
      sessionStorage.setItem(key, JSON.stringify({
        pack, roundIndex, row: current?.row, col: current?.col, screen: gameScreen(state),
        played: [...used], awards: [...awards], adjustments, previousStandings: game.previousStandings,
        questionDeadline: current?.deadline,
        questionDuration: game.duration, cardPhase: phase
      }));
    } catch { /* Игра продолжится без восстановления после обновления. */ }
  }

  function publish(files) {
    const state = game.snapshot({ host: true });
    if (state.started) save(state);
    update({ ...state, packId }, files);
  }

  return {
    connect(questionSeconds) {
      game = restore(questionSeconds) || new QuizGame(globalThis.demoPack, { online: false });
      publish();
    },
    send(data) {
      game.act(data);
      publish();
    },
    load(pack, source, files) {
      game.reset(pack);
      game.started = true;
      packId++;
      publish(files);
    }
  };
}
