const endpoint = '/api' + location.pathname;
const scene = document.querySelector('#scene');
const message = document.querySelector('#message');
const photoViewer = document.querySelector('#photo-viewer');
const photoStage = photoViewer.querySelector('.photo-stage');
const photoZoom = photoViewer.querySelector('#photo-zoom');
const mobilePlayer = matchMedia('(max-width: 700px), (pointer: coarse)');
const { applyTimerMode, quizSound } = setupSceneControls(scene, text => { message.textContent = text; }, 'winter-quiz.player-');
document.querySelector('#role').textContent = 'Участник';
const html = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const portrait = i => '<span aria-hidden="true" class="portrait portrait-'+i+'"></span>';
let state, layout, drawn = -1, remainingUntil = 0, submittingTurn = null;
async function request(data) {
  const options=data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {cache:'no-store'};
  options.headers = { ...options.headers, 'X-Quiz-View': quizView(state?.hero == null ? null : state) };
  const response = await fetch(endpoint,{...options,signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw Object.assign(new Error(await response.text()), {status:response.status});
  return response.json();
}
const nameHint = 'Оставьте поле пустым, чтобы играть под именем героя.';
function roundBoard(s) {
  const title = s.round.replace(/^Раунд\s+\d+\.\s+/i, '');
  const rows = s.topics.map(({ title, cards }) => {
    const prices = cards.map(({ points, played }) =>
      `<li class="price${played ? ' played' : ''}" aria-label="${points} очков${played ? ', сыграно' : ''}">
        <span>${points}</span>${played ? '<small aria-hidden="true">✓</small>' : ''}
      </li>`).join('');
    return `<div class="topic">${html(title)}</div><ul aria-label="${html(title)}">${prices}</ul>`;
  }).join('');
  return `<section id="round-board" aria-label="Вопросы раунда">
    <p class="cover-kicker">Раунд ${s.roundIndex + 1} из ${s.roundCount}</p>
    <h2 class="pack-text">${html(title)}</h2>
    ${s.chooser === s.hero ? '<p class="your-choice">Вы выбираете вопрос. Назовите тему и цену вслух.</p>' : ''}
    <div class="board-grid">${rows}</div>
  </section>`;
}
function board(s) {
  const { name, nickname } = s.heroes[s.hero];
  return `<div id="round-info"></div>
    <form id="name-form">
      <label for="player-name">Ваше имя в игре</label>
      <input id="player-name" data-tid="player-name" name="nickname" autocomplete="nickname"
        maxlength="24" placeholder="${html(name)}" value="${html(nickname || '')}" aria-describedby="name-hint">
      <button class="primary" type="submit" data-tid="save-name" disabled>Сохранить</button>
      <small id="name-hint" role="status">${nameHint}</small>
    </form>
    <p class="waiting">Когда ведущий откроет вопрос, здесь появится поле для ответа.</p>
    <p class="own-score" aria-live="polite"></p>`;
}
const draftKey='quiz-v2-answer-draft' + location.pathname.slice('/play'.length);
function readDraft(s){
  try {
    const draft=JSON.parse(localStorage.getItem(draftKey));
    if(draft?.turn===s.question.turn && draft.hero===s.hero && draft.base===s.ownAnswer)return draft.text;
  } catch {}
  return s.ownAnswer || '';
}
function rememberDraft(s,text){
  try {
    if(text===s.ownAnswer)localStorage.removeItem(draftKey);
    else localStorage.setItem(draftKey,JSON.stringify({turn:s.question.turn,hero:s.hero,base:s.ownAnswer,text}));
  } catch {}
}
function answerTrack(s) {
  if (s.phase !== 'review') return null;
  if (s.media?.length === 1 && s.media[0].type === 'audio') return {audio:s.media[0]};
  return answerMediaPair(s.media);
}

function answerFeedback(s, value) {
  if (value.trim() !== s.ownAnswer) {
    if (s.ownBonus && s.question.hint) return 'Отправите исправление — бонус сгорит';
    return s.ownAnswer ? 'Изменения ещё не отправлены' : 'Черновик · ещё не отправлен';
  }
  if (s.ownBonus) return 'Ответ отправлен до подсказки · +' + s.ownBonus + ' за верный ответ';
  return s.ownAnswer ? 'Ответ отправлен' : s.phase === 'open' ? '' : 'Ответ не отправлен';
}
function photoButton(item, cover = false) {
  const image = cover ? '' : '<img class="question-asset" src="'+html(item.url)+'" alt="'+html(item.label)+'">';
  const original = item.originalUrl ? ' data-original="'+html(item.originalUrl)+'"' : '';
  return '<button type="button" class="photo-open'+(cover ? '' : ' photo-mount')+'" aria-label="Увеличить фото" aria-haspopup="dialog"'+original+'>'+image+
    '<svg aria-hidden="true" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">'+
    '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6M7 10h6m-3-3v6"/></svg></button>';
}
function setPhotoZoom(zoomed) {
  photoStage.classList.toggle('zoomed', zoomed);
  photoZoom.textContent = zoomed ? '1×' : '2×';
  photoZoom.setAttribute('aria-label', zoomed ? 'Показать целиком' : 'Увеличить вдвое');
  photoStage.scrollLeft = (photoStage.scrollWidth - photoStage.clientWidth) / 2;
  photoStage.scrollTop = (photoStage.scrollHeight - photoStage.clientHeight) / 2;
}
photoViewer.addEventListener('click', event => {
  if (event.target === photoZoom) setPhotoZoom(!photoStage.classList.contains('zoomed'));
  else photoViewer.close();
});
photoViewer.addEventListener('close', () => {
  if (!photoViewer.open) photoStage.replaceChildren();
});

function card(s) {
  const q=s.question;
  let body='<p class="caption">'+html(q.category)+' · '+q.points+' очков</p>';
  const track = answerTrack(s);
  function media(items) {
    if (track) return '<div class="media-stage">'+audioPanel(track.audio, html, track.image)+
      (track.image ? photoButton(track.image, true) : '')+'</div>';
    return (items || []).map(item=>item.type==='image'
      ? '<figure>'+photoButton(item)+'</figure>'
      : '<figure>'+(item.type==='video' && item.label===q.category ? '' : '<figcaption>'+html(item.label)+'</figcaption>')+
        (item.type==='audio' ? trackControls(item, html) : videoPanel(item, html))+'</figure>').join('');
  }
  const items=s.phase==='review' ? s.media : q.media;
  body+=questionPanel(q,{
    hasQuestionMedia:q.media.length>0,
    media:items.length ? '<div class="media-wrap">'+media(items)+'</div>' : '',
    answer:s.correct, answerLabel:track ? 'Ответ' : 'Время вышло · Правильный ответ'
  },html);
  if(s.phase==='open') body+='<quiz-countdown id="progress" role="progressbar" aria-label="Оставшееся время в секундах" aria-valuemin="0" aria-valuemax="'+q.duration+'"></quiz-countdown>'+
    '<span class="countdown-end" role="status">Время вышло</span>';
  {
    const open=s.phase==='open';
    const value=open?readDraft(s):s.ownAnswer || '';
    const feedback=answerFeedback(s,value);
    body+='<form id="answer-form"><label for="answer">Ваш ответ</label><textarea maxlength="500" id="answer" data-tid="answer" '+(open?'':'disabled')+'>'+html(value)+'</textarea>'+
      (open?'<button class="primary" type="submit" data-tid="send-answer" disabled>Отправить ответ</button>':'')+
      '<p class="feedback" role="status" id="saved">'+feedback+'</p></form>';
  }
  return body;
}
function clock() {
  if(state?.phase!=='open') return;
  const left=Math.max(0,remainingUntil-performance.now());
  updateQuestionHint(scene,state.question,left);
  const progress=document.querySelector('#progress');
  if(progress) progress.update(state.question.duration,left);
  const input=document.querySelector('#answer');
  if(input){
    input.disabled=left===0;
    const send=input.form.querySelector('[type=submit]');
    const text=input.value.trim();
    const startAnswer=mobilePlayer.matches && !text && !state.ownAnswer;
    send.disabled=input.disabled || submittingTurn===state.question.turn ||
      (!startAnswer && (!text || text===state.ownAnswer));
    const label=startAnswer?'Ответить':state.ownAnswer?'Отправить исправление':'Отправить ответ';
    if(send.textContent!==label)send.textContent=label;
  }
}
function apply(s) {
  if(state && s.revision<state.revision)return;
  const phase=s.hero===null?'choose':s.phase;
  const key=[phase,s.question?.turn,s.roundIndex ?? 0,s.hero].join('|');
  const fresh=key!==layout;
  if(phase==='open'){
    const deadline=performance.now()+s.question.deadline-s.now;
    remainingUntil=state?.phase==='open' && state.question.turn===s.question.turn ? Math.min(deadline,remainingUntil) : deadline;
  }
  const prior=state;
  state=s;
  if(!fresh && drawn===s.revision){clock();return;}
  layout=key; drawn=s.revision;
  document.querySelector('header h1').textContent=s.title;
  if(fresh) {
    if (photoViewer.open) photoViewer.close();
    for (const player of scene.querySelectorAll('audio,video')) player.pause();
    scene.closest('main').scrollTop=0;
    if(phase==='choose') scene.innerHTML='<h2>Выберите героя</h2><div class="choices"></div><p id="return-help" hidden>Уже выбрали героя? Откройте прежнюю ссылку в том же браузере.</p>';
    else if(phase==='board')scene.innerHTML=board(s);
    else if(s.standings)scene.innerHTML=`<div class="results">${resultsHeading(s)}
      <div class="standings"></div><p class="own-score" aria-live="polite"></p></div>`;
    else {
      scene.innerHTML=card(s);
      const items = phase === 'review' ? s.media : s.question.media;
      showThumbnail(scene.querySelector('.photo-mount img'), items.find(item => item.type === 'image')?.thumbnail);
    }
    quizSound.syncMedia();
    // У игрока видны все вложения. Запускаем один фрагмент, отдавая приоритет видео.
    const autoplay = scene.querySelector('video') ||
      ((phase === 'open' || answerTrack(s)) && scene.querySelector('audio'));
    for (const player of scene.querySelectorAll('audio,video')) {
      player.onerror = () => {
        if (player.isConnected) message.textContent = 'Не удалось загрузить ' + (player.tagName==='VIDEO' ? 'видео.' : 'аудиофрагмент.');
      };
      setupQuizMedia(player, player === autoplay);
    }
    message.textContent='';
  }
  if(phase==='choose'){
    const choices=document.querySelector('.choices');
    choices.innerHTML=s.heroes.map((h,i)=>'<button class="plain hero" data-action="join" data-tid="hero-'+i+'" data-hero="'+i+'" '+(h.taken?'disabled':'')+'>'+portrait(i)+html(h.name)+(h.taken?' · занят':'')+'</button>').join('');
    document.querySelector('#return-help').hidden=!s.heroes.some(h=>h.taken);
  }
  if(!fresh && phase==='open' && (s.ownAnswer!==prior.ownAnswer || s.question.hint!==prior.question.hint)){
    const input=document.querySelector('#answer');
    if(input.value===prior.ownAnswer)input.value=s.ownAnswer;
    rememberDraft(s,input.value);
    document.querySelector('#saved').textContent=answerFeedback(s,input.value);
  }
  const player = s.heroes[s.hero];
  if(prior?.hero!==s.hero || prior?.heroes[s.hero]?.nickname!==player?.nickname) {
    document.querySelector('#role').innerHTML = !player ? 'Участник'
      : portrait(s.hero) + '<span><span class="role-label">' + (player.nickname ? html(player.name) : 'Ваш герой')
        + ' · </span>' + html(player.nickname || player.name) + '</span>';
    const input = scene.querySelector('#player-name');
    if (input && input.form.querySelector('button').disabled) input.value = player.nickname || '';
  }
  if(phase==='board')scene.querySelector('#round-info').innerHTML=s.topics ? roundBoard(s) : '<h2>Вы в игре</h2>';
  if(phase!=='choose' && s.standings)renderStandings(scene,s,fresh);
  const ownScore=scene.querySelector('.own-score');
  if(ownScore)ownScore.textContent='Ваш счёт · '+s.heroes[s.hero].score;
  clock();
  if(fresh && phase==='open')applyTimerMode();
}
async function poll() {
  try{apply(await request());if(message.dataset.network){message.textContent='';delete message.dataset.network;}}
  catch(error){
    if(error.status===404){
      if (photoViewer.open) photoViewer.close();
      state=null;
      scene.innerHTML='<h2>Комната закрыта</h2><p>Попросите ведущего прислать новую ссылку.</p>';
      message.textContent='';
      return;
    }
    message.dataset.network='1';
    message.textContent='Связь прервалась. Подключаемся снова…';
  }
  setTimeout(poll,500);
}
// На части телефонов клавиатура уменьшает только видимую область страницы.
function showAnswerForm() {
  const viewport = window.visualViewport;
  const overlay = mobilePlayer.matches && viewport?.scale === 1 && viewport.height < innerHeight;
  document.body.style.setProperty('--visible-height', overlay ? viewport.height + 'px' : '');
  if (mobilePlayer.matches && document.activeElement?.id === 'answer') {
    document.activeElement.form.scrollIntoView({ block:'nearest' });
  }
}
window.visualViewport?.addEventListener('resize', showAnswerForm);
scene.addEventListener('focusin', event => {
  if (event.target.id === 'answer') showAnswerForm();
});
scene.addEventListener('input',event=>{
  if (event.target.id === 'player-name') {
    const input = event.target;
    input.form.querySelector('button').disabled = input.value === (state.heroes[state.hero].nickname || '');
    document.querySelector('#name-hint').textContent = nameHint;
    return;
  }
  if(event.target.id!=='answer')return;
  rememberDraft(state,event.target.value);
  document.querySelector('#saved').textContent=answerFeedback(state,event.target.value);
  clock();
});
scene.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target;
  const send=form.querySelector('[type=submit]');
  if (form.id === 'name-form') {
    const input = form.elements.nickname;
    const hint = form.querySelector('#name-hint');
    if (send.disabled) return;
    input.readOnly = true;
    send.disabled = true;
    hint.textContent = 'Сохраняем…';
    try {
      apply(await request({ action: 'rename', name: input.value }));
      const player = state.heroes[state.hero];
      input.value = player.nickname || '';
      hint.textContent = player.nickname ? 'Имя сохранено' : 'Восстановлено имя героя';
    } catch (error) {
      send.disabled = false;
      hint.textContent = error.status ? error.message : 'Не удалось сохранить имя. Попробуйте ещё раз.';
    } finally {
      input.readOnly = false;
    }
    return;
  }
  clock();
  if(!send || send.disabled || state.phase!=='open')return;
  const turn=state.question.turn;
  const text=form.elements.answer.value.trim();
  if (!text) {
    form.elements.answer.focus();
    return;
  }
  const status=form.querySelector('#saved');
  submittingTurn=turn;
  clock();
  status.textContent='Отправляем…';
  try{
    apply(await request({action:'answer',turn,text}));
    if(form.isConnected && state.phase==='open' && state.question.turn===turn)rememberDraft(state,form.elements.answer.value);
    if (form.isConnected) status.textContent=answerFeedback(state,form.elements.answer.value);
  }catch(error){
    if(state.question?.turn===turn && state.ownAnswer===text){
      status.textContent=answerFeedback(state,form.elements.answer.value);
    }else{
      status.textContent=error instanceof TypeError || error.name==='TimeoutError' ? 'Нет подтверждения. Проверьте связь и попробуйте ещё раз.' : error.message;
    }
  }finally{
    if(submittingTurn===turn)submittingTurn=null;
    clock();
  }
});
scene.addEventListener('click',async event=>{
  const openPhoto = event.target.closest('.photo-open');
  if (openPhoto) {
    const source = openPhoto.parentElement.querySelector('img');
    if (!source?.naturalWidth) return;
    const image = source.cloneNode();
    image.removeAttribute('class');
    image.style.removeProperty('width');
    image.style.setProperty('--ratio', source.naturalWidth / source.naturalHeight);
    photoStage.replaceChildren(image);
    photoViewer.showModal();
    setPhotoZoom(false);
    if (openPhoto.dataset.original) {
      // Пока загружается оригинал, уже можно рассматривать уменьшенную копию.
      const original = image.cloneNode();
      original.onload = () => image.replaceWith(original);
      original.src = openPhoto.dataset.original;
    }
    return;
  }
  const b=event.target.closest('button[data-action]');
  if(!b || b.disabled)return;
  if(b.dataset.action!=='join')return;
  try { apply(await request({action:'join',hero:Number(b.dataset.hero)})); }
  catch(error) { message.textContent=error.message; }
});
setInterval(clock,80);
poll();
