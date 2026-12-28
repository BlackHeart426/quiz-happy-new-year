// Одна таблица для ведущего, локальной игры и телефонов участников.
function resultsHeading({ phase, roundIndex, roundCount, hero }) {
  const final = phase === 'finish';
  const tag = hero == null ? 'h1' : 'h2';
  return `<p class="cover-kicker">${final ? 'Игра окончена' : `Раунд ${roundIndex + 1} из ${roundCount}`}</p>
    <${tag}>Итоги <em>${final ? 'игры' : 'раунда'}</em></${tag}>`;
}

function winnerCup(id) {
  return `<svg class="winner-cup" viewBox="0 0 64 64" role="img" aria-label="Кубок победителя">
    <defs>
      <linearGradient id="gold-${id}">
        <stop stop-color="#bd6513"/><stop offset=".28" stop-color="#fff9b3"/>
        <stop offset=".57" stop-color="#ffc532"/><stop offset=".85" stop-color="#d57910"/><stop offset="1" stop-color="#ffdf62"/>
      </linearGradient>
    </defs>
    <g fill="url(#gold-${id})" stroke="#84410f" stroke-width="1.7" stroke-linejoin="round">
      <path d="M16 11H4Q3 32 23 35l-2-5Q10 27 9 16h7Zm32 0h12q1 21-19 24l2-5q11-3 12-14h-7Z"/>
      <path d="M28 36q3 11-7 13v4h22v-4q-10-2-7-13Z"/>
      <path d="M14 8q1 31 18 31T50 8Z"/>
      <rect x="12" y="5" width="40" height="5" rx="2.5"/>
      <path d="m32 15 2.6 5.2 5.7.8-4.1 4 .9 5.7-5.1-2.6-5.1 2.6.9-5.7-4.1-4 5.7-.8Z" fill="#ad2822" stroke="#fff0a0"/>
      <path d="M20 51h24l3 9H17Z" fill="#76252b" stroke="#481c24"/>
      <rect x="25" y="53" width="14" height="5" rx="1"/>
    </g>
  </svg>`;
}

function renderStandings(root, state, entering) {
  const container = root.querySelector('.standings');
  const rows = state.standings;
  if (!rows.length) {
    container.innerHTML = '<p>Нет участников</p>';
    return;
  }
  const tied = rows.length > 1 && rows.at(-1).rank === 1;
  const showBonus = rows[0].roundBonus != null;
  const lines = rows.map(({ hero, rank, previousRank, score, gained, roundBonus }) => {
    const leader = !tied && rank === 1;
    const winner = leader && state.phase === 'finish';
    const change = (previousRank ?? rank) - rank;
    const movement = change ? `<span class="movement ${change > 0 ? 'up' : 'down'}"
      aria-label="${change > 0 ? 'Подъём' : 'Спуск'} на ${Math.abs(change)}">
      ${change > 0 ? '▲' : '▼'}${Math.abs(change)}</span>` : '';
    return `<tr data-player="${hero}" class="${leader ? 'leader' : ''}" ${state.hero === hero ? 'aria-current="true"' : ''}>
      <td class="place"><span>${rank}</span></td>
      <th scope="row"><div class="competitor">
        <span class="portrait portrait-${hero}" aria-hidden="true"></span>
        <span class="competitor-name"></span>${winner ? winnerCup(hero) : ''}${movement}
      </div></th>
      <td class="gain">${gained === null ? '—' : (gained > 0 ? '+' : '') + gained}</td>
      ${showBonus ? `<td class="round-bonus">${roundBonus ? '+' + roundBonus : '0'}</td>` : ''}
      <td class="total">${score}</td>
    </tr>`;
  });
  const table = group => `<table aria-label="Турнирная таблица">
    <thead><tr><th scope="col">Место</th><th scope="col">Игрок</th>
      <th scope="col">За раунд</th>
      ${showBonus ? '<th scope="col" class="bonus-heading" title="Бонус за ответы до подсказки" aria-label="Из них бонус за ответы до подсказки">Из&nbsp;них бонус</th>' : ''}
      <th scope="col">Всего</th></tr></thead>
    <tbody>${group.join('')}</tbody></table>`;
  const split = lines.length > 8;
  const half = Math.ceil(lines.length / 2);
  container.classList.toggle('split', split);
  container.innerHTML = split ? table(lines.slice(0, half)) + table(lines.slice(half)) : table(lines);
  container.querySelectorAll('.competitor-name').forEach((label, i) => {
    const { nickname, name } = state.heroes[rows[i].hero];
    label.textContent = nickname || name;
  });
  if (tied) container.insertAdjacentHTML('beforeend', '<p class="tie">У всех поровну</p>');
  if (entering && rows.some(row => row.gained) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    animateStandings(container, rows);
  }
}

function animateStandings(container, rows) {
  const lines = [...container.querySelectorAll('tbody tr')];
  const positions = lines.map(line => line.getBoundingClientRect());
  const tally = 500;
  const move = rows.some((row, i) => row.order !== i) ? 500 : 0;
  const totals = lines.map(line => line.querySelector('.total'));
  const start = performance.now();
  // Сначала прибавляем очки на прежних местах, затем строки занимают новые.
  function count(now) {
    if (!lines[0].isConnected) return;
    const progress = Math.min(1, Math.max(0, now - start) / tally);
    rows.forEach(({ score, gained }, i) => {
      if (gained) totals[i].textContent = progress === 1 ? score : Math.round(score - gained * (1 - progress));
    });
    if (progress < 1) requestAnimationFrame(count);
  }
  count(start);
  lines.forEach((line, i) => {
    const { order, previousRank } = rows[i];
    if (previousRank) {
      const old = document.createElement('span');
      old.textContent = previousRank;
      old.setAttribute('aria-hidden', 'true');
      line.querySelector('.place').append(old);
      old.animate([{ opacity: 1 }, { opacity: 0 }], { delay: tally - 125, duration: 125 })
        .onfinish = () => old.remove();
    }
    if (order !== i) {
      const x = positions[order].left - positions[i].left;
      const y = positions[order].top - positions[i].top;
      line.animate([
        { transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }
      ], { delay: tally, duration: move, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'backwards' });
    }
    for (const el of line.querySelectorAll('.place span:first-child, .movement, .winner-cup')) {
      el.animate([{ opacity: 0, transform: 'scale(.9)' }, { opacity: 1, transform: 'scale(1)' }],
        { delay: tally + move, duration: 250, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });
    }
  });
}
