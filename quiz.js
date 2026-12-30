const online = location.protocol !== 'file:' && /^\/host(?:\/|$)/.test(location.pathname);
let session;
let state;
let assets = packAssets([]);
function gameScreen(game) {
  return game.question ? 'card' : game.started ? game.phase : 'cover';
}
function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
const fileInput = document.querySelector('#quiz-file');
const folderInput = document.querySelector('#pack-folder');
const packError = document.querySelector('#pack-error');
const showPacks = document.querySelector('#show-packs');
const packList = document.querySelector('#pack-list');
const packWarning = document.querySelector('#pack-warning');
function selectedPack() {
  return packList.querySelector('input:checked')?.value;
}
function setListOpen(open) {
  packList.hidden = !open;
  showPacks.setAttribute('aria-expanded', String(open));
  const id = selectedPack();
  const pending = state?.packList?.find(pack => pack.id === id && id !== state.builtinId);
  showPacks.textContent = !open && pending ? 'Выбран «' + pending.title + '»' : 'Список паков';
}
function renderPackList() {
  const packs = state?.packList || [];
  document.querySelector('#active-pack').textContent = 'Текущий набор — ' + (state?.title || '…');
  showPacks.hidden = !packs.length || (packs.length === 1 && packs[0].id === state.builtinId);
  showPacks.disabled = Boolean(state?.question);
  showPacks.title = state?.question ? 'Сначала вернитесь к табло' : '';
  packList.innerHTML = packs.map(({id, title}) => `<label>
    <input type="radio" name="builtin" value="${escapeHtml(id)}" ${id === state.builtinId ? 'checked' : ''}>
    <span>${escapeHtml(title)}</span>
    <small>ID · ${escapeHtml(id)}${id === state.builtinId ? ' · Текущий' : ''}</small>
  </label>`).join('');
  setListOpen(false);
}
showPacks.addEventListener('click', () => setListOpen(packList.hidden));
packList.addEventListener('change', () => {
  fileInput.value = '';
  folderInput.value = '';
  clearImport();
});
let importRevision = 0;
function clearImport() {
  importRevision++;
  packError.textContent = '';
  document.querySelector('#pack-options').hidden = !fileInput.files.length;
  packWarning.hidden = !fileInput.files.length && (!selectedPack() || selectedPack() === state?.builtinId);
}
fileInput.addEventListener('change', () => {
  folderInput.value = '';
  if (fileInput.files.length) {
    for (const radio of packList.querySelectorAll('input')) radio.checked = false;
    setListOpen(false);
  }
  clearImport();
});
folderInput.addEventListener('change', clearImport);
const secondsInput = document.querySelector('#question-seconds');
const timerSettingsKey = 'winter-quiz.question-seconds' + (online ? location.pathname.slice('/host'.length) : '');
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
    renderPackList();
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
  const id = selectedPack();
  const changePack = id && id !== state?.builtinId;
  if (file || changePack) {
    try {
      if (file) {
        const source = await file.text();
        if (revision !== importRevision) return;
        await session.load(parseQuizPack(source), source, Array.from(folderInput.files));
      } else {
        await session.selectPack(id);
      }
    }
    catch (error) {
      if (revision === importRevision) packError.textContent = error.message;
      return;
    }
    if (revision !== importRevision) return;
  }
  questionSeconds = seconds;
  try { localStorage.setItem(timerSettingsKey, String(questionSeconds)); }
  catch { /* В памяти новое значение уже сохранено. */ }
  settings.hidePopover();
  if (file || changePack) { content.focus({ preventScroll: true }); window.scrollTo(0, 0); }
});
let countdownTimeout;
const content = document.querySelector('#content');
const { applyTimerMode, quizSound } = setupSceneControls(content, notify, 'winter-quiz.');
const players = document.querySelector('#players');

function portrait(player) {
  return `<span class="portrait portrait-${player}" role="img" aria-label="${state.heroes[player].name}"></span>`;
}
const scoreEditor = document.querySelector('#score-editor');
const scoreInput = document.querySelector('#score-input');
function editScore(hero) {
  const { nickname, name, score } = state.heroes[hero];
  scoreEditor.dataset.hero = hero;
  scoreEditor.querySelector('label span').textContent = nickname || name;
  scoreInput.value = score;
  scoreEditor.showModal();
  scoreInput.select();
}
scoreEditor.querySelector('[data-tid="cancel-score"]').addEventListener('click', () => scoreEditor.close());
scoreEditor.addEventListener('submit', event => {
  event.preventDefault();
  const hero = Number(scoreEditor.dataset.hero);
  const score = Number(scoreInput.value.replace(',', '.'));
  scoreEditor.close();
  if (score !== state.heroes[hero].score) {
    session.send({ action: 'set-score', hero, score, round: state.roundIndex });
  }
});

function createScoreStrip() {
  players.innerHTML = state.heroes.map((_, i) => `<li>
    <div class="player-total">
      ${portrait(i)}
      ${online ? '<span class="player-nickname"></span>' : ''}
      <strong class="score-number" aria-live="polite"></strong>
    </div>
    <button type="button" class="edit-score" data-action="edit-score" data-tid="edit-score-${i}" data-player="${i}" aria-haspopup="dialog">
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
        <path d="M3 21l5-1L21 7a2.8 2.8 0 0 0-4-4L4 16zM14 6l4 4"/>
      </svg>
    </button>
  </li>`).join('');
}
function refreshScores(entering = false) {
  const screen = gameScreen(state);
  const connected = state.heroes.filter(hero => hero.taken).length;
  const showNames = online && state.heroes.some(hero => hero.nickname);
  if (screen === 'cover') {
    content.querySelector('.lobby-players').innerHTML = state.heroes.map(({ taken, nickname, name }, i) => taken
      ? `<li class="lobby-player">${portrait(i)}<span>${escapeHtml(nickname || name)}</span></li>`
      : '').join('');
  }
  players.hidden = screen !== 'board' || !connected;
  players.classList.toggle('with-names', showNames);
  players.style.setProperty('--connected-count', connected);
  if (state.chooser != null) {
    const { nickname, name } = state.heroes[state.chooser];
    const caption = content.querySelector('.chooser strong');
    caption.textContent = nickname || name;
    caption.title = caption.textContent;
  }
  state.heroes.forEach(({ name, nickname, taken, score }, i) => {
    const item = players.children[i];
    item.hidden = !taken;
    item.classList.toggle('connected', online && taken);
    const number = item.querySelector('.score-number');
    const value = String(score);
    if (number.textContent !== value) number.textContent = value;
    const displayName = nickname || name;
    const label = displayName + ', очки: ' + value;
    if (number.getAttribute('aria-label') === label) return;
    number.setAttribute('aria-label', label);
    if (online) {
      const caption = item.querySelector('.player-nickname');
      caption.textContent = displayName;
      caption.title = displayName;
    }
    const button = item.querySelector('.edit-score');
    button.title = displayName + ', изменить счёт';
    button.setAttribute('aria-label', button.title);
  });
  if (screen === 'card') updateReview();
  if (state.standings) renderStandings(content, state, entering);
}

function openReview() {
  const dialog = document.createElement('dialog');
  dialog.className = 'review';
  dialog.setAttribute('aria-labelledby','review-title');
  dialog.innerHTML = `<form method="dialog"><button class="plain" aria-label="Закрыть" data-tid="close-review">×</button></form>
    <h2 id="review-title">${online ? 'Ответы игроков' : 'Начислить баллы'}</h2>
    ${online ? `<p class="review-key">${escapeHtml(state.correct)}</p>` : ''}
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
  trigger.hidden = !state.heroes.some(hero => hero.taken);
  const list = content.querySelector('#answers');
  if (!list) return;
  const card = state.question;
  const marked = state.marked;
  // Обновляем очки на месте, чтобы сохранить прокрутку и фокус на кнопке.
  state.heroes.forEach(({ name, nickname, taken, score }, i) => {
    if (!taken) return;
    const answer = state.answers[i];
    const bonus = state.bonuses?.[i] || 0;
    const oral = online && !answer;
    let item = list.querySelector(`[data-player="${i}"]`);
    if (!item) {
      item = document.createElement('article');
      item.dataset.player = i;
      item.className = 'review-card' + (oral ? ' unanswered' : '');
      item.innerHTML = `<header>${portrait(i)}<h3></h3><strong></strong></header>
        ${online ? `<p>${escapeHtml(answer || 'Без ответа')}</p>` : ''}
        ${bonus ? `<small>До подсказки · всего ${card.points + bonus} очков (+50%)</small>` : ''}
        <button type="button" class="plain" data-tid="${oral ? 'oral-' + i : 'mark'}" data-action="mark" data-hero="${i}"></button>`;
      list.append(item);
    }
    item.querySelector('h3').textContent = nickname || name;
    item.querySelector('strong').textContent = score + ' очк.';
    const button = item.querySelector('button');
    const selected = marked.includes(i);
    const label = oral ? 'Засчитать устно +' : 'Засчитать +';
    button.setAttribute('aria-pressed', String(selected));
    button.textContent = selected ? '✓ Засчитано · Отменить' : label + card.points + (bonus ? ` +${bonus} бонус` : '');
    button.setAttribute('aria-label', (nickname || name) + ', ' + button.textContent);
  });
}

function action(id, label, className = 'primary') {
  return '<button type="button" class="' + className + '" data-tid="' + id + '" data-action="' + id + '">' + label + '</button>';
}
function arrow(label) {
  return label + '<span class="arrow" aria-hidden="true">→</span>';
}
function questionCount() {
  return state.rounds.reduce((sum, round) => round.topics.reduce((count, topic) => count + topic.cards.length, sum), 0);
}
function localGameOptions() {
  const packs = state.packList.map(({ id, title }) =>
    `<option value="${escapeHtml(id)}"${id === state.builtinId ? ' selected' : ''}>${escapeHtml(title)}</option>`).join('');
  const counts = QuizGame.heroNames.map((_, i) =>
    `<option${i + 1 === state.heroes.length ? ' selected' : ''}>${i + 1}</option>`).join('');
  return `<div class="game-options">
    <label>Пак для игры
      <select data-tid="game-pack">
        ${state.builtinId ? '' : `<option selected disabled>${escapeHtml(state.title)}</option>`}
        ${packs}
        <option value="">Загрузить свой пак…</option>
      </select>
    </label>
    <label>Количество участников
      <select data-tid="player-count">${counts}</select>
    </label>
  </div>`;
}
content.addEventListener('change', event => {
  const select = event.target;
  if (select.matches('[data-tid="player-count"]')) session.setPlayerCount(Number(select.value));
  if (select.matches('[data-tid="game-pack"]')) {
    if (!select.value) {
      select.querySelector('option[selected]').selected = true;
      settings.showPopover({ source: select });
      fileInput.focus();
      return;
    }
    session.selectPack(select.value);
    content.querySelector('[data-tid="game-pack"]').focus({ preventScroll: true });
  }
});
function cover() {
  const { title, rounds } = state;
  const headline = title === 'Почта Деда Мороза' ? 'Новогодняя<em>почта</em>' : escapeHtml(title);
  const count = rounds.length + ' раунд' + (rounds.length===1?'':rounds.length<=4?'а':'ов') + ' &nbsp;·&nbsp; ' + questionCount() + ' вопросов';
  return `<section class="scene cover lobby"><h1>${headline}</h1>
    <p class="intro lobby-count" aria-live="polite">${online ? '' : count}</p>
    ${online ? '' : localGameOptions()}
    <ul class="lobby-players" aria-label="Участники игры"></ul>
    <button type="button" class="primary" data-tid="${online ? 'start' : 'board'}" data-action="start">${arrow('Начать игру')}</button>
    ${online && state.invites.length ? '<button type="button" class="plain lobby-copy" data-tid="lobby-copy" data-action="copy" data-index="0" aria-live="polite">Копировать ссылку</button>' : ''}
  </section>`;
}
function results() {
  const final = state.phase === 'finish';
  return `<section class="scene results">
    ${resultsHeading(state)}
    <div class="standings"></div>
    ${final ? action('restart', arrow('Сыграть ещё раз')) : action('continue', arrow('Следующий раунд'))}
    ${final ? `<p class="meta">Сыграно вопросов: ${state.used.length} из ${questionCount()}</p>` : ''}
  </section>`;
}
function board() {
  const { roundIndex, rounds, chooser } = state;
  const round = rounds[roundIndex];
  const played = new Set(state.used);
  const columns = round.topics.reduce((max, topic) => Math.max(max, topic.cards.length), 1);
  const rows = round.topics.map((topic, r) => {
    const cells = topic.cards.map((card, c) => {
      const id = r + '-' + c;
      const done = played.has(card.id);
      return `<button type="button" class="price${done ? ' played' : ''}" ${online && done ? 'disabled' : ''} data-action="card" data-tid="card-${id}" data-row="${r}" data-col="${c}" aria-label="${escapeHtml(topic.title)}, ${card.points} очков${done ? ', сыграно' : ''}"><span>${card.points}${done ? '<small aria-hidden="true">✓</small>' : ''}</span><i class="tile-art art-${r%4}-${c%4}" aria-hidden="true"></i></button>`;
    }).join('');
    return '<div class="topic">' + escapeHtml(topic.title) + '</div>' + cells;
  }).join('');
  const last = roundIndex === rounds.length - 1;
  const next = last ? 'finish' : 'next-round';
  const label = last ? 'Итоги игры' : 'Итоги раунда';
  const grid = `<div class="board-grid" style="--columns:${columns}">${rows}</div>`;
  return `<section class="scene board"><div class="board-head"><h1 class="plaque">Раунд ${roundIndex + 1} из ${rounds.length}</h1>
    <button type="button" class="results-icon" data-action="${next}" data-tid="${next}" aria-label="${label}" title="${label}"><span aria-hidden="true">${last ? '🏆' : '→'}</span></button>
    ${rounds.length > 1 ? `<p class="pack-text">${escapeHtml(round.title)}</p>` : ''}
    ${chooser == null ? '' : `<p class="chooser">${portrait(chooser)}<span>Вопрос выбирает<strong></strong></span></p>`}</div>
    ${columns > 3 ? '<div class="board-scroll">' + grid + '</div>' : grid}</section>`;
}
function showAttachment(index, questionMedia = false) {
  const pair = !questionMedia && answerMediaPair(state.media);
  const item = pair ? pair.audio : (questionMedia ? state.question.media : state.media)[index];
  const stage = content.querySelector(questionMedia ? '.question-media-stage' : '.media-stage');
  stage.querySelector('video,audio')?.pause();
  const source = assets.url(item.url);
  const label = escapeHtml(item.label);
  for (const button of content.querySelectorAll('.media-choices button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.index) === index));
  }
  function showError() {
    const message = document.createElement('p');
    message.className = 'media-error';
    message.textContent = 'Не удалось открыть файл «' + item.url + '».';
    stage.replaceChildren(message);
  }
  if (!source) { showError(); return; }
  const cover = pair && assets.url(pair.image.url);
  const media = {...item, url:source};
  if (item.type === 'video') stage.innerHTML = videoPanel(media, escapeHtml);
  else if (item.type === 'audio') stage.innerHTML = audioPanel(media, escapeHtml, cover && {...pair.image, url:cover});
  else stage.innerHTML = `<figure class="media-frame photo-mount"><img alt="${label}"></figure>`;
  const player = stage.querySelector(item.type === 'image' ? 'img' : item.type);
  player.onerror = () => { if (stage.contains(player)) showError(); };
  quizSound.syncMedia();
  if (item.type === 'image') player.src = source;
  else setupQuizMedia(player, true);
  showThumbnail(stage.querySelector('.photo-mount img'), (pair?.image || item).thumbnail);
}
function taskPanel(card, showAnswer) {
  const hasQuestionMedia = Boolean(card.media.length);
  const items = showAnswer ? state.media : card.media;
  const attachment = showAnswer ? 'attachment' : 'question-attachment';
  const choices = items?.length > 1 && !(showAnswer && answerMediaPair(items)) ? '<div class="media-choices">' + items.map((item, i) =>
    `<button type="button" class="plain" data-action="${attachment}" data-index="${i}" data-tid="${attachment}-${i}">${escapeHtml(item.label)}</button>`
  ).join('') + '</div>' : '';
  const stage = items?.length
    ? `<div class="media-wrap"><div class="media-stage${showAnswer ? '' : ' question-media-stage'}"></div>${choices}</div>` : '';
  return questionPanel(card, {
    hasQuestionMedia, media: stage, answer: showAnswer ? state.correct : null
  }, escapeHtml);
}
function question(phase) {
  const card = state.question;
  const panel = taskPanel(card, phase === 'review');
  const controls = phase === 'open' ? action('reveal', 'Показать ответ')
    : `<button type="button" class="primary show-answers" data-tid="show-answers" data-action="show-answers" aria-haspopup="dialog">${online ? 'Показать ответы игроков' : 'Начислить баллы'}</button>`;
  return `<section class="scene question"><div class="card-head">${action('board','← К табло','plain')}<span class="plaque">Вопрос за ${card.points}</span><span class="category">${escapeHtml(card.category)}</span></div>
    ${phase === 'open' ? '<quiz-countdown role="timer" aria-label="Время на ответ в секундах"></quiz-countdown>' : ''}
    <div class="card-content">
      ${panel}
      ${phase === 'open' ? '<span class="countdown-end" role="status"></span>' : ''}
      <div class="question-actions">${controls}</div>
    </div></section>`;
}
function startCountdown(duration, remainingMs) {
  const timer = content.querySelector('quiz-countdown');
  const deadline = Date.now() + remainingMs;
  function tick() {
    const remaining = Math.max(0, deadline - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    timer.update(duration, remaining);
    updateQuestionHint(content, state.question, remaining);
    if (seconds > 0) {
      countdownTimeout = setTimeout(tick, remaining - (seconds - 1) * 1000);
    } else {
      quizSound.finishTimer();
      content.querySelector('.countdown-end').textContent = 'Время вышло';
    }
  }
  quizSound.startTimer();
  tick();
  applyTimerMode();
}
function updateGame(next, files) {
  const changedPack = !state || state.packId !== next.packId;
  const changedScene = changedPack || state.phase !== next.phase || state.started !== next.started ||
    (next.phase === 'board' && (state.used.length !== next.used.length || state.chooser !== next.chooser)) ||
    state.roundIndex !== next.roundIndex || state.question?.turn !== next.question?.turn;
  state = next;
  if (changedPack) {
    if (settings.matches(':popover-open')) {
      renderPackList();
      packWarning.hidden = !fileInput.files.length;
    }
    assets.release();
    assets = packAssets(files || []);
  }
  if (players.childElementCount !== state.heroes.length) createScoreStrip();
  // Ответы и счёт меняются без перезапуска таймера и медиа.
  if (changedScene) {
    scoreEditor.close();
    render();
    const focus = content.querySelector('.answer:not([hidden]) h2') || content;
    focus.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  } else refreshScores();
  if (state.phase === 'open') {
    updateQuestionHint(content, state.question, state.question.deadline - state.now);
    const back = content.querySelector('[data-action="board"]');
    back.disabled = state.question.received > 0;
    back.title = back.disabled ? 'Уже есть ответы. Сначала покажите правильный ответ.' : 'Вернуться без розыгрыша';
  }
}
function render() {
  const screen = gameScreen(state);
  settings.querySelector('.settings-restart').hidden = screen !== 'board';
  clearTimeout(countdownTimeout);
  for (const player of content.querySelectorAll('video,audio')) player.pause();
  quizSound.syncMedia();
  const background = state.rounds[state.roundIndex].background;
  const url = background && (screen === 'board' || screen === 'card') && assets.url(background);
  document.body.classList.toggle('custom-background', Boolean(url));
  if (url) document.body.style.setProperty('--frame-art', `url("${url}"), url("media/festive-frame-lush.png?v=soft")`);
  else document.body.style.removeProperty('--frame-art');
  if (screen === 'board') content.innerHTML = board();
  else if (screen === 'card') {
    const { phase, question: task } = state;
    content.innerHTML = question(phase);
    if (content.querySelector('.media-stage')) showAttachment(0, phase === 'open');
    if (phase === 'open') startCountdown(task.duration, Math.max(0, task.deadline - state.now));
  }
  else content.innerHTML = state.standings ? results() : cover();
  content.scrollTop = 0;
  refreshScores(true);
}
function notify(message) {
  const notice = document.createElement('p');
  notice.className = 'media-error';
  notice.setAttribute('role', 'alert');
  notice.textContent = message;
  content.append(notice);
}
document.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const next = button.dataset.action;
  if (next === 'show-answers') { openReview(); return; }
  if (next === 'attachment' || next === 'question-attachment') {
    showAttachment(Number(button.dataset.index), next === 'question-attachment');
    return;
  }
  if (next === 'invite' || next === 'copy') {
    await session.invite(next, button);
    return;
  }
  if (!state) return;
  const data = { round: state.roundIndex, turn: state.question?.turn };
  switch (next) {
    case 'card': {
      const card = state.rounds[state.roundIndex].topics[button.dataset.row].cards[button.dataset.col];
      Object.assign(data, { action: 'open', id: card.id, seconds: questionSeconds });
      break;
    }
    case 'mark': {
      const hero = Number(button.dataset.hero);
      Object.assign(data, { action: 'mark', hero, correct: !state.marked.includes(hero) });
      break;
    }
    case 'edit-score': editScore(Number(button.dataset.player)); return;
    case 'reveal': data.action = 'lock'; break;
    case 'next-round': case 'finish': data.action = 'advance'; break;
    case 'restart-board': {
      const message = online
        ? 'Перезапустить игру с первого раунда? Счёт обнулится, и все вопросы снова станут доступны.'
        : 'Вернуться на стартовый экран? Счёт обнулится, и все вопросы снова станут доступны.';
      if (!confirm(message)) return;
      settings.hidePopover();
      Object.assign(data, { action: 'restart', fromBoard: true });
      break;
    }
    case 'start': case 'board': case 'continue': case 'restart': data.action = next; break;
    default: return;
  }
  await session.send(data);
});
// Обычные скрипты работают и при открытии index.html с диска через file://.
async function startQuiz() {
  const scripts = online ? ['host.js'] : ['quiz-demo.js', 'quiz-game.js', 'quiz-local.js'];
  if (online) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = 'host.css';
    document.head.append(style);
  }
  await Promise.all(scripts.map(src => new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Не удалось загрузить ' + src));
    document.head.append(script);
  })));
  session = online ? createOnlineSession(updateGame) : createLocalSession(updateGame);
  session.connect(questionSeconds);
}
startQuiz().catch(error => notify(error.message));
