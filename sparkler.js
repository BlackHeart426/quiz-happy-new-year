class QuizSparkler extends HTMLElement {
  connectedCallback() {
    if (this.childElementCount) return;
    const sparks = document.createDocumentFragment();
    for (let i = 0; i < 44; i++) {
      const spark = document.createElement('span');
      const distance = 6 + 32 * Math.random() ** 1.5;
      const cycle = 340 + Math.random() * 540;
      // У каждой искры свой ритм, чтобы вспышки не складывались в ровные лучи.
      spark.style.setProperty('--angle', Math.random() * 360 + 'deg');
      spark.style.setProperty('--flight', distance + 'px');
      spark.style.setProperty('--tail', 2 + distance * .23 + 'px');
      spark.style.setProperty('--fall', distance * .22 + 'px');
      spark.style.setProperty('--cycle', cycle + 'ms');
      spark.style.setProperty('--phase', -Math.random() * cycle + 'ms');
      if (distance > 25 && i % 3 === 0) spark.className = 'forked';
      sparks.append(spark);
    }
    this.append(sparks);
  }
}
customElements.define('quiz-sparkler', QuizSparkler);

class QuizFrameTrack extends HTMLElement {
  connectedCallback() {
    this.innerHTML = `<span class="frame-quarter">
      <svg width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2">
        <path pathLength="1" stroke-dasharray="1"/>
      </svg>
      <quiz-sparkler class="ember"></quiz-sparkler>
    </span>`.repeat(4);
    // Один путь задаёт и золотую линию, и движение огня. Остальные углы зеркальны.
    this.observer = new ResizeObserver(([entry]) => {
      const {width, height} = entry.contentRect;
      const r = parseFloat(getComputedStyle(this.parentElement).borderTopRightRadius);
      const path = `M${width/2} .5 H${width-r} A${r-.5} ${r-.5} 0 0 1 ${width-.5} ${r} V${height/2}`;
      for (const line of this.querySelectorAll('path')) line.setAttribute('d', path);
      this.style.setProperty('--quarter', `path("${path}")`);
    });
    this.observer.observe(this);
  }

  disconnectedCallback() {
    this.observer.disconnect();
  }
}
customElements.define('quiz-frame-track', QuizFrameTrack);

class QuizCountdown extends HTMLElement {
  setFrame(frame) {
    this.track?.remove();
    this.track = null;
    this.classList.toggle('on-frame', Boolean(frame));
    if (!frame || !this.seconds) return;

    const track = document.createElement('quiz-frame-track');
    track.setAttribute('aria-hidden', 'true');
    // Первая секунда уже списана при открытии вопроса.
    const travel = this.duration - 1;
    track.style.setProperty('--burn-seconds', travel);
    track.style.setProperty('--burn-delay', Math.min(0, this.deadline - Date.now() - travel * 1000) + 'ms');
    frame.append(track);
    this.track = track;
  }

  reset() {
    this.seconds = undefined;
    this.innerHTML = `
      <span class="countdown-track" aria-hidden="true">
        <svg viewBox="0 0 100 100" fill="none" stroke-width="5">
          <circle cx="50" cy="50" r="47" stroke="#544839"/>
          <circle class="countdown-arc" cx="50" cy="50" r="47" pathLength="1"
            stroke="currentColor" stroke-dasharray="1" stroke-linecap="round"/>
        </svg>
        <span class="countdown-orbit"><quiz-sparkler class="ember"></quiz-sparkler></span>
      </span>
      <span class="countdown-time"></span>`;
    this.time = this.querySelector('.countdown-time');
  }

  update(duration, remainingMs) {
    const seconds = Math.min(duration, Math.ceil(remainingMs / 1000));
    if (seconds === this.seconds) return;
    if (this.seconds === undefined) {
      if (!this.time) this.reset();
      this.duration = duration;
      this.deadline = Date.now() + remainingMs;
      // При открытии уже идущего вопроса дуга и огонь стартуют с одной отметки.
      this.style.setProperty('--burn-seconds', duration);
      this.style.setProperty('--burn-delay', (remainingMs - duration * 1000) + 'ms');
    }
    this.renderSeconds(seconds);
    this.seconds = seconds;
    this.classList.toggle('last-seconds', seconds > 0 && seconds <= 5);
    this.classList.toggle('three-digits', seconds >= 100);
    this.toggleAttribute('data-expired', seconds === 0);
    if (!seconds) this.track?.remove();
    if (this.getAttribute('role') === 'progressbar') this.setAttribute('aria-valuenow', seconds);
  }

  renderSeconds(seconds) {
    const next = String(seconds);
    if (this.seconds !== seconds + 1) {
      this.time.textContent = next;
      return;
    }

    // Прокручиваем только изменившиеся разряды. При смене длины центрируем оба числа.
    const previous = String(this.seconds);
    let start = 0;
    if (previous.length === next.length) {
      while (previous[start] === next[start]) start++;
    }
    const roll = document.createElement('span');
    roll.dataset.previous = previous.slice(start);
    roll.textContent = next.slice(start);
    this.time.replaceChildren(next.slice(0, start), roll);
  }
}
customElements.define('quiz-countdown', QuizCountdown);

function setupTimerMode(container, storageKey) {
  const button = document.querySelector('[data-tid="frame-timer"]');
  let frame = false;
  try { frame = localStorage.getItem(storageKey) === 'true'; }
  catch { /* При запрете хранения оставляем цифровой таймер. */ }

  function applyMode() {
    button.setAttribute('aria-pressed', String(frame));
    button.title = frame ? 'Показать цифровой таймер' : 'Показать таймер по рамке вопроса';
    container.querySelector('quiz-countdown')?.setFrame(frame ? container.querySelector('.question-window') : null);
  }
  applyMode();
  button.addEventListener('click', () => {
    frame = !frame;
    applyMode();
    try { localStorage.setItem(storageKey, String(frame)); }
    catch { /* Выбор остаётся в текущей игре. */ }
  });
  return applyMode;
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

function setupSceneControls(container, notify, storagePrefix) {
  const controls = document.querySelector('.scene-controls');
  controls.insertAdjacentHTML('afterbegin', `
    <div class="music-control">
      <button type="button" data-action="music" data-tid="music" aria-label="Включить музыку" title="Включить музыку" aria-pressed="false"><span aria-hidden="true">♫</span></button>
      <div class="volume-panel">
        <label for="music-volume">Громкость музыки <output id="music-volume-value" for="music-volume">20%</output></label>
        <input id="music-volume" data-tid="music-volume" type="range" min="0" max="100" value="20" aria-label="Громкость музыки">
      </div>
    </div>
    <button type="button" data-action="sound" data-tid="sound" aria-label="Выключить все звуки" title="Выключить все звуки" aria-pressed="false"><span aria-hidden="true">🔊</span></button>
    <button type="button" data-action="snow" data-tid="snow" aria-label="Снег" title="Снег" aria-pressed="false"><span aria-hidden="true">❄</span></button>
    <button type="button" data-tid="frame-timer" aria-label="Таймер по рамке вопроса" aria-pressed="false">
      <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <path d="M8 5H5a3 3 0 0 0-3 3v8a3 3 0 0 0 3 3h3m8 0h3a3 3 0 0 0 3-3V8a3 3 0 0 0-3-3h-3"/>
        <path fill="currentColor" stroke="none" d="M12 1l1.2 2.8L16 5l-2.8 1.2L12 9l-1.2-2.8L8 5l2.8-1.2zM12 15l1.2 2.8L16 19l-2.8 1.2L12 23l-1.2-2.8L8 19l2.8-1.2z"/>
      </svg>
    </button>
    <button type="button" data-action="fullscreen" data-tid="fullscreen" aria-label="На весь экран" title="На весь экран" aria-pressed="false"><span aria-hidden="true">⛶</span></button>`);

  const applyTimerMode = setupTimerMode(container, storagePrefix + 'frame-timer');
  const quizSound = setupQuizSound(container, notify, storagePrefix + 'music-volume');
  const snow = controls.querySelector('[data-action="snow"]');
  snow.addEventListener('click', () => toggleSnow(snow));

  const fullscreen = controls.querySelector('[data-action="fullscreen"]');
  fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { notify('Полноэкранный режим недоступен в этом окне.'); }
  });
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран';
    fullscreen.title = label;
    fullscreen.setAttribute('aria-label', label);
    fullscreen.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
  });
  return { applyTimerMode, quizSound };
}
