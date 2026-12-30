function parseQuizPack(source) {
  let data;
  try { data = JSON.parse(source.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Не удалось прочитать JSON. Проверьте кавычки, запятые и скобки.'); }
  if (data?.schemaVersion !== 1) throw new Error('Нужен набор со schemaVersion, равным 1.');

  function text(value, field) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Заполните ' + field + '.');
    return value.trim();
  }
  function list(value, field) {
    if (!Array.isArray(value) || !value.length) throw new Error('Нужен непустой список ' + field + '.');
    return value;
  }
  function path(value, field) {
    const name = text(value, field);
    if (/[\\:\x00-\x1f]/.test(name) || name.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new Error('Укажите путь внутри папки набора в ' + field + '.');
    }
    return name;
  }

  const ids = new Set();
  function question(q, index, category) {
    const field = category + '.questions[' + index + ']';
    const id = text(q?.id, field + '.id');
    if (ids.has(id)) throw new Error('Повторяется id вопроса «' + id + '».');
    ids.add(id);
    if (!Number.isSafeInteger(q.points) || q.points < 1) throw new Error('Для «' + id + '» нужна целая положительная стоимость.');
    const prompt = text(q.prompt, field + '.prompt');
    const answer = text(q.answer, field + '.answer');
    function attachments(name) {
      const items = q[name] === undefined ? [] : q[name];
      if (!Array.isArray(items)) throw new Error(name + ' для «' + id + '» должен быть списком.');
      return items.map((item, i) => {
        if (!['audio','image','video'].includes(item?.type)) throw new Error('Неизвестный тип вложения у «' + id + '».');
        return { type: item.type, src: path(item.src, field + '.' + name + '.src'), label: item.label == null ? 'Вложение ' + (i + 1) : text(item.label, field + '.' + name + '.label') };
      });
    }
    const hint = q.hint == null ? '' : text(q.hint, field + '.hint');
    return { id, title: q.title == null ? '' : text(q.title, field + '.title'), hint, prompt, answer, points: q.points, questionMedia: attachments('questionMedia'), media: attachments('answerMedia') };
  }

  const rounds = list(data.rounds, 'rounds').map((r, i) => {
    const field = 'rounds[' + i + ']';
    return {
      title: text(r?.title, field + '.title'),
      background: r.background == null ? '' : path(r.background, field + '.background'),
      topics: list(r.categories, field + '.categories').map((c, j) => {
        const category = field + '.categories[' + j + ']';
        return { title: text(c?.title, category + '.title'), cards: list(c.questions, category + '.questions').map((q, k) => question(q, k, category)) };
      })
    };
  });
  return { title: text(data.title, 'title'), rounds };
}

function packAssets(files) {
  const entries = new Map(Array.from(files, file => [file.webkitRelativePath.split('/').slice(1).join('/'), file]));
  const urls = new Map();
  return {
    url(path) {
      if (path.startsWith('/question-attachment/') || path.startsWith('/attachment/')) return path;
      if (!entries.size) return path.split('/').map(encodeURIComponent).join('/');
      if (!entries.has(path)) return '';
      if (!urls.has(path)) urls.set(path, URL.createObjectURL(entries.get(path)));
      return urls.get(path);
    },
    release() { for (const url of urls.values()) URL.revokeObjectURL(url); }
  };
}

// Один формат набора для браузерной игры и локального сервера V2.
globalThis.parseQuizPack = parseQuizPack;

function quizView(state) {
  if (!state?.question) return 'none';
  return state.phase + ':' + state.question.turn;
}

async function revealPhoto(previous, image) {
  try { await image.decode(); }
  catch { return; } // При ошибке остаётся уже загруженная копия.
  if (!previous.isConnected) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    previous.replaceWith(image);
    return;
  }
  // Старая копия остаётся под новой до конца перехода, без вспышки фона.
  const layer = document.createElement('span');
  layer.className = 'photo-transition';
  layer.style.backgroundImage = 'url(' + JSON.stringify(previous.src) + ')';
  previous.replaceWith(layer);
  layer.append(image);
  const fade = image.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  fade.onfinish = fade.oncancel = () => layer.replaceWith(image);
}

// Пока загружается чёткое фото, показываем миниатюру из ответа сервера.
function showThumbnail(image, thumbnail) {
  if (!thumbnail || !image || image.complete) return;
  const small = new Image();
  small.className = image.className;
  small.alt = image.alt;
  small.onload = () => {
    if (image.complete) return;
    const ratio = small.naturalWidth / small.naturalHeight;
    small.style.width = `min(${880 * Math.min(1, ratio)}px, (var(--photo-height, 100cqh) - var(--rim) - var(--foot)) * ${ratio})`;
    image.style.width = small.style.width;
    image.style.aspectRatio = String(ratio);
    image.style.objectFit = 'contain';
    image.replaceWith(small);
    revealPhoto(small, image);
  };
  small.src = thumbnail;
}

// Текстовые и мультимедийные вопросы используют одно окно на всех экранах.
function questionLayout({title, prompt}, hasQuestionMedia) {
  if (hasQuestionMedia) return { heading: prompt, caption: title };
  // Старые наборы хранили эмодзи в конце строки «Угадайте …: 🦁👑».
  const emoji = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\s]+$/u;
  const split = prompt.lastIndexOf(':');
  const suffix = prompt.slice(split + 1).trim();
  if (suffix && emoji.test(suffix)) {
    return { heading: split > 0 ? prompt.slice(0, split).trim() : title, caption: split > 0 ? title : '',
      text: suffix, style: 'emoji' };
  }
  if (!title) {
    const {heading, detail} = splitQuestion(prompt);
    if (detail) return {heading, text: detail, style: 'prose'};
  }
  return { heading: title, text: prompt, style: prompt.length <= 16 ? 'short' : 'prose' };
}

// В старых наборах формулировка и пояснение могут быть записаны вместе.
const sentences = new Intl.Segmenter('ru', {granularity: 'sentence'});
function splitQuestion(value) {
  const parts = Array.from(sentences.segment(value), part => part.segment.trim()).filter(Boolean);
  const index = parts.findIndex(part => part.endsWith('?'));
  const [heading] = parts.splice(Math.max(0, index), 1);
  return {heading, detail: parts.join(' ')};
}

// Порядок вложений зависит от того, кто первым сохранил правки в редакторе.
function answerMediaPair(items) {
  if (items?.length !== 2) return null;
  const image = items.find(item => item.type === 'image');
  const audio = items.find(item => item.type === 'audio');
  return image && audio ? {image, audio} : null;
}

// Обе страницы используют один плеер. Адрес ответа приходит только после раскрытия.
function audioPanel(item, escape, cover) {
  const image = cover
    ? '<span class="photo-mount"><img class="answer-cover question-asset" src="'+escape(cover.url)+'" alt="'+escape(cover.label)+'"></span>'
    : '';
  return '<div class="music">'+
    '<button class="track-toggle" type="button" data-tid="track-toggle" aria-label="Воспроизвести">'+
      image+'<span class="headphones" aria-hidden="true"></span>'+
      '<span class="play-hint" hidden>▶ Включить звук</span>'+
    '</button>'+
    trackControls(item, escape)+
  '</div>';
}

function videoPanel(item, escape) {
  return `<div class="video-player">
    <div class="media-frame television">
        <video class="question-asset" data-src="${escape(item.url)}" aria-label="${escape(item.label)}" playsinline preload="metadata"></video>
        <span class="tuner" aria-hidden="true"><span class="speaker-grille"></span></span>
        ${trackControls(item, escape)}
    </div>
  </div>`;
}

function trackControls(item, escape) {
  const video = item.type === 'video';
  const frost = `<svg class="track-frost" viewBox="0 0 40 44" aria-hidden="true">
    <g transform="translate(19 22)" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
      ${Array.from({length:6}, (_, i) => `<path transform="rotate(${60*i})" d="M0 0V-14M-3.5-11 0-8l3.5-3M-3.5-2 0-6l3.5 4"/>`).join('')}
    </g>
    <path fill="currentColor" d="M5 3l1 4 3 1-3 1-1 4-1-4-3-1 3-1zM30 30l1.5 5 4 1-4 1-1.5 5-1.5-5-4-1 4-1z"/>
  </svg>`;
  return `<div class="track-controls" role="group" aria-label="${escape(item.label)}">
    ${video ? '' : `<audio class="question-asset" data-src="${escape(item.url)}" playsinline preload="metadata"></audio>`}
    ${frost}
    <div class="track-bar">
      <button type="button" class="track-play" aria-label="Воспроизвести"></button>
      <span class="track-time">0:00</span>
      <span class="track-timeline">
        <input class="track-seek" type="range" aria-label="Перемотка" min="0" max="0" step="0.1" value="0" disabled>
        <span class="track-progress" aria-hidden="true"></span>
      </span>
      <span class="track-duration">–:––</span>
      <button type="button" class="track-mute" aria-label="Выключить звук фрагмента">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor"/>
          <path class="sound-waves" d="M16 8.5a5 5 0 0 1 0 7M19 5.5a9 9 0 0 1 0 13"/>
          <path class="sound-off" d="m16 10 5 5m0-5-5 5"/>
        </svg>
      </button>
      ${video ? `<button type="button" class="track-fullscreen" aria-label="Развернуть видео">
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">
          <path/>
        </svg>
      </button>` : ''}
      <button type="button" class="track-more" aria-label="Настройки плеера" title="Настройки плеера"></button>
      <div class="track-options" popover>
        <label>Громкость <input type="range" min="0" max="100" value="100"></label>
        <label>Скорость <select>
          ${[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(rate =>
            `<option value="${rate}"${rate === 1 ? ' selected' : ''}>${rate.toLocaleString('ru')}×</option>`).join('')}
        </select></label>
        ${video && document.pictureInPictureEnabled ? '<button class="track-pip" type="button">Картинка в картинке</button>' : ''}
        <a download>Скачать ${video ? 'видео' : 'аудио'}</a>
      </div>
    </div>
    ${frost}
  </div>`;
}

function setupQuizMedia(player, autoplay) {
  const screen = player.closest('.video-player');
  const controls = screen ? screen.querySelector('.track-controls') : player.closest('.track-controls');
  const toggle = player.closest('.music')?.querySelector('.track-toggle');
  const hint = toggle?.querySelector('.play-hint');
  const cover = toggle?.querySelector('img');
  if (cover) cover.onerror = () => cover.closest('.photo-mount').remove();
  const playButton = controls.querySelector('.track-play');
  const seek = controls.querySelector('.track-seek');
  const marker = controls.querySelector('.track-progress');
  const elapsed = controls.querySelector('.track-time');
  const duration = controls.querySelector('.track-duration');
  const mute = controls.querySelector('.track-mute');
  const options = controls.querySelector('.track-options');
  controls.querySelector('.track-more').popoverTargetElement = options;
  const volume = options.querySelector('input');
  const speed = options.querySelector('select');
  speed.addEventListener('change', () => { player.playbackRate = Number(speed.value); });
  options.querySelector('a').href = player.dataset.src;
  function time(seconds) {
    return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  }
  // Шаг клавиатуры остаётся 0,1 с, а бегунок следует за точным временем записи.
  let framePending = false;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function drawProgress() {
    const length = player.duration;
    const fraction = length > 0 ? player.currentTime / length : 0;
    marker.style.transform = 'translate3d(' + fraction * 100 + '%, 0, 0)';
    if (framePending || player.paused || !player.isConnected || player.error ||
        player.readyState < player.HAVE_FUTURE_DATA || reducedMotion.matches) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      drawProgress();
    });
  }
  function progress() {
    const length = Number.isFinite(player.duration) ? player.duration : 0;
    seek.disabled = !length;
    seek.max = length;
    seek.value = player.currentTime;
    drawProgress();
    elapsed.textContent = time(player.currentTime);
    duration.textContent = length ? time(length) : '–:––';
    seek.setAttribute('aria-valuetext', elapsed.textContent + ' из ' + duration.textContent);
  }
  function sound() {
    const silent = player.muted || !player.volume;
    mute.classList.toggle('silent', silent);
    mute.title = silent ? 'Включить звук фрагмента' : 'Выключить звук фрагмента';
    mute.setAttribute('aria-label', mute.title);
    volume.value = Math.round(player.volume * 100);
  }
  function update() {
    const text = player.paused ? 'Воспроизвести' : 'Пауза';
    playButton.classList.toggle('playing', !player.paused);
    for (const button of [playButton, toggle]) {
      if (!button) continue;
      button.setAttribute('aria-label', text);
      button.title = text;
    }
    if (hint && !player.paused) hint.hidden = true;
  }
  function play(automatic = false) {
    player.play().catch(error => {
      if (!player.isConnected || error.name === 'AbortError' || player.error) return;
      if (automatic && screen && !player.muted && error.name === 'NotAllowedError') {
        player.muted = true;
        return play();
      }
      if (!hint) return;
      hint.hidden = false;
      toggle.setAttribute('aria-label', 'Включить звук');
    });
  }
  function togglePlayback() {
    if (player.paused) play();
    else player.pause();
    // При паузе и повторном запуске сразу показываем новую позицию.
    progress();
  }
  if (screen) setupVideoControls(screen, player, togglePlayback);
  toggle?.addEventListener('click', togglePlayback);
  playButton.addEventListener('click', togglePlayback);
  seek.addEventListener('input', () => {
    player.currentTime = seek.valueAsNumber;
    progress();
  });
  mute.addEventListener('click', () => {
    if (!player.volume) {
      player.volume = 1;
      player.muted = false;
    } else player.muted = !player.muted;
  });
  volume.addEventListener('input', () => {
    player.volume = volume.valueAsNumber / 100;
    player.muted = false;
  });
  player.addEventListener('volumechange', sound);
  player.addEventListener('durationchange', progress);
  player.addEventListener('timeupdate', progress);
  player.addEventListener('playing', drawProgress);
  player.addEventListener('play', update);
  player.addEventListener('pause', update);
  player.addEventListener('ended', update);
  player.src = player.dataset.src;
  sound();
  update();
  if (autoplay) play(true);
}

function setupVideoControls(screen, video, togglePlayback) {
  let timer;
  function showControls() {
    clearTimeout(timer);
    screen.classList.remove('idle');
    if (!video.paused) timer = setTimeout(() => screen.classList.add('idle'), 2200);
  }
  video.addEventListener('click', togglePlayback);
  video.addEventListener('play', showControls);
  video.addEventListener('pause', showControls);
  screen.addEventListener('pointermove', showControls);
  screen.addEventListener('pointerdown', showControls);
  screen.addEventListener('keydown', showControls);

  const expand = screen.querySelector('.track-fullscreen');
  function updateFullscreen() {
    const full = document.fullscreenElement === screen;
    expand.title = full ? 'Свернуть видео' : 'Развернуть видео';
    expand.setAttribute('aria-label', expand.title);
    expand.querySelector('path').setAttribute('d', full
      ? 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4'
      : 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5');
    showControls();
  }
  expand.hidden = !document.fullscreenEnabled && !video.webkitEnterFullscreen;
  expand.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement === screen) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await screen.requestFullscreen();
      else video.webkitEnterFullscreen();
    } catch { expand.hidden = true; }
  });
  screen.addEventListener('fullscreenchange', updateFullscreen);
  updateFullscreen();
  const pip = screen.querySelector('.track-pip');
  pip?.addEventListener('click', async () => {
    try {
      if (document.pictureInPictureElement === video) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
      pip.closest('[popover]').hidePopover();
    } catch { pip.hidden = true; }
  });
}

function updateQuestionHint(root, card, remainingMs) {
  if (!card.hint && !card.hintAt) return;
  const slot = root.querySelector('.question-hint');
  if (!slot) return;
  let text = card.hint;
  if (!text) {
    const seconds = Math.ceil((remainingMs - (card.deadline - card.hintAt)) / 1000);
    text = seconds > 0
      ? `До подсказки ${seconds} с · ${card.points + card.hintBonus} очков (+50%)`
      : 'Открываем подсказку…';
  }
  if (slot.textContent !== text) slot.textContent = text;
}

function questionPanel(card, {hasQuestionMedia, media, answer, answerLabel = 'Ответ'}, escape) {
  const layout = questionLayout(card, hasQuestionMedia);
  const {caption, text, style} = layout;
  const {heading, detail} = splitQuestion(layout.heading || '');
  const title = heading ? '<h1 class="question-heading">' + escape(heading) + '</h1>' : '';
  const note = [caption, detail].filter(Boolean).map(escape);
  if (card.hint || card.hintAt) note.push('<span class="question-hint"></span>');
  const hint = note.length ? '<p class="question-note">' + note.join(' · ') + '</p>' : '';
  const clue = text ? '<p class="prompt clue-' + style + '"><span>' + escape(text) + '</span></p>' : '';
  const solution = answer
    ? '<div class="answer-text"><span class="answer-label">' + answerLabel + '</span><h2 tabindex="-1">' + escape(answer) + '</h2></div>' + media
    : '';
  return '<div class="question-intro">' + title + '</div><div class="question-window">' +
    (answer ? '' : hint + clue + media) +
    '<div class="answer"' + (answer ? '' : ' inert hidden') + '>' + solution + '</div></div>';
}
