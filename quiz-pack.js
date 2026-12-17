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
    return { id, title: q.title == null ? '' : text(q.title, field + '.title'), prompt, answer, points: q.points, questionMedia: attachments('questionMedia'), media: attachments('answerMedia') };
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

function questionPanel(card, {hasQuestionMedia, media, answer, answerLabel = 'Ответ'}, escape) {
  const layout = questionLayout(card, hasQuestionMedia);
  const {caption, text, style} = layout;
  const {heading, detail} = splitQuestion(layout.heading || '');
  const title = heading ? '<h1 class="question-heading">' + escape(heading) + '</h1>' : '';
  const note = [caption, detail].filter(Boolean).join(' · ');
  const hint = note ? '<p class="question-note">' + escape(note) + '</p>' : '';
  const clue = text ? '<p class="prompt clue-' + style + '"><span>' + escape(text) + '</span></p>' : '';
  const solution = answer
    ? '<div class="answer-text"><span class="answer-label">' + answerLabel + '</span><h2 tabindex="-1">' + escape(answer) + '</h2></div>' + media
    : '';
  return '<div class="question-intro">' + title + '</div><div class="question-window">' +
    (answer ? '' : hint + clue + media) +
    '<div class="answer"' + (answer ? '' : ' inert hidden') + '>' + solution + '</div></div>';
}
