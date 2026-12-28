function createOnlineSession(update) {
  const roomId = location.pathname.split('/')[2];
  const endpoint = '/api' + location.pathname;
  let state;
  let pending = false;
  let invitation;
  let notice;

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
    const inviteButton = document.querySelector('[data-tid="settings-invite"]');
    inviteButton.hidden = false;
    const rooms = document.createElement('a');
    rooms.href = '/rooms';
    rooms.className = 'rooms-link';
    rooms.textContent = 'Мои комнаты';
    inviteButton.after(rooms);
    if (roomId) {
      document.title = 'Комната ' + roomId + ' · Квиз';
      document.querySelector('#settings-title').textContent = 'Комната ' + roomId;
    }
    poll();
  }

  async function showInviteQR(counter, url) {
    try {
      const { renderSVG } = await import('/uqr.js');
      const figure = document.createElement('figure');
      figure.className = 'lobby-qr';
      figure.innerHTML = renderSVG(url, { ecc: 'M', border: 4 }) +
        '<figcaption>Войти с телефона</figcaption>';
      figure.querySelector('svg').setAttribute('role', 'img');
      figure.querySelector('svg').setAttribute('aria-label', 'QR-код для входа в игру');
      counter.before(figure);
    } catch (error) {
      console.warn('Не удалось показать QR-код приглашения', error);
    }
  }

  function updateLobby(count) {
    const counter = content.querySelector('.lobby-count');
    if (!counter) return;
    counter.textContent = count ? 'Подключились · ' + count + ' из ' + state.heroes.length : 'Ожидаем участников';
    let roster = content.querySelector('.lobby-players');
    if (!roster) {
      if (state.invites[0]) showInviteQR(counter, state.invites[0]);
      roster = document.createElement('ul');
      roster.className = 'lobby-players';
      roster.setAttribute('aria-label', 'Участники игры');
      counter.after(roster);
    }
    roster.innerHTML = state.heroes.map(({ taken, nickname, name }, i) => taken
      ? `<li class="lobby-player">${portrait(i)}<span>${escapeHtml(nickname || name)}</span></li>`
      : '').join('');
  }

  function updateInvitation() {
    const count = state.heroes.filter(h=>h.taken).length;
    const status = 'Выбрали героя: ' + count + ' из ' + state.heroes.length;
    updateLobby(count);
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

  function showNotice(text) {
    notice.textContent=text;
    const message=content.querySelector('.review-notice');
    if (message) message.textContent=text;
  }

  function apply(next, files) {
    if (state?.packId === next.packId && next.revision <= state.revision) return;
    state = next;
    update(state, files);
    updateInvitation();
  }

  async function request(data) {
    const response = await fetch(endpoint,{
      cache:'no-store', signal:AbortSignal.timeout(8000),
      ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {})
    });
    if (!response.ok) throw Object.assign(new Error(await response.text()), {status:response.status});
    return response.json();
  }

  async function poll() {
    const previous=state;
    try {
      const s=await request();
      if (!pending && previous===state) apply(s);
      if (notice.dataset.offline) { showNotice(''); delete notice.dataset.offline; }
    } catch (error) {
      if (roomId && [403,404].includes(error.status)) {
        location.replace('/rooms');
        return;
      }
      notice.dataset.offline='1';
      showNotice('Связь прервалась. Подключаемся снова…');
    }
    setTimeout(poll,500);
  }

  async function submit(data,files) {
    if (pending || !state) throw new Error('Дождитесь сохранения изменений.');
    pending=true;
    showNotice('');
    const back=content.querySelectorAll('[data-action="board"]');
    for (const button of back) button.disabled=true;
    try {
      const s=await request({...data,packId:state.packId});
      apply(s, files);
    } finally {
      pending=false;
      for (const button of back) button.disabled=state.phase==='open' && state.question.received>0;
    }
  }

  async function invite(id,button) {
    if (!state) return;
    if (id==='invite') { invitation.showModal(); return; }
    if (id==='copy') {
      const label = button.textContent;
      button.disabled = true;
      try {
        await navigator.clipboard.writeText(state.invites[button.dataset.index]);
        button.textContent='Скопировано';
        setTimeout(() => {
          button.textContent = label;
          button.disabled = false;
        }, 2000);
      } catch {
        button.disabled = false;
        if (!invitation.open) invitation.showModal();
        const link = invitation.querySelectorAll('#links a')[button.dataset.index];
        window.getSelection().selectAllChildren(link);
      }
    }
  }

  async function load(packData, source, files) {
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
    await submit({action:'load',source,files:uploaded}, files);
  }

  async function send(data) {
    if (pending) return;
    try { await submit(data); }
    catch (error) {
      showNotice(error instanceof TypeError || error.name === 'TimeoutError'
        ? 'Нет подтверждения. Проверьте игру после восстановления связи.' : error.message);
    }
  }

  return { connect, invite, load, send, selectPack: id => submit({action:'select-pack', id}) };
}
