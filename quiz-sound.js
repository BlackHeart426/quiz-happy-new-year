function setupQuizSound(container, notify, volumeKey) {
  const button = document.querySelector('[data-action="music"]');
  const music = document.querySelector('#background-music');
  const soundButton = document.querySelector('[data-action="sound"]');
  const musicControl = document.querySelector('.music-control');
  const volume = document.querySelector('#music-volume');
  const volumeValue = document.querySelector('#music-volume-value');
  const clock = document.querySelector('#timer-clock');
  let playing = false;
  let timerFinished = false;
  let muted = false;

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

  function finishTimer() {
    if (timerFinished) return;
    timerFinished = true;
    if (clock) { clock.currentTime = 0; clock.play().catch(() => {}); }
  }

  function syncMusic() {
    const players = [...container.querySelectorAll('audio, video')];
    music.muted = muted || players.some(player => !player.paused && !player.ended);
  }

  function syncMedia() {
    syncMusic();
    if (clock) clock.muted = muted;
    for (const player of container.querySelectorAll('audio, video')) player.muted = muted;
  }

  function toggleSound() {
    muted = !muted;
    syncMedia();
    soundButton.setAttribute('aria-pressed', String(muted));
    soundButton.title = muted ? 'Включить все звуки' : 'Выключить все звуки';
    soundButton.setAttribute('aria-label', soundButton.title);
    soundButton.firstElementChild.textContent = muted ? '🔇' : '🔊';
  }

  button.addEventListener('click', event => {
    toggle();
    if (event.pointerType === 'touch' || matchMedia('(hover: none)').matches) {
      musicControl.classList.add('volume-open');
    }
  });
  soundButton.addEventListener('click', toggleSound);
  for (const event of ['play', 'pause', 'ended']) {
    container.addEventListener(event, syncMusic, true);
  }
  return { startTimer, finishTimer, syncMedia };
}
