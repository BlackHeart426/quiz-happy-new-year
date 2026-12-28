'use strict';
const folderInput = document.querySelector('#pack-folder');
const fileSelect = document.querySelector('#pack-file');
const packChoice = document.querySelector('#pack-choice');
const notice = document.querySelector('#notice');
const workspace = document.querySelector('#workspace');
const roundTabs = document.querySelector('#round-tabs');
const topicTabs = document.querySelector('#topic-tabs');
const packNav = document.querySelector('.pack-nav');
const selectedTopics = new WeakMap();
let activeRound = 0;
const roundsRoot = document.querySelector('#rounds');
const saveZip = document.querySelector('#save');
const saveJson = document.querySelector('#save-json');
const saveFile = document.querySelector('#save-file');
const titleInput = document.querySelector('#pack-title');
let pack = null, files = new Map(), urls = [], serial = 0;
let sourceSnapshot = null;
const addedFiles = new Set();
const localData = document.documentElement.dataset.localPack;
const library = localData && JSON.parse(decodeURIComponent(localData));
const localPack = library ? {name:library.id} : null;
const canWrite = !!localPack || typeof window.showDirectoryPicker === 'function';
if (!canWrite) {
  saveFile.hidden = true;
  saveZip.className = 'save';
  document.querySelector('.intro p:last-child').textContent = 'В этом браузере скачайте пак в ZIP и распакуйте его. Для записи прямо в папку откройте редактор в Chrome или Edge.';
}
let directory = null, openedName = '', dirty = false, busy = false;

function setBusy(value) {
  busy = value;
  document.querySelector('main').inert = value;
  document.querySelector('#save-bar').inert = value;
}
function fileLabel() {
  return directory ? directory.name + '/' + openedName : openedName;
}
function markDirty() {
  dirty = true;
  if (!canWrite) return message('Есть несохранённые изменения. Скачайте ZIP вместе с вложениями.');
  message('Есть несохранённые изменения' + (openedName ? ' в «' + fileLabel() + '»' : '') + '.');
}
function canSwitchPack() {
  return !dirty || window.confirm('Открыть другой пак и потерять несохранённые правки?');
}
workspace.addEventListener('input', markDirty);
window.addEventListener('beforeunload', event => {
  if (dirty) { event.preventDefault(); event.returnValue = ''; }
});

function message(value, error = false) {
  notice.textContent = value; notice.classList.toggle('error', error);
  const saveNotice = document.querySelector('#save-notice');
  saveNotice.textContent = value; saveNotice.classList.toggle('error', error);
}
function node(tag, options = {}, ...children) {
  const n = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === 'class') n.className = value;
    else if (key === 'text') n.textContent = value;
    else if (key.startsWith('on')) n.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(n.dataset, value);
    else n[key] = value;
  }
  n.append(...children.filter(Boolean));
  return n;
}
function button(text, action, cls = 'secondary small') { return node('button', {type:'button', class:cls, text, onclick:action}); }
function field(label, value, setter, options = {}) {
  const id = 'field-' + (++serial);
  const input = node(options.multiline ? 'textarea' : 'input', {id, value: value ?? '', ...(options.type ? {type:options.type} : {}), ...(options.type === 'number' ? {min:'1',step:'1'} : {}), oninput:e=>setter(e.target.value)});
  return node('div', {class:options.class || ''}, node('label', {htmlFor:id,text:label}), input);
}
function nextId() {
  // Две вкладки могут добавить вложение или вопрос в одну миллисекунду.
  return 'q-' + Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join('-');
}
function newQuestion(points = 100) { return {id:nextId(),points,title:'',prompt:'Новый вопрос',answer:'Новый ответ'}; }
function newTopic() { return {title:'Новая тема',questions:[newQuestion()]}; }
function newRound() { return {title:'Новый раунд',categories:[newTopic()]}; }
function discardUrls() { urls.forEach(url=>URL.revokeObjectURL(url)); urls=[]; }
function preview(file, type, label, status) {
  const url = URL.createObjectURL(file); urls.push(url);
  let media;
  if (type === 'image') media = node('img', {src:url,alt:label,loading:'lazy'});
  else media = node(type === 'video' ? 'video' : 'audio', {src:url,controls:true,preload:'metadata'});
  media.addEventListener('error',()=>{ status.textContent='Файл найден, но не открылся в браузере'; status.classList.add('error'); });
  return media;
}
function mediaEditor(question, key, label) {
  const section = node('div', {}, node('p',{class:'media-head',text:label}));
  const items = question[key] || [];
  const list = node('div',{class:'media-list'});
  items.forEach((item,index)=>{
    const f = files.get(item.src);
    const pending = addedFiles.has(item.src);
    const status = node('p',{class:'media-status'+(pending?' pending':f?'':' error'),
      text:pending?'Ещё не сохранено · '+f.name:f?'В папке пака':'Файл не найден'});
    const card = node('div',{class:'media-card',dataset:{tid:'editor-media'}},
      node('p',{class:'media-head',text:(item.type === 'image'?'Изображение':item.type === 'video'?'Видео':'Аудио')}),
      f ? preview(f,item.type,item.label || 'Вложение',status) : null,
      node('code',{text:item.src}),status,
      button('Убрать вложение',()=>{items.splice(index,1);render();},'danger small'));
    list.append(card);
  });
  section.append(list);
  const picker = node('input',{type:'file',accept:'image/jpeg,image/png,image/webp,audio/mpeg,audio/wav,audio/ogg,video/mp4,video/webm',onchange:()=>{
    const f=picker.files[0]; if(!f)return;
    const ext=f.name.split('.').pop().toLowerCase();
    const kinds={jpg:'image',jpeg:'image',png:'image',webp:'image',mp3:'audio',wav:'audio',ogg:'audio',mp4:'video',webm:'video'};
    if(!kinds[ext]){message('Формат файла не поддерживается. Выберите JPG, PNG, WebP, MP3, WAV, OGG, MP4 или WebM.',true);return;}
    const folder = {image:'images', audio:'audio', video:'video'}[kinds[ext]];
    const path='media/' + folder + '/' + nextId() + '.' + ext;
    if (!f.size) { message('Файл пуст. Выберите другой.', true); return; }
    files.set(path,f); addedFiles.add(path);
    (question[key] ||= []).push({type:kinds[ext],src:path,label:'Вложение'});
    render();
    message('Добавлено «' + f.name + '». ' + (canWrite ? 'Нажмите «Сохранить пак».' : 'Скачайте ZIP вместе с вложениями.'));
  }});
  const add = button('＋ Прикрепить файл',()=>picker.click());
  add.dataset.tid = key === 'questionMedia' ? 'editor-attach-question' : 'editor-attach-answer';
  section.append(add,picker);
  return section;
}
function questionCard(q,topic,index) {
  const head=node('div',{class:'question-head'},
    field('Баллы',q.points,v=>q.points=Number(v),{type:'number',class:'points'}),
    field('Заголовок (необязательно)',q.title || '',v=>q.title=v,{class:'q-title'}),
    button('Удалить вопрос',()=>{topic.questions.splice(index,1);render();},'danger small'));
  const fields=node('div',{class:'fields'},field('Вопрос',q.prompt,v=>q.prompt=v,{multiline:true}),field('Правильный ответ',q.answer,v=>q.answer=v,{multiline:true}));
  return node('article',{class:'question',dataset:{tid:'editor-question'}},head,fields,
    field('Подсказка (необязательно)',q.hint || '',v=>q.hint=v),
    mediaEditor(q,'questionMedia','До ответа'),mediaEditor(q,'answerMedia','После ответа'));
}
function topicView(topic,round,index,tab) {
  const head=node('div',{class:'topic-head'},field('Название темы',topic.title,value=>{
    topic.title = value;
    tab.title = tab.textContent = topicLabel(topic,index);
  }),
    button('Удалить тему',()=>{round.categories.splice(index,1);render();},'danger small'));
  const container=node('section',{class:'topic',dataset:{tid:'editor-topic'}},head);
  if(!topic.questions.length)container.append(node('p',{class:'empty',text:'В этой теме пока нет вопросов.'}));
  topic.questions.forEach((q,i)=>container.append(questionCard(q,topic,i)));
  container.append(node('div',{class:'topic-actions'},button('＋ Добавить вопрос',()=>{
    const used=new Set(topic.questions.map(q=>q.points)); let points=100; while(used.has(points))points+=100;
    topic.questions.push(newQuestion(points)); render();
  })));
  return container;
}
function roundLabel(round, i) {
  const title = round.title.trim();
  if (/^раунд\s+\d+\b/i.test(title)) return title;
  return 'Раунд ' + (i+1) + (title ? ' · ' + title : '');
}

function topicLabel(topic,i) {
  return topic.title.trim() || 'Тема '+(i+1);
}

function selectTab(list,index) {
  const pinned = packNav.getBoundingClientRect().top <= 0;
  if (list === roundTabs) activeRound = index;
  else selectedTopics.set(pack.rounds[activeRound],index);
  render(false);
  list.children[index].focus({preventScroll:true});
  if (pinned) roundsRoot.scrollIntoView({block:'start'});
}

for (const list of [roundTabs,topicTabs]) {
  list.addEventListener('keydown',event=>{
    const count = list.children.length;
    const index = Array.from(list.children).indexOf(event.target);
    const destinations = {ArrowLeft:(index+count-1)%count, ArrowRight:(index+1)%count, Home:0, End:count-1};
    if (!Object.hasOwn(destinations,event.key)) return;
    event.preventDefault();
    selectTab(list,destinations[event.key]);
  });
}

function renderTabs(list,items,active,label,panel) {
  const kind = list===roundTabs ? 'round' : 'topic';
  list.replaceChildren(...items.map((item,i)=>{
    const tab = button(label(item,i),()=>selectTab(list,i),kind+'-tab');
    tab.id = kind+'-tab-'+i;
    tab.dataset.tid = 'editor-'+tab.id;
    tab.title = tab.textContent;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',panel.id);
    tab.setAttribute('aria-selected',String(i===active));
    tab.tabIndex = i===active ? 0 : -1;
    return tab;
  }));
  const tab = list.children[active];
  if (!tab) {
    panel.removeAttribute('aria-labelledby');
    return;
  }
  panel.setAttribute('aria-labelledby',tab.id);
  if (tab.offsetLeft < list.scrollLeft) list.scrollLeft = tab.offsetLeft;
  else if (tab.offsetLeft+tab.offsetWidth > list.scrollLeft+list.clientWidth) {
    list.scrollLeft = tab.offsetLeft+tab.offsetWidth-list.clientWidth;
  }
  return tab;
}

// В общей папке раунды и темы могут сменить порядок. Находим их по вопросам.
function replaceUpdatedPack(data) {
  const current = pack.rounds[activeRound];
  for (const oldRound of pack.rounds) {
    if (!selectedTopics.has(oldRound)) continue;
    const ids = new Set(questionIds(oldRound));
    const index = data.rounds.findIndex(round=>questionIds(round).some(id=>ids.has(id)));
    if (index < 0) continue;
    if (oldRound === current) activeRound = index;
    const oldIndex = selectedTopics.get(oldRound);
    const topic = oldRound.categories[oldIndex];
    if (!topic) continue;
    const selected = new Set(questionIds(topic));
    const round = data.rounds[index];
    const next = round.categories.findIndex(t=>questionIds(t).some(id=>selected.has(id)));
    selectedTopics.set(round,next < 0 ? oldIndex : next);
  }
  pack = data;
}

function renderRound() {
  const rounds = pack.rounds;
  activeRound = Math.max(0, Math.min(activeRound, rounds.length-1));
  const tab = renderTabs(roundTabs,rounds,activeRound,roundLabel,roundsRoot);
  topicTabs.parentElement.hidden = !rounds.length;
  const round = rounds[activeRound];
  if (!round) {
    roundsRoot.removeAttribute('aria-labelledby');
    roundsRoot.append(node('p',{class:'empty',text:'Добавьте первый раунд.'}));
    return;
  }
  const title = field('Название раунда',round.title,value=>{
    round.title = value;
    tab.title = tab.textContent = roundLabel(round,activeRound);
  });
  const head = node('div',{class:'round-head'},title,button('Удалить раунд',()=>{
    rounds.splice(activeRound,1);
    render();
  },'danger small'));
  const topics = node('div',{class:'topics',id:'topics',role:'tabpanel'});
  roundsRoot.append(node('section',{class:'round',dataset:{tid:'editor-round'}},head,topics));
  const index = Math.max(0,Math.min(selectedTopics.get(round) ?? 0,round.categories.length-1));
  selectedTopics.set(round,index);
  const topicTab = renderTabs(topicTabs,round.categories,index,topicLabel,topics);
  if (topicTab) topics.append(topicView(round.categories[index],round,index,topicTab));
  else topics.append(node('p',{class:'empty',text:'В этом раунде пока нет тем. Добавьте первую тему.'}));
}

function render(changed = true) {
  if (changed) markDirty();
  const used = new Set(references());
  for (const path of addedFiles) {
    if (!used.has(path)) { addedFiles.delete(path); files.delete(path); }
  }
  discardUrls(); roundsRoot.replaceChildren();
  titleInput.value=pack.title;
  const topics=pack.rounds.flatMap(r=>r.categories), questions=topics.flatMap(t=>t.questions);
  document.querySelector('#summary').textContent='Раундов — '+pack.rounds.length+' · Тем — '+topics.length+' · Вопросов — '+questions.length;
  const opening = workspace.hidden;
  workspace.hidden = false;
  renderRound();
  document.querySelector('#save-bar').hidden=false; saveZip.disabled=false; saveFile.disabled=false; saveJson.disabled=false;
  if (opening && packNav.getBoundingClientRect().bottom + 80 > document.querySelector('#save-bar').getBoundingClientRect().top) {
    workspace.scrollIntoView({block:'start'});
  }
  // Отдельный JSON с путём к ещё не созданному файлу в игре не откроется.
  saveJson.hidden = addedFiles.size > 0 || [...used].some(path => !files.has(path));
}
function references(data = pack) {
  const result=new Set();
  for(const round of data.rounds){
    if(round.background)result.add(round.background);
    for(const topic of round.categories)for(const q of topic.questions)for(const item of [...(q.questionMedia||[]),...(q.answerMedia||[])])result.add(item.src);
  }
  return [...result];
}
function checkPack() {
  const output=structuredClone(pack);
  for(const round of output.rounds)for(const topic of round.categories)for(const q of topic.questions) {
    if(!q.title?.trim()) delete q.title;
    if(!q.hint?.trim()) delete q.hint;
  }
  const json=JSON.stringify(output,null,2)+'\n';
  globalThis.parseQuizPack(json);
  return json;
}
function download(blob,name) {
  const url=URL.createObjectURL(blob), a=node('a',{href:url,download:name});
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function localFile(path, body) {
  const response = await fetch('/pack?'+new URLSearchParams({id:localPack.name, file:path}), {
    method:body === undefined ? 'GET' : 'PUT', headers:{'X-Quiz-Editor':'1'}, body
  });
  if (response.status===404) throw new DOMException('Файл «'+path+'» не найден.', 'NotFoundError');
  if (!response.ok) throw new Error(await response.text());
  if (body === undefined) return response.blob();
}

async function readEntry(dir, path) {
  if (dir === localPack && localPack) return localFile(path);
  const parts = path.split('/');
  const name = parts.pop();
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(name)).getFile();
}

// Читаем только вложения выбранного пака, даже если рядом лежат другие наборы.
async function loadMedia(dir, data) {
  const result = new Map();
  for (const path of references(data)) {
    try {
      const file = await readEntry(dir, path);
      if (file.size) result.set(path, file);
    }
    catch (error) { if (error.name !== 'NotFoundError') throw error; }
  }
  return result;
}

async function openPack(dir, entries, names, name) {
  const file = dir ? await readEntry(dir,name) : entries.get(name);
  const source = await file.text();
  parseQuizPack(source);
  const data = JSON.parse(source.replace(/^\uFEFF/, ''));
  const media = dir ? await loadMedia(dir, data) : entries;
  // До успешного чтения сохраняем прежний пак вместе с его местом записи.
  directory = dir;
  openedName = name;
  sourceSnapshot = source;
  pack = data;
  activeRound = 0;
  files = media;
  addedFiles.clear();
  dirty = false;
  fileSelect.replaceChildren(...names.map(path => node('option', {value:path, text:path})));
  fileSelect.value = name;
  packChoice.hidden = names.length === 1;
  render(false);
  const missing = references().filter(path => !files.has(path));
  message(missing.length ? 'Не найдено вложений — ' + missing.length + '.' :
    'Открыт «' + fileLabel() + '». Все вложения найдены.', missing.length > 0);
}

async function hasQuiz(dir) {
  try {
    await dir.getFileHandle('quiz.json');
    return true;
  } catch (error) {
    if (error.name === 'NotFoundError' || error.name === 'TypeMismatchError') return false;
    throw error;
  }
}

async function folderContents(dir, entries) {
  const names = [], children = [];
  if (dir) {
    // Проверяем стандартное имя напрямую, даже если браузер вернул неполный список.
    if (await hasQuiz(dir)) names.push('quiz.json');
    for await (const item of dir.values()) {
      if (item.kind === 'file' && /\.json$/i.test(item.name) && item.name !== 'quiz.json') names.push(item.name);
      if (item.kind === 'directory' && !item.name.startsWith('.') && item.name !== 'node_modules') children.push(item);
    }
  } else {
    for (const path of entries.keys()) {
      if (/^[^/]+\.json$/i.test(path)) names.push(path);
      else if (/^[^/]+\/quiz\.json$/i.test(path)) children.push(path.split('/')[0]);
    }
  }
  return {names:names.sort(), children};
}

async function chooseFolder(usePicker) {
  if (busy || !canSwitchPack()) return;
  setBusy(true);
  try {
    let dir = usePicker ? await window.showDirectoryPicker() : null;
    let entries = new Map();
    if (!dir) {
      for (const file of folderInput.files) {
        const path = file.webkitRelativePath.split('/').slice(1).join('/');
        entries.set(path, file);
      }
    }
    const selected = dir?.name || folderInput.files[0]?.webkitRelativePath.split('/')[0] || 'выбранная папка';
    let {names, children} = await folderContents(dir, entries);
    // В папке приложения рядом с паками лежат примеры и служебный package.json.
    if (!names.some(name=>name.toLowerCase()==='quiz.json') && (!names.length || names.includes('package.json'))) {
      const packs = new Map();
      for (const child of children) {
        if (!dir || await hasQuiz(child)) packs.set((dir ? child.name : child)+'/quiz.json',child);
      }
      if (packs.size) {
        const paths = [...packs.keys()].sort();
        const path = paths.length === 1 ? paths[0] : await chooseJson(paths, paths[0]);
        if (!path) return;
        const child = packs.get(path);
        // Чтение медиа и последующая запись должны использовать одну и ту же папку.
        if (dir) dir = child;
        else {
          const prefix = child + '/';
          entries = new Map([...entries].filter(([key])=>key.startsWith(prefix))
            .map(([key,file])=>[key.slice(prefix.length),file]));
        }
        names = (await folderContents(dir,entries)).names;
      }
    }
    names = names.filter(name=>name!=='package.json' && name!=='package-lock.json');
    if (!names.length) {
      throw new Error('В папке «'+selected+'» не найден quiz.json. Выберите папку с quiz.json и media.');
    }
    const name = names.find(n=>n.toLowerCase()==='quiz.json') ||
      (names.length === 1 ? names[0] : await chooseJson(names,names[0]));
    if (name) await openPack(dir,entries,names,name);
  } catch (error) {
    if (error.name !== 'AbortError') message('Не удалось открыть папку. ' + error.message, true);
  } finally { setBusy(false); }
}
function chooseJson(names, preferred) {
  const select = node('select', {dataset:{tid:'editor-choose-json'}},
    ...names.map(name => node('option', {value:name, text:name})));
  select.value = preferred;
  const dialog = node('dialog', {}, node('label', {text:'Какой пак открыть?'}, select),
    node('button', {text:'Отмена', class:'secondary', dataset:{tid:'editor-cancel-json'}, onclick:()=>dialog.close()}),
    node('button', {text:'Открыть', class:'save', dataset:{tid:'editor-confirm-json'}, onclick:()=>dialog.close(select.value)}));
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue); };
    dialog.showModal();
  });
}
document.querySelector('#open-folder').addEventListener('click', () => {
  if (window.showDirectoryPicker) chooseFolder(true);
  else { folderInput.value = ''; folderInput.click(); }
});
folderInput.addEventListener('change', () => chooseFolder(false));
fileSelect.addEventListener('change', async () => {
  const next = fileSelect.value;
  fileSelect.value = openedName;
  if (busy || !canSwitchPack()) return;
  setBusy(true);
  try { await openPack(directory, files, Array.from(fileSelect.options, o => o.value), next); }
  catch (error) { message('Не удалось открыть пак. ' + error.message, true); }
  finally { setBusy(false); }
});
document.querySelector('#new-pack').addEventListener('click',()=>{
  if (busy || !canSwitchPack()) return;
  directory=null; openedName=''; files=new Map(); sourceSnapshot=null; addedFiles.clear(); folderInput.value='';packChoice.hidden=true;
  activeRound = 0;
  pack={schemaVersion:1,title:'Новый пак',rounds:[newRound()]};render();message(canWrite ? 'При первом сохранении выберите пустую папку для пака.' : 'Добавьте вопросы и скачайте ZIP.');
});
titleInput.addEventListener('input',()=>{if(pack)pack.title=titleInput.value;});
document.querySelector('#add-round').addEventListener('click',()=>{
  activeRound = pack.rounds.push(newRound()) - 1;
  render();
  const title = roundsRoot.querySelector('.round-head input');
  title.focus();
  title.select();
});
document.querySelector('#add-topic').addEventListener('click',()=>{
  const round = pack.rounds[activeRound];
  selectedTopics.set(round,round.categories.push(newTopic())-1);
  render();
  const title = roundsRoot.querySelector('.topic-head input');
  title.focus();
  title.select();
});
// Объединяем только изменения, которые можно сопоставить без догадок.
function sameValue(a,b) {
  if(a===b)return true;
  if(!a || !b || typeof a!=='object' || typeof b!=='object')return false;
  if(Array.isArray(a) || Array.isArray(b))return Array.isArray(a) && Array.isArray(b) && a.length===b.length && a.every((v,i)=>sameValue(v,b[i]));
  const ak=Object.keys(a), bk=Object.keys(b);
  return ak.length===bk.length && ak.every(k=>Object.hasOwn(b,k) && sameValue(a[k],b[k]));
}
const fieldNames = {
  title:'Название', prompt:'Вопрос', hint:'Подсказка', answer:'Ответ', points:'Баллы', background:'Фон',
  rounds:'Раунды', categories:'Темы', questions:'Вопросы', questionMedia:'До ответа', answerMedia:'После ответа'
};

function chooseChange(path, local, remote) {
  const show = value => value === undefined ? 'Удалено' :
    typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
  const dialog = node('dialog', {class:'conflict', dataset:{tid:'editor-conflict'}});
  const action = (name, text, style) => node('button', {type:'button', text, class:style,
    dataset:{tid:'conflict-'+name}, onclick:()=>dialog.close(name)});
  const option = (name, title, value) => node('section', {},
    node('strong',{text:name==='local'?'В редакторе':'В файле'}),
    node('pre', {text:show(value)}), action(name,title,'secondary'));
  dialog.append(node('h2', {text:'Какую версию сохранить?'}), node('p',{text:path}),
    node('div',{class:'variants'},option('local','Оставить мою правку',local),option('remote','Взять из файла',remote)),
    node('p',{class:'help',text:'Остальные изменения сохранятся вместе. При отмене правки останутся в редакторе.'}),
    action('cancel','Отменить сохранение','secondary'));
  document.body.append(dialog);
  return new Promise((resolve,reject)=>{
    dialog.onclose = () => {
      dialog.remove();
      if (dialog.returnValue === 'local') resolve(local);
      else if (dialog.returnValue === 'remote') resolve(remote);
      else reject(new DOMException('Отмена','AbortError'));
    };
    dialog.showModal();
  });
}

function questionIds(item) {
  if (item.questions) return item.questions.map(q=>q.id);
  if (item.categories) return item.categories.flatMap(questionIds);
  return [];
}

// У старых тем и раундов нет id. Связываем их по общим вопросам, даже после переименования.
async function mergeList(base, local, remote, path, key) {
  const owners = new Map();
  base.forEach((item,index)=>questionIds(item).forEach(id=>owners.set(id,index)));
  const ambiguous = () => new Error('Не удалось однозначно сопоставить элементы «' + path + '». Скачайте ZIP с правками и проверьте структуру пака.');
  function indexItems(items) {
    const map = new Map();
    for (const item of items) {
      let id;
      if (key === 'questions') id = item.id;
      else if (key === 'questionMedia' || key === 'answerMedia') id = item.src;
      else {
        const ids = questionIds(item);
        const matches = new Set(ids.filter(q=>owners.has(q)).map(q=>owners.get(q)));
        if (matches.size > 1 || !ids.length) throw ambiguous();
        id = matches.size ? [...matches][0] : JSON.stringify(ids.slice().sort());
      }
      if (map.has(id)) throw ambiguous();
      map.set(id,item);
    }
    return map;
  }
  const [before,mine,disk] = [base,local,remote].map(indexItems);
  const result = [];
  // Возвращаем удалённый в файле вопрос перед ближайшим сохранившимся соседом.
  const order = [...disk.keys()];
  const localOrder = [...mine.keys()];
  for (const [i,id] of localOrder.entries()) {
    if (disk.has(id)) continue;
    const next = before.has(id) ? localOrder.slice(i+1).find(other=>disk.has(other)) : undefined;
    if (next === undefined) order.push(id);
    else order.splice(order.indexOf(next),0,id);
  }
  for (const id of order) {
    const item = before.get(id) || disk.get(id) || mine.get(id);
    const name = key === 'questions' ? item.points+' баллов' : item.title || item.src;
    const value = await mergePackChanges(before.get(id),mine.get(id),disk.get(id),path+' / '+name);
    if (value !== undefined) result.push(value);
  }
  return result;
}

async function mergePackChanges(base,local,remote,path='Пак',key='') {
  if (sameValue(local,base)) return remote;
  if (sameValue(remote,base) || sameValue(local,remote)) return local;
  if (['rounds','categories','questions','questionMedia','answerMedia'].includes(key) &&
      Array.isArray(local) && Array.isArray(remote)) {
    return mergeList(base || [],local,remote,path,key);
  }
  if ([base,local,remote].every(v=>v && typeof v==='object' && !Array.isArray(v))) {
    const entries = [];
    for (const field of new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])) {
      const value = await mergePackChanges(base[field],local[field],remote[field],
        path+' / '+(fieldNames[field] || field),field);
      if (value !== undefined) entries.push([field,value]);
    }
    return Object.fromEntries(entries);
  }
  return chooseChange(path,local,remote);
}

async function writeFile(handle, content, expected) {
  const writer = await handle.createWritable({mode:'exclusive'});
  try {
    await writer.write(content);
    // Внешний редактор не участвует в блокировке вкладок. Проверяем исходник перед фиксацией.
    if (expected !== undefined && await (await readEntry(directory, openedName)).text() !== expected) {
      throw new Error('Файл изменился во время записи. Нажмите «Сохранить пак» ещё раз.');
    }
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

async function saveAttachments(dir, data) {
  const paths = references(data);
  const existing = await loadMedia(dir, data);
  const missing = paths.filter(path => !existing.has(path) && !addedFiles.has(path));
  if (missing.length) throw new Error('В папке нет файла «' + missing[0] + '». Верните его или замените вложение.');

  const pending = paths.filter(path => addedFiles.has(path));
  if (!pending.length) return existing;
  for (const path of pending) {
    const source = files.get(path);
    // При повторной попытке не перезаписываем уже скопированные файлы.
    if (!existing.has(path)) {
      if (dir === localPack) await localFile(path,source);
      else {
        const media = await dir.getDirectoryHandle('media', {create:true});
        const folder = await media.getDirectoryHandle(path.split('/')[1], {create:true});
        const handle = await folder.getFileHandle(path.split('/').pop(), {create:true});
        if (!(await handle.getFile()).size) await writeFile(handle, source);
      }
    }
    const saved = await readEntry(dir, path);
    if (saved.size !== source.size || !saved.size) throw new Error('Не совпадает размер копии «' + source.name + '».');
    // Проверка по частям не загружает длинный ролик в память целиком.
    const chunk = 1024 * 1024;
    for (let start = 0; start < saved.size; start += chunk) {
      const [a,b] = await Promise.all([source,saved].map(file => file.slice(start,start+chunk).arrayBuffer()));
      const copy = new Uint8Array(b);
      if (!new Uint8Array(a).every((value,i) => value === copy[i])) {
        throw new Error('Копия «' + source.name + '» отличается от оригинала.');
      }
    }
    existing.set(path, saved);
  }
  return existing;
}

async function savePack() {
  if (!pack || busy) return;
  if (!canWrite) return saveZip.click();
  const activeField = workspace.contains(document.activeElement) ? document.activeElement : null;
  setBusy(true);
  try {
    const json = checkPack();
    if (!directory) {
      const dir = await window.showDirectoryPicker({mode:'readwrite'});
      for await (const name of dir.keys()) {
        if (!name.startsWith('.')) throw new Error('Выберите пустую папку для нового пака.');
      }
      directory = dir;
      openedName = 'quiz.json';
    }
    if (directory !== localPack && await directory.requestPermission({mode:'readwrite'}) !== 'granted') {
      throw new Error('Браузер не разрешил запись. Разрешите доступ к папке или скачайте ZIP.');
    }
    message('Проверяем файлы и сохраняем пак…');
    const commit = () => saveToDirectory(json);
    if (navigator.locks) await navigator.locks.request('quiz-editor:' + fileLabel(), commit);
    else await commit();
  } catch (error) {
    if (error.name === 'AbortError') message('Сохранение отменено. Правки остались в редакторе.');
    else message('Не удалось сохранить. ' + error.message, true);
  } finally {
    setBusy(false);
    if (activeField?.isConnected) activeField.focus({preventScroll:true});
  }
}
async function saveToDirectory(json) {
  const current = sourceSnapshot === null ? null : await (await readEntry(directory,openedName)).text();
  const merged = current !== sourceSnapshot;
  let result = JSON.parse(json);
  if (merged) {
    parseQuizPack(current);
    const base = JSON.parse(sourceSnapshot.replace(/^\uFEFF/, ''));
    const remote = JSON.parse(current.replace(/^\uFEFF/, ''));
    result = await mergePackChanges(base, result, remote);
    json = JSON.stringify(result, null, 2) + '\n';
    parseQuizPack(json);
  }
  const updatedMedia = await saveAttachments(directory, result);
  if (json !== current) {
    if (directory === localPack) await localFile(openedName, JSON.stringify({expected:current,json}));
    else {
      const output = await directory.getFileHandle(openedName,{create:current === null});
      if (await (await output.getFile()).text() !== (current ?? '')) {
        throw new Error('Файл изменился во время записи. Проверьте папку и повторите сохранение.');
      }
      await writeFile(output,json,current ?? '');
    }
  }
  const saved = await readEntry(directory, openedName);
  if (await saved.text() !== json) throw new Error('Файл изменился после записи. Правки остались в редакторе.');
  sourceSnapshot = json;
  files = updatedMedia;
  dirty = false;
  const refresh = merged || addedFiles.size > 0;
  addedFiles.clear();
  if (merged) replaceUpdatedPack(result);
  if (refresh) render(false);
  saveJson.hidden = false;
  const time = new Date().toLocaleTimeString('ru-RU');
  message((merged ? 'Правки объединены. ' : '') + 'Сохранено в «' + fileLabel() + '» в ' + time + '. Вложений в папке — ' + files.size + '.');
}

// При возвращении на вкладку показываем правки из файла, только если нет своего черновика.
let checking = false;
async function checkForUpdates() {
  if (busy || checking || !directory || sourceSnapshot === null || document.hidden) return;
  checking = true;
  const dir = directory, name = openedName, before = sourceSnapshot;
  const canRefresh = () => !dirty && (!workspace.contains(document.activeElement) || packNav.contains(document.activeElement));
  const samePack = () => !busy && dir === directory && name === openedName && before === sourceSnapshot;
  try {
    const text = await (await readEntry(dir,name)).text();
    if (text === before || !samePack()) return;
    parseQuizPack(text);
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (canRefresh()) {
      const media = await loadMedia(dir,data);
      if (!samePack()) return;
      if (canRefresh()) {
        sourceSnapshot = text;
        const focusList = document.activeElement.closest('[role=tablist]');
        replaceUpdatedPack(data);
        files = media;
        render(false);
        focusList?.querySelector('[aria-selected=true]')?.focus({preventScroll:true});
        const missing = references().filter(path=>!files.has(path)).length;
        message('Обновлено из «' + fileLabel() + '».' + (missing ? ' Не найдено вложений — '+missing+'.' : ''), !!missing);
        return;
      }
    }
    message('Файл изменился. При сохранении редактор объединит правки и предложит выбрать спорные поля.');
  } catch (error) {
    if (samePack()) message('Не удалось проверить изменения в папке. ' + error.message, true);
  } finally { checking = false; }
}
window.addEventListener('focus',checkForUpdates);
document.addEventListener('visibilitychange',checkForUpdates);
setInterval(checkForUpdates,5000);

saveFile.addEventListener('click', savePack);
document.addEventListener('keydown', event => {
  if (pack && !busy && (event.metaKey || event.ctrlKey) && event.code === 'KeyS' && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    if (!event.repeat) savePack();
  }
});
saveJson.addEventListener('click',()=>{
  try {
    if (addedFiles.size) throw new Error('Сначала сохраните пак вместе с вложениями.');
    download(new Blob([checkPack()],{type:'application/json'}),'quiz.json');
    message('Скачана отдельная копия JSON. Исходный файл не изменён.');
  } catch(e) { message('Проверьте поля. '+e.message,true); }
});
// ZIP без сжатия: медиа сохраняются байт в байт и работают без сервера и зависимостей.
function crc32(data) {
  let crc=0xffffffff;
  for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  return (crc^0xffffffff)>>>0;
}
function zipHeader(size) { const b=new Uint8Array(size);return [b,new DataView(b.buffer)]; }
async function makeZip(entries) {
  const encoder=new TextEncoder(), local=[], central=[];let offset=0;
  for(const [path,blob] of entries){
    const name=encoder.encode(path), bytes=new Uint8Array(await blob.arrayBuffer());
    if(bytes.length>0xffffffff || offset+bytes.length>0xffffffff || name.length>65535)throw new Error('Слишком большой пак для ZIP.');
    const crc=crc32(bytes), [lh,lv]=zipHeader(30), [ch,cv]=zipHeader(46);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint16(8,0,true);
    lv.setUint32(14,crc,true);lv.setUint32(18,bytes.length,true);lv.setUint32(22,bytes.length,true);lv.setUint16(26,name.length,true);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);
    cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);
    local.push(lh,name,bytes);central.push(ch,name);offset+=lh.length+name.length+bytes.length;
  }
  if(entries.length>65535)throw new Error('Слишком много файлов в паке.');
  const centralSize=central.reduce((n,b)=>n+b.length,0), [end,ev]=zipHeader(22);
  ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
saveZip.addEventListener('click',async()=>{
  if (busy) return;
  setBusy(true);
  try {
    const json=checkPack(), paths=references(), missing=paths.filter(path=>!files.has(path));
    if(missing.length)throw new Error('Не найдены файлы: '+missing.join(', '));
    saveZip.disabled=true;message('Собираем пак…');
    const zip=await makeZip([['quiz.json',new Blob([json],{type:'application/json'})],...paths.map(path=>[path,files.get(path)])]);
    download(zip,'quiz-pack.zip');message('ZIP подготовлен. Для игры распакуйте его. Исходная папка не изменена.');
  }catch(e){message('Не удалось собрать пак: '+e.message,true);}finally{saveZip.disabled=false;setBusy(false);}
});

if (localPack) {
  const current = library.choices.find(item => item.id === library.id);
  document.title = current.title + ' · Редактор';
  document.querySelector('.topbar span').textContent = current.title;
  document.querySelector('.toolbar').replaceChildren(...library.choices.map(({id,title}) =>
    node('a', { class:id === library.id ? 'upload' : 'secondary', href:'/?id='+encodeURIComponent(id), text:title })
  ));
  document.querySelector('.back').replaceWith(node('span',{text:'Локальный редактор'}));
  document.querySelector('.intro p:last-child').textContent = 'Сохранение изменит только папку «'+library.id+'». Нажмите «Сохранить пак» или ⌘ + S.';
  message('Открываем общий пак…');
  openPack(localPack,null,['quiz.json'],'quiz.json').catch(error=>message('Не удалось загрузить общий пак. '+error.message,true));
} else if (location.protocol==='file:') {
  document.querySelector('.toolbar').prepend(node('a',{class:'upload',text:'Открыть общий пак',href:'http://127.0.0.1:4180/',target:'_blank',rel:'noopener',dataset:{tid:'editor-local-pack'}}));
  document.querySelector('.toolbar .help').textContent = 'Для общего пака запустите open-pack.command. Другую папку можно выбрать вручную.';
}
