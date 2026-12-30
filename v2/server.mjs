import http from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { readFile, realpath, stat } from 'node:fs/promises';
import { mediaRange, serveFile, types } from './static.mjs';
import { createPreview, createThumbnail, previewPath } from './image-preview.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectPacks } from '../pack-library.mjs';
import '../quiz-pack.js';
import '../quiz-demo.js';
import '../quiz-game.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const packFile = process.argv[2] && path.resolve(process.argv[2]);
async function loadLibrary() {
  if (!packFile) return [{ id: 'demo', pack: globalThis.demoPack, dir: await realpath(root) }];
  let entries;
  try {
    entries = JSON.parse(await readFile(path.join(root, 'pack-list.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    entries = await projectPacks(root);
  }
  const selected = entries.find(entry => path.resolve(root, entry.file) === packFile);
  const library = selected ? [selected, ...entries.filter(entry => entry !== selected)] : [{ id: 'custom', file: packFile }];
  return Promise.all(library.map(async ({id, file}) => {
    file = path.resolve(root, file);
    const pack = globalThis.parseQuizPack(await readFile(file, 'utf8'));
    return { id, pack, file, dir: await realpath(path.dirname(file)) };
  }));
}
const library = await loadLibrary();
const packList = library.map(({id, pack}) => ({id, title: pack.title}));
const port = Number(process.env.QUIZ_PORT || 4179);
const password = process.env.QUIZ_HOST_PASSWORD;
const digest = value => createHash('sha256').update(value).digest();
const hostKey = password && digest('Basic ' + Buffer.from('host:' + password).toString('base64'));
// Встроенный пак доступен только для чтения. Все изменения принадлежат конкретной партии.
function newRoom(id, owner) {
  return {
    id, owner, lastAction: Date.now(), game: new globalThis.QuizGame(library[0].pack, { online:true }),
    builtin: library[0],
    packId: randomUUID(), uploadedFiles: null, clients: new Map(), revision: 0
  };
}
const rooms = new Map();
// В домашней сети сохраняем прямой запуск /host и /play без создания комнаты.
const localGame = hostKey ? null : newRoom('', null);
const roomLifetime = 12 * 60 * 60 * 1000;
setInterval(() => {
  for (const [id,room] of rooms) {
    if (Date.now() - room.lastAction >= roomLifetime) rooms.delete(id);
  }
}, 60_000).unref();
const ipList = Object.entries(networkInterfaces()).sort(([a],[b]) => Number(b === 'en0') - Number(a === 'en0'))
  .flatMap(([, entries]) => entries.filter(ip => !ip.internal && ip.family === 'IPv4').map(ip => ip.address));
const invites = [...new Set(ipList)].map(ip => 'http://' + ip + ':' + port + '/play');
const localHosts = ['localhost','127.0.0.1'].map(host => host + ':' + port);
const demoMediaFiles = new Set(globalThis.demoPack.rounds.flatMap(r =>
  r.topics.flatMap(t => t.cards.flatMap(c => c.media.map(m => '/' + m.src)))));
const builtinMedia = new Set([...demoMediaFiles, '/demo-media/post.jpg', '/demo-media/song.wav', '/demo-media/soundtrack.wav', '/demo-media/clock.mp4', '/demo-media/predict-question.mp4', '/demo-media/predict-answer.mp4', '/demo-media/silent-question.mp4', '/demo-media/silent-answer.mp4']);
const files = new Map([
  ['/rooms','v2/rooms.html'], ['/rooms.js','v2/rooms.js'],
  ['/uqr.js','v2/vendor/uqr.js'],
  ['/host','index.html'], ['/play','v2/game.html'], ['/game.js','v2/game.js'], ['/game.css','v2/game.css'],
  ['/attachments/music.mp3','attachments/music.mp3'], ['/attachments/sparkler.mp3','attachments/sparkler.mp3'], ['/attachments/sparkler-soft.mp3','attachments/sparkler-soft.mp3'],
  ['/attachments/clock.mp3','attachments/clock.mp3'], ['/quiz-sound.js','quiz-sound.js'], ['/host.js','v2/host.js'], ['/host.css','v2/host.css'], ['/quiz.js','quiz.js'], ['/sparkler.js','sparkler.js'],
  ['/media/timer-end.wav','media/timer-end.wav'],
  ['/quiz-pack.js','quiz-pack.js'], ['/quiz-results.js','quiz-results.js'], ['/quiz-example.json','quiz-example.json'],
  ['/pack-editor.html','pack-editor.html'], ['/pack-editor.js','pack-editor.js'], ['/pack-editor.css','pack-editor.css'],
  ['/media/family-art.jpg','media/family-art.jpg'], ['/media/snowy-sprig.png','media/snowy-sprig.png'],
  ['/media/headphones-art.jpg','media/headphones-art.jpg'],
  ['/media/festive-frame-lush.png','media/festive-frame-lush.png'],
  ['/media/winter-players-extra.png','media/winter-players-extra.png'], ['/quiz.css','quiz.css'], ['/media/festive-garland.jpg','media/festive-garland.jpg'], ['/media/winter-players.jpg','media/winter-players.jpg']
]);
function check(ok, status, message) { if (!ok) throw Object.assign(new Error(message), {status}); }

function cookie(req, name) {
  const prefix = name + '=';
  return (req.headers.cookie || '').split(/;\s*/).find(item => item.startsWith(prefix))?.slice(prefix.length);
}

function sessionId(req, res, name, scope) {
  const value = cookie(req, name);
  if (value && /^[a-f0-9-]{36}$/.test(value)) return value;
  const id = randomUUID();
  res.setHeader('Set-Cookie', name+'='+id+'; Path='+scope+'; HttpOnly; SameSite=Strict'+(hostKey ? '; Secure' : ''));
  return id;
}

function getRoom(id, req, admin) {
  const room = id ? rooms.get(id) : localGame;
  check(room,404,'Комната закрыта или ссылка устарела.');
  if (admin && id) check(room.owner === cookie(req,'quiz_owner'),403,'Откройте комнату в браузере, в котором создали игру.');
  return room;
}

function manageRooms(req,res,data) {
  const owner = sessionId(req,res,'quiz_owner','/');
  if (data?.action === 'create') {
    let id;
    do { id = randomBytes(6).toString('hex').toUpperCase(); } while (rooms.has(id));
    rooms.set(id,newRoom(id,owner));
    return {id};
  }
  if (data) {
    check(data.action==='close' && data.id,400,'Неизвестное действие.');
    getRoom(data.id,req,true);
    rooms.delete(data.id);
  }
  return {rooms: Array.from(rooms.values()).filter(room=>room.owner===owner).map(({id,game,clients})=>({
    id,title:game.pack.title,players:clients.size
  }))};
}

function state(room, host, hero, origin, lastView) {
  const suffix = room.id ? '/' + room.id : '';
  const result = room.game.snapshot({host, hero, imported: !!room.uploadedFiles, roomSuffix:suffix});
  // Подсказка меняет экран без нового действия игрока. У неё своя версия для опроса.
  result.revision = room.revision * 2 + Number(Boolean(result.question?.hint));
  const { current, phase } = room.game;
  if (current?.thumbnails?.size && lastView && lastView !== phase + ':' + current.turn && (host || hero !== null)) {
    // Отдаём только изображение уже открытой стороны карточки, один раз при её смене.
    const review = phase === 'review';
    const items = review ? result.media : result.question.media;
    const index = items.findIndex(item => item.type === 'image');
    if (index >= 0) {
      const src = (review ? current.card.media : current.card.questionMedia)[index].src;
      const thumbnail = current.thumbnails.get(src);
      if (thumbnail) items[index].thumbnail = thumbnail;
    }
  }
  if (host) {
    result.packId = room.packId;
    result.builtinId = room.builtin?.id;
    result.packList = packList;
    result.invites = (hostKey ? [origin + '/play'] : invites).map(url=>url + suffix);
  }
  return result;
}
async function body(req, admin) {
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) { raw += chunk; check(raw.length <= (admin ? 70*1024*1024 : 16384),413,'Слишком большой запрос.'); }
  try { const data = JSON.parse(raw); if (data && typeof data === 'object') return data; } catch {}
  check(false,400,'Некорректные данные.');
}
async function prepareCard({game, builtin, uploadedFiles}, id) {
  // Пересборка заменяет каталог целиком. Держим вместе текст и вложения текущего вопроса до возврата к табло.
  const topics = game.pack.rounds[game.roundIndex].topics;
  const row = topics.findIndex(topic => topic.cards.some(card => card.id === id));
  const previous = topics[row]?.cards.find(card => card.id === id);
  check(previous, 409, 'Вопрос недоступен.');
  const previews = new Map();
  const thumbnails = new Map();
  function addPreview(src, preview, thumbnail) {
    if (preview) previews.set(src, preview);
    if (thumbnail) thumbnails.set(src, 'data:image/webp;base64,' + thumbnail.toString('base64'));
  }
  if (uploadedFiles) {
    // Для загруженного ведущим пака готовим копии один раз на всю комнату до запуска таймера.
    const images = [...previous.questionMedia, ...previous.media].filter(item => item.type === 'image');
    for (const src of new Set(images.map(item => item.src))) {
      const preview = await createPreview(uploadedFiles.get(src));
      if (preview) addPreview(src, preview, await createThumbnail(preview));
    }
    return {previews, thumbnails};
  }
  const {file:packFile, dir:packDir} = builtin;
  let next;
  try { next = globalThis.parseQuizPack(await readFile(packFile, 'utf8')); }
  catch { check(false, 409, 'Не удалось прочитать пак. Проверьте сборку и откройте вопрос ещё раз.'); }
  const topic = next.rounds[game.roundIndex]?.topics[row];
  const card = topic?.cards.find(item => item.id === id);
  check(card && topic.title === topics[row].title && card.points === previous.points,
    409, 'Табло изменилось. Для нового состава вопросов нужна новая партия.');
  const files = new Map();
  for (const {src, type} of [...card.questionMedia, ...card.media]) {
    if (files.has(src)) continue;
    try {
      const file = await realpath(path.join(packDir, src));
      check(file.startsWith(packDir + path.sep), 404);
      check(/^(audio|video|image)\//.test(types[path.extname(src).toLowerCase()] || ''), 404);
      const bytes = await readFile(file);
      check(bytes.length, 404);
      files.set(src, bytes);
      if (type === 'image') {
        const target = previewPath(root, bytes);
        const [preview, thumbnail] = await Promise.all([target, target + '.thumb.webp'].map(
          filename => readFile(filename).catch(() => null)
        ));
        addPreview(src, preview, thumbnail);
      }
    } catch {
      check(false, 409, 'Вложение недоступно. Проверьте файл в редакторе и повторите попытку.');
    }
  }
  return {card, files, previews, thumbnails};
}

async function hostAction(room,data) {
  const {game,packId} = room;
  if (data.packId) check(data.packId===packId,409,'Набор вопросов сменился. Обновите страницу.');
  if (data.action === 'open' && (room.builtin?.file || room.uploadedFiles)) {
    check(game.phase === 'board' && data.round === game.roundIndex, 409, 'Обновите табло.');
    const prepared = await prepareCard(room,data.id);
    check(room.packId === packId, 409, 'Набор вопросов сменился. Обновите страницу.');
    game.act(data);
    Object.assign(game.current, prepared);
    return;
  }
  if (data.action !== 'load' && data.action !== 'select-pack') return game.act(data);
  check(['board','results','finish'].includes(game.phase),409,'Сначала вернитесь к табло.');
  if (data.action === 'select-pack') {
    const entry = library.find(item => item.id === data.id);
    check(entry,400,'Такого пака нет в списке.');
    if (room.builtin === entry) return;
    game.reset(entry.pack);
    room.builtin = entry;
    room.uploadedFiles = null;
    room.packId = randomUUID();
    return;
  }
  let nextPack;
  try { nextPack=globalThis.parseQuizPack(data.source); }
  catch { check(false,400,'Проверьте набор вопросов.'); }
  const mediaPaths=new Set(nextPack.rounds.flatMap(r=>r.topics.flatMap(t=>t.cards.flatMap(c=>[...c.questionMedia,...c.media].map(m=>m.src)))));
  const nextFiles=new Map();
  for (const name of mediaPaths) {
    const encoded=data.files?.[name];
    check(typeof encoded==='string' && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded),400,'Не найден медиафайл набора.');
    check(/^(audio|video|image)\//.test(types[path.extname(name).toLowerCase()] || ''),400,'Недопустимый тип медиафайла.');
    nextFiles.set(name,Buffer.from(encoded,'base64'));
  }
  game.reset(nextPack);
  room.builtin=null;
  room.uploadedFiles=nextFiles;
  room.packId=randomUUID();
}
function playerAction({game,clients}, token, data) {
  const hero=clients.get(token) ?? null;
  if (data.action==='join') {
    check(Number.isInteger(data.hero) && data.hero>=0 && data.hero<game.heroes.length,400,'Выберите героя.');
    check(hero===null || hero===data.hero,409,'Герой уже выбран.');
    if (hero===null) {
      check(!game.heroes[data.hero].taken,409,'Этот герой уже занят.');
      clients.set(token,data.hero);
      game.heroes[data.hero].taken = true;
    }
  } else if (data.action==='rename') {
    check(hero!==null,403,'Сначала выберите героя.');
    check(typeof data.name==='string' && data.name.length<=24,400,'Имя должно быть не длиннее 24 символов.');
    game.heroes[hero].nickname = data.name.trim().replace(/\s+/g,' ');
  } else {
    check(data.action==='answer' && hero!==null,403,'Сначала выберите героя.');
    game.submitAnswer(hero,data.turn,data.text);
  }
}

async function handleApi(req,res,route,origin) {
  const match = /^\/api\/(host|play)(?:\/([A-F0-9]{12}))?$/.exec(route);
  const lobby = route==='/api/rooms';
  check(lobby || match,404,'Страница не найдена.');
  const admin = match?.[1]==='host';
  const room = lobby ? null : getRoom(match[2],req,admin);
  const token = !lobby && !admin ? sessionId(req,res,'quiz_v2',route) : null;
  let data;
  if (req.method==='POST') {
    check(req.headers.origin===origin && req.headers['content-type']?.startsWith('application/json'),403,'Недопустимый источник запроса.');
    data=await body(req,admin);
  } else check(req.method==='GET',405,'Метод недоступен.');
  if (lobby) return manageRooms(req,res,data);
  if (data) {
    if (admin) {
      await hostAction(room,data);
      room.lastAction = Date.now();
    } else playerAction(room,token,data);
    room.revision++;
  }
  return state(room,admin,admin ? null : room.clients.get(token) ?? null,origin,req.headers['x-quiz-view']);
}

const server = http.createServer(async(req,res)=>{
  try {
    const authority=req.headers.host;
    const origin=(hostKey ? 'https://' : 'http://') + authority;
    const host=hostKey ? timingSafeEqual(hostKey, digest(req.headers.authorization || ''))
      : localHosts.includes(authority) && req.socket.remoteAddress==='127.0.0.1';
    const route=req.url.split('?')[0];
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const protectedRoute = /^\/(?:api\/)?(?:host|rooms)(?:\/|$)|^\/attachment\//.test(route);
    if (protectedRoute && !host) {
      if (hostKey) {
        res.setHeader('WWW-Authenticate','Basic realm="Quiz host", charset="UTF-8"');
        check(false,401,'Введите логин и пароль ведущего.');
      }
      check(false,403,'Откройте страницу ведущего на компьютере с игрой.');
    }
    if (route.startsWith('/api/')) {
      const result = await handleApi(req,res,route,origin);
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(JSON.stringify(result));
      return;
    }
    check(req.method==='GET',405,'Метод недоступен.');
    if (['/quiz-example.json','/pack-editor.html','/pack-editor.js','/pack-editor.css'].includes(route)) check(host,403,'Файл доступен ведущему.');
    if (route==='/') {res.writeHead(302,{Location:(host || hostKey) ? '/host' : '/play'});res.end();return;}
    if (route==='/index.html' && host) {res.writeHead(302,{Location:'/host'});res.end();return;}
    const page = /^\/(host|play)\/([A-F0-9]{12})$/.exec(route);
    if (page) getRoom(page[2],req,page[1]==='host');
    if (route==='/play' && hostKey) check(false,404,'Откройте ссылку на комнату из приглашения ведущего.');
    const pageRoute = page ? '/' + page[1] : (route==='/host' && hostKey ? '/rooms' : route);
    if (['/host', '/play', '/rooms'].includes(pageRoute)) {
      const artwork = ['festive-frame-lush.png?v=soft'];
      if (pageRoute !== '/rooms') artwork.push('winter-players.jpg', 'winter-players-extra.png');
      if (pageRoute === '/host') artwork.push('family-art.jpg');
      res.setHeader('Link', artwork.map(name => '</media/' + name + '>; rel=preload; as=image').join(', '));
    }
    if (page?.[1]==='host') {
      // Вложенный URL ведущего использует те же относительные пути, что и локальный index.html.
      const html = await readFile(path.join(root,'index.html'),'utf8');
      res.setHeader('Content-Type',types['.html']);
      return res.end(html.replace('<head>','<head><base href="/">'));
    }
    const attachment = /^\/(question-attachment|revealed-attachment|attachment)(?:\/([A-F0-9]{12}))?\/([a-f0-9-]+)\/(\d+)$/.exec(route);
    let filename;
    if (route.startsWith('/builtin-asset/')) {
      const asset='/' + route.slice('/builtin-asset/'.length);
      check(host && builtinMedia.has(asset),403,'Файл недоступен.');
      filename=path.join(root,asset.slice(1));
    } else
    if (attachment) {
      const [,kind,id,turn,index]=attachment;
      const {game,uploadedFiles,builtin}=getRoom(id,req,kind==='attachment');
      const {phase, current} = game;
      const questionAttachment=kind==='question-attachment';
      check(current && current.turn===turn && (questionAttachment || phase==='review') && (kind!=='attachment' || host),403,'Вложение недоступно.');
      const item=(questionAttachment ? (current.card.questionMedia || []) : current.card.media)[Number(index)];
      check(item,404,'Вложение не найдено.');
      const mime=types[path.extname(item.src).toLowerCase()];
      check(/^(audio|video|image)\//.test(mime || ''),404,'Недоступный медиафайл.');
      const mediaFiles = uploadedFiles ?? current.files;
      if (mediaFiles) {
        const preview = new URLSearchParams(req.url.slice(route.length)).get('preview') === '1'
          && current.previews?.get(item.src);
        const data=preview || mediaFiles.get(item.src); check(data,404,'Вложение не найдено.');
        res.setHeader('Content-Type',preview ? 'image/webp' : mime);
        if (mime.startsWith('image/')) res.setHeader('Cache-Control','private, max-age=600');
        const range = mediaRange(req, res, data.length);
        const chunk = range ? data.subarray(range.start, range.end + 1) : data;
        res.setHeader('Content-Length',chunk.length);
        return res.end(chunk);
      }
      filename=await realpath(path.join(builtin.dir,item.src));
      check(filename.startsWith(builtin.dir+path.sep),404,'Недоступный медиафайл.');
    } else
    if (host && localGame?.uploadedFiles && demoMediaFiles.has(route)) {
      filename=path.join(root,route.slice(1));
    } else {
      check(files.has(pageRoute),404,'Страница не найдена.'); filename=path.join(root,files.get(pageRoute));
      if (pageRoute.startsWith('/media/') && /\.(jpg|png)$/.test(filename)) {
        res.setHeader('Vary','Accept');
        res.setHeader('Cache-Control','public, max-age=86400');
        if (req.headers.accept?.includes('image/webp') && await stat(filename+'.webp').catch(() => null)) {
          filename += '.webp';
        }
      }
    }
    await serveFile(req, res, filename);
  } catch(error) {
    if(res.headersSent || res.destroyed) return;
    res.writeHead(error.status || 404,{'Content-Type':'text/plain; charset=utf-8'});
    res.end(error.status ? error.message : 'Файл не найден.');
  }
});
server.listen(port,'0.0.0.0',()=>{
 if (hostKey) {
   console.log('Квиз запущен за HTTPS-прокси. Ведущий /host, участники по ссылке /play/КОД.');
   return;
 }
 console.log('Ведущий: http://127.0.0.1:'+port+'/host');
 console.log('Гости:',invites.join(' · '));
});
