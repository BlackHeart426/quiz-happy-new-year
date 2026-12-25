const create = document.querySelector('#create-room');
const list = document.querySelector('#rooms');
const notice = document.querySelector('#room-error');

function roomRow({id, title, players}) {
  const row = document.createElement('li');
  const link = document.createElement('a');
  link.href = '/host/' + id;
  link.textContent = title;
  const detail = document.createElement('small');
  detail.textContent = 'Комната ' + id + ' · Игроков ' + players;
  link.append(detail);
  const close = document.createElement('button');
  close.className = 'plain';
  close.textContent = 'Закрыть';
  close.setAttribute('aria-label','Закрыть комнату ' + id);
  close.onclick = () => {
    if (confirm('Закрыть комнату ' + id + '? Игроки отключатся, счёт и загруженный пак будут удалены.')) {
      updateRooms({action:'close', id});
    }
  };
  row.append(link,close);
  return row;
}

async function updateRooms(data) {
  create.disabled = true;
  list.inert = true;
  notice.textContent = '';
  try {
    const response = await fetch('/api/rooms', {
      cache:'no-store', signal:AbortSignal.timeout(8000),
      ...(data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {})
    });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    if (result.id) {
      location.assign('/host/' + result.id);
      return;
    }
    list.replaceChildren(...result.rooms.map(roomRow));
  } catch (error) {
    notice.textContent = error instanceof TypeError || error.name === 'TimeoutError'
      ? 'Не удалось связаться с сервером. Обновите страницу.' : error.message;
  }
  create.disabled = false;
  list.inert = false;
}

create.onclick = () => updateRooms({action:'create'});
window.addEventListener('pageshow', () => updateRooms());
