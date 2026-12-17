const quizSound = (() => {
  const button = document.querySelector('[data-action="music"]');
  const music = document.querySelector('#background-music');
  const soundButton = document.querySelector('[data-action="sound"]');
  const musicControl = document.querySelector('.music-control');
  const volume = document.querySelector('#music-volume');
  const volumeValue = document.querySelector('#music-volume-value');
  const volumeKey = 'winter-quiz.music-volume';
  const clock = document.querySelector('#timer-clock');
  let playing = false;
  let timerFinished = false;
  let muted = false;
  let mediaPlaying = false;

  try {
    const savedVolume = localStorage.getItem(volumeKey);
    if (savedVolume !== null && Number.isFinite(Number(savedVolume)) && Number(savedVolume) >= 0 && Number(savedVolume) <= 100) {
      volume.value = savedVolume;
    }
  } catch { /* При запрете хранения громкость действует в текущей вкладке. */ }

  function updateVolume() {
    music.volume = Number(volume.value) / 100;
    volumeValue.value = volume.value + '%';
  }
  updateVolume();
  volume.addEventListener('input', () => {
    updateVolume();
    try { localStorage.setItem(volumeKey, volume.value); }
    catch { /* Громкость уже изменена для текущей вкладки. */ }
  });
  button.addEventListener('click', () => {
    if (matchMedia('(hover: none)').matches) musicControl.classList.add('volume-open');
  });
  document.addEventListener('pointerdown', event => {
    if (!musicControl.contains(event.target)) musicControl.classList.remove('volume-open');
  });
  if (clock) {
    clock.volume = 0.9;
  }

  async function toggle() {
    if (playing) {
      playing = false;
      music.pause();
    } else {
      try {
        await music.play();
        playing = true;
      } catch {
        music.pause();
        notify('Не удалось включить музыку. Проверьте доступность файла.');
      }
    }
    button.setAttribute('aria-pressed', String(playing));
    button.title = playing ? 'Выключить музыку' : 'Включить музыку';
    button.setAttribute('aria-label', button.title);
  }

  function startTimer() {
    timerFinished = false;
    if (clock) { clock.pause(); clock.currentTime = 0; }
  }

  function stopTimer() {}

  function finishTimer() {
    stopTimer();
    if (timerFinished) return;
    timerFinished = true;
    if (clock) { clock.currentTime = 0; clock.play().catch(() => {}); }
  }

  function updateMute() {
    music.muted = muted || mediaPlaying;
    if (clock) clock.muted = muted;
    document.querySelectorAll('#content audio, #content video').forEach(player => { player.muted = muted; });
  }

  function toggleSound() {
    muted = !muted;
    updateMute();
    soundButton.setAttribute('aria-pressed', String(muted));
    soundButton.title = muted ? 'Включить все звуки' : 'Выключить все звуки';
    soundButton.setAttribute('aria-label', soundButton.title);
    soundButton.firstElementChild.textContent = muted ? '🔇' : '🔊';
  }

  function media(active) {
    mediaPlaying = active;
    updateMute();
  }

  return { toggle, toggleSound, startTimer, stopTimer, finishTimer, media };
})();
