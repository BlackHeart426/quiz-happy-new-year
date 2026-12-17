// Сетевой режим использует сцены и элементы управления из quiz.js.
globalThis.quizHost = (() => {
  let state;
  let pending = false;
  let invitation;
  let notice;
  let remainingUntil;
  let localPackId;

  function connect() {
    invitation = document.createElement('dialog');
    invitation.className = 'invitation';
    invitation.setAttribute('aria-labelledby','invitation-title');
    invitation.innerHTML = `<form method="dialog"><button class="plain" aria-label="Закрыть" data-tid="close-invite">×</button></form>
      <h2 id="invitation-title">Пригласить участников</h2>
      <p id="invite-help"></p><div id="links"></div>
      <p id="roster-count" aria-live="polite"></p>`;
    notice = document.createElement('p');
    notice.className = 'host-notice';
    notice.setAttribute('role','status');
    document.body.append(invitation,notice);
    document.querySelector('[data-tid="settings-invite"]').hidden = false;
    poll();
  }

  function updateInvitation() {
    const count = state.heroes.filter(h=>h.taken).length;
    const status = 'Выбрали героя: ' + count + ' из ' + state.heroes.length;
    const lobby = content.querySelector('.lobby-count');
    if (lobby) lobby.textContent = count ? 'Подключились · ' + count + ' из ' + state.heroes.length : 'Ожидаем участников';
    invitation.querySelector('#roster-count').textContent = status;
    const links = invitation.querySelector('#links');
    if (links.childElementCount) return;
    const publicLink = state.invites[0]?.startsWith('https://');
    invitation.querySelector('#invite-help').textContent = publicLink
      ? 'Отправьте ссылку игрокам. На телефоне каждый выбирает своего героя.'
      : state.invites.length ? 'Откройте ссылку на телефонах в той же сети Wi-Fi и выберите героя.'
        : 'Для подключения телефонов подключите компьютер к Wi-Fi.';
    const addresses = state.invites.map((url,i)=>`<div>
      <a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a>
      <button class="plain" data-action="copy" data-tid="copy-${i}" data-index="${i}">Скопировать</button>
    </div>`);
    const [primary,...others] = addresses;
    links.innerHTML = (primary || '') + (others.length
      ? '<details><summary>Другие адреса</summary>'+others.join('')+'</details>' : '');
  }

  function renderQuestion() {
    const q = state.question;
    if (state.phase==='open') {
      startCountdown(q.duration,Math.max(0,remainingUntil-performance.now()));
      return;
    }
    content.querySelector('.question-actions').insertAdjacentHTML('beforeend',
      '<button type="button" class="primary show-answers" data-tid="show-answers" data-action="show-answers" aria-haspopup="dialog" hidden>Показать ответы игроков</button>');
  }

  function openReview() {
    const dialog = document.createElement('dialog');
    dialog.className = 'review';
    dialog.setAttribute('aria-labelledby','review-title');
    dialog.innerHTML = `<form method="dialog"><button class="plain" aria-label="Закрыть" data-tid="close-review">×</button></form>
      <h2 id="review-title">Ответы игроков</h2>
      <p class="review-key">${escapeHtml(state.correct)}</p>
      <div id="answers"></div>
      <p class="review-notice" role="status">${escapeHtml(notice.textContent)}</p>
      <button class="primary" type="button" data-action="board" data-tid="review-board">К табло →</button>`;
    content.querySelector('.question').append(dialog);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    updateReview();
    dialog.showModal();
  }

  function updateReview() {
    if (state.phase!=='review') return;
    content.querySelector('.show-answers').hidden = !state.heroes.some(hero=>hero.taken);
    const answers = content.querySelector('#answers');
    if (!answers) return;
    // Ответы уже зафиксированы. При начислении сохраняем фокус и прокрутку.
    state.heroes.forEach((hero,i)=>{
      if (!hero.taken) return;
      let card = answers.querySelector(`[data-player="${i}"]`);
      if (!card) {
        const answer = state.answers[i];
        card = document.createElement('article');
        card.dataset.player = i;
        card.className = 'review-card' + (answer ? '' : ' unanswered');
        card.innerHTML = `<header>${portrait(i)}<h3>${hero.name}</h3><strong></strong></header>
          <p>${escapeHtml(answer || 'Без ответа')}</p>
          <button class="plain" data-tid="${answer ? 'mark' : 'oral-' + i}" data-action="mark" data-hero="${i}"></button>`;
        answers.append(card);
      }
      card.querySelector('strong').textContent = hero.score + ' очк.';
      const button = card.querySelector('button');
      const marked = state.marked.includes(i);
      const label = state.answers[i] ? 'Засчитать +' : 'Засчитать устно +';
      button.setAttribute('aria-pressed',String(marked));
      button.textContent = marked ? '✓ Засчитано · Отменить' : label + state.question.points;
    });
  }

  function showNotice(text) {
    notice.textContent=text;
    const message=content.querySelector('.review-notice');
    if (message) message.textContent=text;
  }

  function apply(s) {
    if (state?.packId===s.packId && s.revision<=state.revision) return;
    const fresh = !state || state.packId!==s.packId || state.phase!==s.phase ||
      state.started!==s.started || state.roundIndex!==s.roundIndex || state.question?.turn!==s.question?.turn;
    state=s;
    if (localPackId && localPackId!==s.packId) {
      assets.release();
      assets=packAssets([]);
      localPackId=null;
    }
    if (fresh) {
      pack={title:s.title,rounds:s.rounds};
      roundIndex=s.roundIndex;
      played.clear();
      for (const id of s.used) played.add(id);
      screen = s.question ? 'card' : s.started ? s.phase : 'cover';
      if (s.question) {
        const topics=pack.rounds[roundIndex].topics;
        row=topics.findIndex(topic=>topic.cards.some(c=>c.id===s.question.id));
        col=topics[row].cards.findIndex(c=>c.id===s.question.id);
        const media=(s.media || []).map(({type,label,url})=>({type,label,src:url}));
        const questionMedia=(s.question.media || []).map(({type,label,url})=>({type,label,src:url}));
        Object.assign(currentCard(),s.question,{answer:s.correct || '',media,questionMedia});
        if (s.phase==='open') remainingUntil=performance.now()+s.question.deadline-s.now;
      }
      render();
      content.focus({preventScroll:true});
      window.scrollTo(0,0);
    } else refreshScores();
    updateReview();
    updateInvitation();
    if (s.phase==='open') {
      const back = content.querySelector('[data-action="board"]');
      back.disabled = s.question.received>0;
      back.title = back.disabled ? 'Уже есть ответы. Сначала покажите правильный ответ.' : 'Вернуться без розыгрыша';
    }
  }

  async function request(data) {
    const response = await fetch('/api/host',{
      cache:'no-store', signal:AbortSignal.timeout(8000),
      ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {})
    });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }

  async function poll() {
    const previous=state;
    try {
      const s=await request();
      if (!pending && previous===state) apply(s);
      if (notice.dataset.offline) { showNotice(''); delete notice.dataset.offline; }
    } catch {
      notice.dataset.offline='1';
      showNotice('Связь прервалась. Подключаемся снова…');
    }
    setTimeout(poll,500);
  }

  async function send(data,files) {
    if (pending || !state) throw new Error('Дождитесь сохранения изменений.');
    pending=true;
    showNotice('');
    const back=content.querySelectorAll('[data-action="board"]');
    for (const button of back) button.disabled=true;
    try {
      const s=await request({...data,packId:state.packId,round:state.roundIndex,turn:state.question?.turn});
      if (files) {
        assets.release();
        assets=packAssets(files);
        localPackId=s.packId;
      }
      apply(s);
    } finally {
      pending=false;
      for (const button of back) button.disabled=state.phase==='open' && state.question.received>0;
    }
  }

  async function click(id,button) {
    if (!state) return;
    if (id==='invite') { invitation.showModal(); return; }
    if (id==='copy') {
      try {
        await navigator.clipboard.writeText(state.invites[button.dataset.index]);
        button.textContent='Скопировано';
      } catch { button.textContent='Выделите ссылку'; }
      setTimeout(()=>{button.textContent='Скопировать';},2000);
      return;
    }
    if (pending) return;
    if (id==='show-answers') { openReview(); return; }
    let data;
    switch(id) {
      case 'card': {
        const card=pack.rounds[roundIndex].topics[button.dataset.row].cards[button.dataset.col];
        data={action:'open',id:card.id,seconds:questionSeconds};
        break;
      }
      case 'mark': {
        const hero=Number(button.dataset.hero);
        data={action:'mark',hero,correct:!state.marked.includes(hero)};
        break;
      }
      case 'score-up': case 'score-down':
        data={action:'adjust',hero:Number(button.dataset.player),delta:id==='score-up'?100:-100}; break;
      case 'reveal': data={action:'lock'}; break;
      case 'next-round': case 'finish': data={action:'advance'}; break;
      case 'start': case 'board': case 'restart': data={action:id}; break;
      default: return;
    }
    try { await send(data); }
    catch(error) {
      showNotice(error instanceof TypeError || error.name==='TimeoutError'
        ? 'Нет подтверждения. Проверьте игру после восстановления связи.' : error.message);
    }
  }

  return {connect,click,renderQuestion,get state(){return state;},
    load:async(source,files)=>{
      const packData=parseQuizPack(source);
      const paths=new Set(packData.rounds.flatMap(r=>r.topics.flatMap(t=>t.cards.flatMap(c=>[...c.questionMedia,...c.media].map(m=>m.src)))));
      const uploaded={};
      for (const file of files) {
        const name=file.webkitRelativePath.split('/').slice(1).join('/');
        if (!paths.has(name)) continue;
        const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]); reader.onerror=()=>reject(reader.error); reader.readAsDataURL(file);});
        uploaded[name]=encoded;
      }
      for (const name of paths) if (!uploaded[name]) {
        const response=await fetch('/builtin-asset/'+name.split('/').map(encodeURIComponent).join('/'));
        if (!response.ok) throw new Error('Не найден медиафайл «'+name+'». Выберите папку пака.');
        const blob=await response.blob();
        uploaded[name]=await new Promise((resolve,reject)=>{const reader=new FileReader(); reader.onload=()=>resolve(reader.result.split(',')[1]); reader.onerror=()=>reject(reader.error); reader.readAsDataURL(blob);});
      }
      await send({action:'load',source,files:uploaded},Array.from(files));
    }};
})();
