const network = globalThis.quizHost;
let pack = globalThis.demoPack;
let roundIndex = 0;
let assets = packAssets([]);
function currentCard() { return pack.rounds[roundIndex].topics[row].cards[col]; }
function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
const fileInput = document.querySelector('#quiz-file');
const folderInput = document.querySelector('#pack-folder');
const packError = document.querySelector('#pack-error');
let importRevision = 0;
function clearImport() {
  importRevision++;
  packError.textContent = '';
  document.querySelector('#pack-options').hidden = !fileInput.files.length;
}
fileInput.addEventListener('change', () => { folderInput.value = ''; clearImport(); });
folderInput.addEventListener('change', clearImport);
const secondsInput = document.querySelector('#question-seconds');
const timerSettingsKey = 'winter-quiz.question-seconds';
let questionSeconds = secondsInput.valueAsNumber;
try {
  const saved = Number(localStorage.getItem(timerSettingsKey));
  if (Number.isInteger(saved) && saved >= Number(secondsInput.min) && saved <= Number(secondsInput.max)) {
    questionSeconds = saved;
  }
} catch { /* При запрете локального хранения настройка действует в текущей игре. */ }
const settings = document.querySelector('#settings');
settings.addEventListener('beforetoggle', event => {
  if (event.newState === 'open') {
    secondsInput.value = questionSeconds;
    document.querySelector('#active-pack').textContent = 'Текущий набор — ' + pack.title;
  }
  fileInput.value = '';
  folderInput.value = '';
  clearImport();
});
document.querySelector('#timer-settings').addEventListener('submit', async event => {
  event.preventDefault();
  const revision = ++importRevision;
  const seconds = secondsInput.valueAsNumber;
  const file = fileInput.files[0];
  if (file) {
    let nextPack;
    try {
      const source = await file.text();
      if (revision !== importRevision) return;
      nextPack = parseQuizPack(source);
      if (network) await network.load(source, folderInput.files);
    }
    catch (error) {
      if (revision === importRevision) packError.textContent = error.message;
      return;
    }
    if (revision !== importRevision) return;
    if (!network) {
      const previousAssets = assets;
      assets = packAssets(folderInput.files);
      pack = nextPack;
      restart();
      render();
      previousAssets.release();
    }
  }
  questionSeconds = seconds;
  try { localStorage.setItem(timerSettingsKey, String(questionSeconds)); }
  catch { /* В памяти новое значение уже сохранено. */ }
  settings.hidePopover();
  if (file) { content.focus({ preventScroll: true }); window.scrollTo(0, 0); }
});
let countdownTimeout;
let questionDeadline = 0;
let questionDuration = 0;
let cardPhase = 'open';
const gameStateKey = 'winter-quiz.game-session';
const content = document.querySelector('#content');
const played = new Set();
let screen = 'cover';
let row = 0;
let col = 0;
const animals = ['Лиса', 'Заяц', 'Медведь', 'Сова', 'Снегирь', 'Ёж'];
if (network) animals.push('Белка', 'Волк', 'Олень', 'Енот', 'Пингвин', 'Красная панда', 'Кот', 'Собака', 'Белый медведь');
const adjustments = animals.map(() => 0);
const awards = new Map();
const players = document.querySelector('#players');

function score(player) {
  if (network) return network.state.heroes[player].score;
  let points = adjustments[player];
  for (const award of awards.values()) {
    if (award.players.includes(player)) points += award.points;
  }
  return points;
}
function portrait(player) {
  return `<span class="portrait portrait-${player}" role="img" aria-label="${animals[player]}"></span>`;
}
function scoreStep(player, increase) {
  const id = increase ? 'score-up' : 'score-down';
  const label = animals[player] + (increase ? ', добавить 100 очков' : ', вычесть 100 очков');
  return `<button type="button" data-action="${id}" data-tid="${id}-${player}" data-player="${player}" aria-label="${label}" title="${label}"></button>`;
}
function createScoreStrip() {
  players.innerHTML = animals.map((_, i) => `<li>
    <div class="player-total">
      ${portrait(i)}
      <strong class="score-number" aria-live="polite"></strong>
    </div>
    <div class="score-steps">${scoreStep(i, true)}${scoreStep(i, false)}</div>
  </li>`).join('');
}
function refreshScores() {
  const connected = network ? network.state.heroes.filter(hero => hero.taken).length : animals.length;
  players.hidden = screen !== 'board' || !connected;
  if (network) players.style.setProperty('--connected-count', connected);
  animals.forEach((animal, i) => {
    const item = players.children[i];
    if (network) {
      item.hidden = !network.state.heroes[i].taken;
      item.classList.toggle('connected', network.state.heroes[i].taken);
    }
    const number = item.querySelector('.score-number');
    const value = String(score(i));
    if (number.textContent !== value) {
      number.textContent = value;
      number.setAttribute('aria-label', animal + ', очки: ' + value);
    }
  });
  if (screen === 'card') updateReview();
  if (screen === 'finish') {
    const scores = animals.map((_, i) => score(i));
    const active = scores.map((_,i)=>i).filter(i=>!network || network.state.heroes[i].taken || scores[i]!==0);
    const highest = active.length ? Math.max(...active.map(i=>scores[i])) : 0;
    const winners = active.filter(i=>scores[i]===highest).map(portrait);
    content.querySelector('.intro').innerHTML = winners.length === active.length && winners.length !== 1
      ? 'У всех поровну · ' + highest
      : `Лучшая сумма очков · ${highest}<span class="winners">${winners.join('')}</span>`;
  }
}

function openReview() {
  const dialog = document.createElement('dialog');
  dialog.className = 'review';
  dialog.setAttribute('aria-labelledby','review-title');
  dialog.innerHTML = `<form method="dialog"><button class="plain" aria-label="Закрыть" data-tid="close-review">×</button></form>
    <h2 id="review-title">${network ? 'Ответы игроков' : 'Начислить баллы'}</h2>
    ${network ? `<p class="review-key">${escapeHtml(currentCard().answer)}</p>` : ''}
    <div id="answers"></div>
    <p class="review-notice" role="status">${escapeHtml(document.querySelector('.host-notice')?.textContent || '')}</p>
    <button class="primary" type="button" data-action="board" data-tid="review-board">К табло →</button>`;
  content.querySelector('.question').append(dialog);
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  updateReview();
  dialog.showModal();
}

function updateReview() {
  const trigger = content.querySelector('.show-answers');
  if (!trigger) return;
  const state = network?.state;
  if (state) trigger.hidden = !state.heroes.some(hero => hero.taken);
  const list = content.querySelector('#answers');
  if (!list) return;
  const card = currentCard();
  const marked = state ? state.marked : awards.get(card.id)?.players || [];
  // Обновляем очки на месте, чтобы сохранить прокрутку и фокус на кнопке.
  animals.forEach((name, i) => {
    if (state && !state.heroes[i].taken) return;
    const answer = state?.answers[i];
    const oral = state && !answer;
    let item = list.querySelector(`[data-player="${i}"]`);
    if (!item) {
      item = document.createElement('article');
      item.dataset.player = i;
      item.className = 'review-card' + (oral ? ' unanswered' : '');
      item.innerHTML = `<header>${portrait(i)}<h3>${name}</h3><strong></strong></header>
        ${state ? `<p>${escapeHtml(answer || 'Без ответа')}</p>` : ''}
        <button type="button" class="plain" data-tid="${oral ? 'oral-' + i : 'mark'}" data-action="mark" data-hero="${i}"></button>`;
      list.append(item);
    }
    item.querySelector('strong').textContent = score(i) + ' очк.';
    const button = item.querySelector('button');
    const selected = marked.includes(i);
    const label = oral ? 'Засчитать устно +' : 'Засчитать +';
    button.setAttribute('aria-pressed', String(selected));
    button.textContent = selected ? '✓ Засчитано · Отменить' : label + card.points;
    button.setAttribute('aria-label', name + ', ' + button.textContent);
  });
}

function toggleAward(player) {
  const {id, points} = currentCard();
  const recipients = new Set(awards.get(id)?.players);
  if (recipients.has(player)) recipients.delete(player);
  else recipients.add(player);
  if (recipients.size) awards.set(id, {players: [...recipients], points});
  else awards.delete(id);
  refreshScores();
  saveGame();
}

function action(id, label, className = 'primary') {
  return '<button type="button" class="' + className + '" data-tid="' + id + '" data-action="' + id + '">' + label + '</button>';
}
function arrow(label) {
  return label + '<span class="arrow" aria-hidden="true">→</span>';
}
function cover(final) {
  const total = pack.rounds.reduce((sum, round) => round.topics.reduce((count, topic) => count + topic.cards.length, sum), 0);
  const headline = final ? 'Игра<em>окончена</em>' : pack.title === 'Почта Деда Мороза' ? 'Новогодняя<em>почта</em>' : escapeHtml(pack.title);
  if (network && !final) return `<section class="scene cover lobby"><h1>${headline}</h1>
    <p class="intro lobby-count" aria-live="polite"></p>
    ${action('start', arrow('Начать игру'))}</section>`;
  const message = final ? 'Время подвести итоги и поздравить друг друга. С Новым годом!' : network
    ? 'Выбирайте тему и цену вопроса. Отвечайте вслух или с телефона.'
    : 'Выбирайте тему и цену вопроса. Отвечайте вслух всей семьёй.';
  const count = final ? 'Сыграно вопросов: ' + played.size + ' из ' + total : pack.rounds.length + ' раунд' + (pack.rounds.length===1?'':pack.rounds.length<=4?'а':'ов') + ' &nbsp;·&nbsp; ' + total + ' вопросов';
  return `<section class="scene cover"><div class="cover-copy">
    ${final ? '<p class="cover-kicker">Итоги игры</p>' : ''}<h1>${headline}</h1><p class="intro">${message}</p>
    ${final ? action('restart', arrow('Сыграть ещё раз')) : action(network ? 'start' : 'board', arrow('Начать игру'))}
    <p class="meta">${count}</p></div></section>`;
}
function board() {
  const round = pack.rounds[roundIndex];
  const columns = round.topics.reduce((max, topic) => Math.max(max, topic.cards.length), 1);
  const rows = round.topics.map((topic, r) => {
    const cells = topic.cards.map((card, c) => {
      const id = r + '-' + c;
      const done = played.has(card.id);
      return `<button type="button" class="price${done ? ' played' : ''}" ${network && done ? 'disabled' : ''} data-action="card" data-tid="card-${id}" data-row="${r}" data-col="${c}" aria-label="${escapeHtml(topic.title)}, ${card.points} очков${done ? ', сыграно' : ''}"><span>${card.points}${done ? '<small aria-hidden="true">✓</small>' : ''}</span><i class="tile-art art-${r%3}-${c%3}" aria-hidden="true"></i></button>`;
    }).join('');
    return '<div class="topic">' + escapeHtml(topic.title) + '</div>' + cells;
  }).join('');
  const last = roundIndex === pack.rounds.length - 1;
  const next = last ? 'finish' : 'next-round';
  const label = last ? 'Итоги игры' : 'Следующий раунд';
  const grid = `<div class="board-grid" style="--columns:${columns}">${rows}</div>`;
  return `<section class="scene board"><div class="board-head"><p class="plaque">Раунд ${roundIndex + 1} из ${pack.rounds.length}</p>
    <button type="button" class="results-icon" data-action="${next}" data-tid="${next}" aria-label="${label}" title="${label}"><span aria-hidden="true">${last ? '🏆' : '→'}</span></button>
    <h1 class="pack-text">${escapeHtml(round.title)}</h1></div>
    ${columns > 3 ? '<div class="board-scroll">' + grid + '</div>' : grid}</section>`;
}
function showAttachment(index, questionMedia = false) {
  const item = questionMedia ? currentCard().questionMedia[index] : currentCard().media[index];
  const stage = content.querySelector(questionMedia ? '.question-media-stage' : '.media-stage');
  stage.querySelector('video,audio')?.pause();
  const source = assets.url(item.src);
  const label = escapeHtml(item.label);
  for (const button of content.querySelectorAll('.media-choices button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
  }
  function showError() {
    const message = document.createElement('p');
    message.className = 'media-error';
    message.textContent = 'Не удалось открыть файл «' + item.src + '».';
    stage.replaceChildren(message);
  }
  if (!source) { showError(); return; }
  const markup = {
    image: `<figure class="media-frame photo-mount"><img alt="${label}"></figure>`,
    video: `<figure class="media-frame television"><video controls playsinline aria-label="${label}"></video><span class="tuner" aria-hidden="true"></span></figure>`,
    audio: `<div class="music"><div class="headphones" aria-hidden="true"></div><audio controls aria-label="${label}"></audio></div>`
  };
  stage.innerHTML = markup[item.type];
  const player = stage.querySelector('img,audio,video');
  player.onerror = () => { if (stage.contains(player)) showError(); };
  if (item.type !== 'image') {
    player.addEventListener('play', () => quizSound.media(true));
    player.addEventListener('pause', () => quizSound.media(false));
    player.addEventListener('ended', () => quizSound.media(false));
  }
  quizSound.media(false);
  player.src = source;
  if (!questionMedia && item.type !== 'image') player.play().catch(error => {
    if (player.isConnected && error.name === 'NotAllowedError') notify('Нажмите кнопку воспроизведения.');
  });
}
function taskPanel(card, showAnswer) {
  const hasQuestionMedia = Boolean(card.questionMedia?.length);
  const items = showAnswer ? card.media : card.questionMedia;
  const attachment = showAnswer ? 'attachment' : 'question-attachment';
  const choices = items?.length > 1 ? '<div class="media-choices">' + items.map((item, i) =>
    `<button type="button" class="plain" data-action="${attachment}" data-index="${i}" data-tid="${attachment}-${i}">${escapeHtml(item.label)}</button>`
  ).join('') + '</div>' : '';
  const stage = items?.length
    ? `<div class="media-wrap"><div class="media-stage${showAnswer ? '' : ' question-media-stage'}"></div>${choices}</div>` : '';
  return questionPanel(card, {
    hasQuestionMedia, media: stage, answer: showAnswer ? card.answer : null
  }, escapeHtml);
}
function question(phase) {
  const topic = pack.rounds[roundIndex].topics[row];
  const card = topic.cards[col];
  const panel = taskPanel(card, phase === 'review');
  const controls = phase === 'open' ? action('reveal', 'Показать ответ')
    : `<button type="button" class="primary show-answers" data-tid="show-answers" data-action="show-answers" aria-haspopup="dialog">${network ? 'Показать ответы игроков' : 'Начислить баллы'}</button>`;
  return `<section class="scene question"><div class="card-head">${action('board','← К табло','plain')}<span class="plaque">Вопрос за ${card.points}</span><span class="category">${escapeHtml(topic.title)}</span></div>
    <div class="countdown">${phase === 'open' ? `
      <span class="countdown-track" aria-hidden="true"><i><quiz-sparkler class="ember"></quiz-sparkler></i></span>
      <span class="countdown-time" role="timer" aria-label="Время на ответ"></span>
      <span class="countdown-end" role="status"></span>` : ''}
    </div>
    <div class="card-content">
      ${panel}
      <div class="question-actions">${controls}</div>
    </div></section>`;
}
function startCountdown(duration, remainingMs = duration * 1000) {
  const timer = content.querySelector('.countdown');
  const time = timer.querySelector('.countdown-time');
  timer.style.setProperty('--burn-duration', duration + 's');
  timer.querySelector('i').style.animationDelay = (remainingMs - duration * 1000) + 'ms';
  const deadline = Date.now() + remainingMs;
  function tick() {
    const remaining = Math.max(0, deadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    timer.classList.toggle('last-seconds', seconds > 0 && seconds <= 5);
    timer.style.setProperty('--remaining', seconds / duration);
    time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (seconds > 0) {
      countdownTimeout = setTimeout(tick, remaining - (seconds - 1) * 1000);
    } else {
      quizSound.finishTimer();
      content.querySelector('.countdown-end').textContent = 'Время вышло';
    }
  }
  quizSound.startTimer();
  tick();
}
function saveGame() {
  if (network) return;
  try {
    sessionStorage.setItem(gameStateKey, JSON.stringify({pack, roundIndex, row, col, screen, played: [...played], awards: [...awards], adjustments, questionDeadline, questionDuration, cardPhase}));
  } catch { /* Игра продолжится без восстановления после обновления. */ }
}
function restoreGame() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(gameStateKey));
    if (!saved || !saved.pack?.rounds?.[saved.roundIndex]?.topics || !['cover','board','card','finish'].includes(saved.screen)) return;
    if (saved.screen === 'card' && !saved.pack.rounds[saved.roundIndex].topics[saved.row]?.cards[saved.col]) return;
    pack = saved.pack;
    ({roundIndex, row, col, screen, questionDeadline, questionDuration} = saved);
    cardPhase = saved.cardPhase === 'review' || saved.revealed ? 'review' : 'open';
    for (const id of saved.played) played.add(id);
    for (const [id, award] of saved.awards) {
      // В старых партиях за вопрос был только один получатель.
      awards.set(id, {players: award.players ?? [award.player], points: award.points});
    }
    saved.adjustments.forEach((value, i) => { if (i < adjustments.length) adjustments[i] = value; });
    if (screen === 'card' && cardPhase === 'open' && !questionDeadline) {
      questionDeadline = Date.now() + (questionDuration || questionSeconds) * 1000;
      saveGame();
    }
  } catch { /* Повреждённое сохранение не мешает начать новую игру. */ }
}
function restart() {
  played.clear();
  awards.clear();
  adjustments.fill(0);
  roundIndex = row = col = 0;
  screen = 'board';
  cardPhase = 'open';
  saveGame();
}
function render() {
  clearTimeout(countdownTimeout);
  quizSound.stopTimer();
  for (const player of content.querySelectorAll('video,audio')) player.pause();
  quizSound.media(false);
  const background = pack.rounds[roundIndex].background;
  if (background && (screen === 'board' || screen === 'card')) {
    const url = assets.url(background);
    document.body.style.setProperty('--frame-art', url ? `url("${url}"), url("media/festive-frame-lush.png")` : 'url("media/festive-frame-lush.png")');
  } else document.body.style.removeProperty('--frame-art');
  if (screen === 'board') content.innerHTML = board();
  else if (screen === 'card') {
    const phase = network ? network.state.phase : cardPhase;
    content.innerHTML = question(phase);
    content.scrollTop = 0;
    if (content.querySelector('.media-stage')) showAttachment(0, phase === 'open');
    if (network) network.renderQuestion();
    else if (phase === 'open') startCountdown(questionDuration || questionSeconds, Math.max(0, questionDeadline - Date.now()));
  }
  else content.innerHTML = cover(screen === 'finish');
  refreshScores();
}
function notify(message) {
  const notice = document.createElement('p');
  notice.className = 'media-error';
  notice.setAttribute('role', 'alert');
  notice.textContent = message;
  content.append(notice);
}
function toggleSnow(button) {
  const layer = document.querySelector('#snowfall');
  if (!layer.childElementCount) {
    const perSide = Math.max(24, Math.min(84, Math.round(innerWidth / 21)));
    for (let i = 0; i < perSide * 2; i++) {
      const flake = document.createElement('i');
      const edgeOffset = Math.random() * 18;
      const depth = Math.random();
      flake.style.left = (i % 2 === 0 ? edgeOffset : 100 - edgeOffset) + '%';
      flake.style.setProperty('--size', (2 + depth * 4) + 'px');
      flake.style.setProperty('--drift', (Math.random() * 24 - 12) + 'px');
      flake.style.opacity = 0.45 + depth * 0.5;
      const seconds = 16 - depth * 8;
      flake.style.animationDuration = seconds + 's';
      flake.style.animationDelay = -(Math.random() * seconds) + 's';
      layer.append(flake);
    }
  }
  layer.hidden = !layer.hidden;
  button.setAttribute('aria-pressed', String(!layer.hidden));
}
document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const next = button.dataset.action;
  if (next === 'show-answers') { openReview(); return; }
  if (network && !['snow','fullscreen','attachment','question-attachment','music','sound'].includes(next)) {
    await network.click(next, button);
    return;
  }
  if (next === 'mark') { toggleAward(Number(button.dataset.hero)); return; }
  if (next === 'score-up' || next === 'score-down') {
    adjustments[Number(button.dataset.player)] += next === 'score-up' ? 100 : -100;
    refreshScores();
    saveGame();
    return;
  }
  if (next === 'sound') {
    quizSound.toggleSound();
    return;
  }
  if (next === 'music') {
    await quizSound.toggle();
    return;
  }
  if (next === 'snow') {
    toggleSnow(button);
    return;
  }
  if (next === 'fullscreen') {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Полноэкранный режим недоступен в этом окне.'); }
    return;
  }
  if (next === 'card') {
    row = Number(button.dataset.row);
    col = Number(button.dataset.col);
    screen = 'card';
    cardPhase = 'open';
    questionDuration = questionSeconds;
    questionDeadline = Date.now() + questionDuration * 1000;
  } else if (next === 'reveal') {
    played.add(currentCard().id);
    cardPhase = 'review';
    saveGame();
    render();
    content.querySelector('.answer h2').focus({ preventScroll: true });
    return;
  } else if (next === 'attachment') {
    showAttachment(Number(button.dataset.index));
    return;
  } else if (next === 'question-attachment') {
    showAttachment(Number(button.dataset.index), true);
    return;
  } else if (next === 'next-round') {
    roundIndex++;
    screen = 'board';
  } else if (next === 'restart') restart();
  else screen = next;
  render();
  saveGame();
  content.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
document.addEventListener('fullscreenchange', () => {
  const button = document.querySelector('[data-action="fullscreen"]');
  const label = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
});
createScoreStrip();
if (network) network.connect();
else { restoreGame(); render(); }
