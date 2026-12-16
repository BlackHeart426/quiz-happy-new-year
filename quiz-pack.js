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
    const attachments = q.answerMedia === undefined ? [] : q.answerMedia;
    if (!Array.isArray(attachments)) throw new Error('answerMedia для «' + id + '» должен быть списком.');
    const media = attachments.map((item, i) => {
      if (!['audio','image','video'].includes(item?.type)) throw new Error('Неизвестный тип вложения у «' + id + '».');
      return { type: item.type, src: path(item.src, field + '.answerMedia.src'), label: item.label == null ? 'Вложение ' + (i + 1) : text(item.label, field + '.answerMedia.label') };
    });
    return { id, title: q.title == null ? '' : text(q.title, field + '.title'), prompt, answer, points: q.points, media };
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
