import http from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../quiz-pack.js';
import '../quiz-demo.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const packFile = process.argv[2] && path.resolve(process.argv[2]);
let pack = packFile ? globalThis.parseQuizPack(await readFile(packFile, 'utf8')) : globalThis.demoPack;
const packDir = await realpath(packFile ? path.dirname(packFile) : root);
let packId = randomUUID();
let imported = false;
let uploadedFiles = new Map();
let started = false;
// Оболочка и рендеринг общие с V1. Набор с ответами остаётся на сервере.
const port = Number(process.env.QUIZ_PORT || 4179);
const password = process.env.QUIZ_HOST_PASSWORD;
const digest = value => createHash('sha256').update(value).digest();
const hostKey = password && digest('Basic ' + Buffer.from('host:' + password).toString('base64'));
const heroes = ['Лиса', 'Заяц', 'Медведь', 'Сова', 'Снегирь', 'Ёж', 'Белка', 'Волк', 'Олень', 'Енот', 'Пингвин', 'Красная панда', 'Кот', 'Собака', 'Белый медведь'];
const clients = new Map();
const used = new Set();
const scores = heroes.map(() => 0);
let round = 0;
let phase = 'board';
let current = null;
let revision = 0;
let duration = 30;
const ipList = Object.entries(networkInterfaces()).sort(([a],[b]) => Number(b === 'en0') - Number(a === 'en0'))
  .flatMap(([, entries]) => entries.filter(ip => !ip.internal && ip.family === 'IPv4').map(ip => ip.address));
const invites = [...new Set(ipList)].map(ip => 'http://' + ip + ':' + port + '/play');
const localHosts = ['localhost','127.0.0.1'].map(host => host + ':' + port);
const demoMediaFiles = new Set(globalThis.demoPack.rounds.flatMap(r =>
  r.topics.flatMap(t => t.cards.flatMap(c => c.media.map(m => '/' + m.src)))));
const builtinMedia = new Set([...demoMediaFiles, '/demo-media/post.jpg', '/demo-media/song.wav', '/demo-media/soundtrack.wav', '/demo-media/clock.mp4', '/demo-media/predict-question.mp4', '/demo-media/predict-answer.mp4', '/demo-media/silent-question.mp4', '/demo-media/silent-answer.mp4']);
const files = new Map([
  ['/play','v2/game.html'], ['/game.js','v2/game.js'], ['/game.css','v2/game.css'],
  ['/attachments/music.mp3','attachments/music.mp3'], ['/attachments/sparkler.mp3','attachments/sparkler.mp3'], ['/attachments/sparkler-soft.mp3','attachments/sparkler-soft.mp3'],
  ['/attachments/clock.mp3','attachments/clock.mp3'], ['/quiz-sound.js','quiz-sound.js'], ['/host.js','v2/host.js'], ['/host.css','v2/host.css'], ['/quiz.js','quiz.js'], ['/sparkler.js','sparkler.js'],
  ['/media/timer-end.wav','media/timer-end.wav'],
  ['/quiz-pack.js','quiz-pack.js'], ['/quiz-example.json','quiz-example.json'],
  ['/media/family-art.jpg','media/family-art.jpg'], ['/media/snowy-sprig.png','media/snowy-sprig.png'],
  ['/media/headphones-art.jpg','media/headphones-art.jpg'],
  ['/media/festive-frame-lush.png','media/festive-frame-lush.png'],
  ['/media/winter-players-extra.png','media/winter-players-extra.png'], ['/quiz.css','quiz.css'], ['/media/festive-garland.jpg','media/festive-garland.jpg'], ['/media/winter-players.jpg','media/winter-players.jpg']
]);
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.mp4':'video/mp4','.webm':'video/webm','.ogg':'audio/ogg'};
function check(ok, status, message) { if (!ok) throw Object.assign(new Error(message), {status}); }
function state(host, hero, origin) {
  const question = current && { turn:current.turn, points:current.card.points, category:current.category };
  if (current) {
    Object.assign(question, {
      prompt:current.card.prompt, title:current.card.title, duration, deadline:current.deadline,
      media:(current.card.questionMedia || []).map(({type,label},i)=>({type,label,url:'/question-attachment/'+current.turn+'/'+i}))
    });
  }
  const result = { phase, revision, now:Date.now(), title:pack.title, round:pack.rounds[round].title, question,
    heroes:heroes.map((name,i) => ({name, taken:[...clients.values()].includes(i), score:scores[i]})), hero };
  if (host) {
    Object.assign(result, {invites:hostKey ? [origin + '/play'] : invites, duration, started, roundIndex:round,
      packId, used:[...used], rounds:pack.rounds.map(r=>({
        title:r.title, background:imported ? r.background : '',
        topics:r.topics.map(t=>({title:t.title,cards:t.cards.map(c=>({id:c.id,points:c.points}))}))
      }))});
    if (current) {
      question.id=current.card.id;
      question.received=Object.keys(current.answers).length;
    }
    if (phase === 'review') {
      result.answers = current.answers;
      result.correct = current.card.answer;
      result.marked = [...current.marked];
      result.media = current.card.media.map(({type,label},i)=>({type,label,url:'/attachment/'+current.turn+'/'+i}));
    }
  } else if (hero != null && current) {
    result.ownAnswer = current.answers[hero] || '';
    if (phase === 'review') {
      result.correct = current.card.answer;
      result.media = current.card.media.map(({type,label},i)=>({type,label,url:'/revealed-attachment/'+current.turn+'/'+i}));
    }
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
function hostAction(data) {
  if (data.packId) check(data.packId===packId,409,'Набор вопросов сменился. Обновите страницу.');
  switch (data.action) {
    case 'start':
      check(phase==='board',409,'Обновите табло.');
      started=true; break;
    case 'load':
      check(phase==='board' || phase==='finish',409,'Сначала вернитесь к табло.');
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
      pack=nextPack; uploadedFiles=nextFiles;
      packId=randomUUID(); imported=true;
      round=0; current=null; phase='board'; scores.fill(0); used.clear(); break;
    case 'adjust':
      check(Number.isInteger(data.hero) && data.hero>=0 && data.hero<heroes.length && [100,-100].includes(data.delta),400,'Неверная поправка счёта.');
      scores[data.hero]+=data.delta; break;
    case 'open': {
      check(phase === 'board' && data.round === round,409,'Обновите табло.');
      const topic = pack.rounds[round].topics.find(t=>t.cards.some(c=>c.id===data.id));
      const card = topic?.cards.find(c=>c.id===data.id);
      check(card && !used.has(card.id),409,'Вопрос недоступен.');
      check(Number.isInteger(data.seconds) && data.seconds >= 1 && data.seconds <= 600,400,'Укажите от 1 до 600 секунд.');
      duration = data.seconds;
      current = {card, category:topic.title, turn:randomUUID(), deadline:Date.now()+duration*1000, answers:{}, marked:new Set()};
      started=true;
      used.add(card.id);
      phase='open'; break;
    }
    case 'lock':
      check(current && data.turn===current.turn && ['open','review'].includes(phase),409,'Вопрос уже сменился.');
      phase='review'; break;
    case 'mark': {
      check(phase==='review' && data.turn===current.turn,409,'Проверка завершена.');
      check(Number.isInteger(data.hero) && data.hero>=0 && data.hero<heroes.length && typeof data.correct==='boolean',400,'Выберите участника.');
      if (data.correct!==current.marked.has(data.hero)) {
        scores[data.hero] += data.correct ? current.card.points : -current.card.points;
        if (data.correct) current.marked.add(data.hero); else current.marked.delete(data.hero);
      }
      break;
    }
    case 'board':
      check(current && data.turn===current.turn,409,'Вопрос уже сменился.');
      if (phase==='open') {
        check(!Object.keys(current.answers).length,409,'Уже есть ответы. Сначала покажите правильный ответ.');
        used.delete(current.card.id);
      }
      phase='board'; current=null; break;
    case 'advance':
      check(phase==='board' && data.round===round,409,'Раунд уже сменился.');
      if (round+1<pack.rounds.length) round++; else phase='finish';
      break;
    case 'restart':
      check(phase==='finish',409,'Игра ещё идёт.');
      round=0; current=null; phase='board'; scores.fill(0); used.clear(); break;
    default: check(false,400,'Неизвестное действие.');
  }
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
    if (hostKey && !host && (route==='/host' || route==='/api/host' || route.startsWith('/attachment/'))) {
      res.setHeader('WWW-Authenticate','Basic realm="Quiz host", charset="UTF-8"');
      check(false,401,'Введите логин и пароль ведущего.');
    }
    if (route.startsWith('/api/')) {
      const admin=route==='/api/host';
      check(admin || route==='/api/play',404,'Страница не найдена.');
      if (admin) check(host,403,'Ведущий управляет игрой с локального компьютера.');
      let token=(req.headers.cookie || '').match(/(?:^|;\s*)quiz_v2=([a-f0-9-]+)/)?.[1];
      // Если подтверждение выбора потеряется, следующий опрос уже узнает игрока.
      if (!admin && !token) {
        token=randomUUID();
        res.setHeader('Set-Cookie','quiz_v2='+token+'; Path=/api/play; HttpOnly; SameSite=Strict'+(hostKey ? '; Secure' : ''));
      }
      if (req.method==='POST') {
        check(req.headers.origin===origin && req.headers['content-type']?.startsWith('application/json'),403,'Недопустимый источник запроса.');
        const data=await body(req,admin);
        if (admin) hostAction(data);
        else if (data.action==='join') {
          check(Number.isInteger(data.hero) && data.hero>=0 && data.hero<heroes.length,400,'Выберите героя.');
          const hero=clients.get(token) ?? null;
          check(hero===null || hero===data.hero,409,'Герой уже выбран.');
          if (hero===null) {
            check(![...clients.values()].includes(data.hero),409,'Этот герой уже занят.');
            clients.set(token,data.hero);
          }
        } else {
          const hero=clients.get(token) ?? null;
          check(data.action==='answer' && hero!==null,403,'Сначала выберите героя.');
          check(phase==='open' && data.turn===current.turn && Date.now()<current.deadline,409,'Приём ответов закрыт.');
          check(typeof data.text==='string' && data.text.length<=500,400,'До 500 символов на ответ.');
          check(data.text.trim(),400,'Введите ответ.');
          current.answers[hero]=data.text.trim();
        }
        revision++;
      } else check(req.method==='GET',405,'Метод недоступен.');
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.end(JSON.stringify(state(admin,admin ? null : clients.get(token) ?? null,origin)));return;
    }
    check(req.method==='GET',405,'Метод недоступен.');
    if (route==='/quiz-example.json') check(host,403,'Файл доступен ведущему.');
    if (route==='/') {res.writeHead(302,{Location:host?'/host':'/play'});res.end();return;}
    if (route==='/host') {
      check(host,403,'Откройте страницу ведущего на компьютере с игрой.');
      const hostPage = (await readFile(path.join(root,'index.html'),'utf8'))
        .replace('<script src="quiz-demo.js" defer></script>', '<link rel="stylesheet" href="/host.css"><script src="/host.js" defer></script>');
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Type',types['.html']);
      res.end(hostPage);return;
    }
    let filename;
    if (route.startsWith('/builtin-asset/')) {
      const asset='/' + route.slice('/builtin-asset/'.length);
      check(host && builtinMedia.has(asset),403,'Файл недоступен.');
      filename=path.join(root,asset.slice(1));
    } else
    if (route.startsWith('/question-attachment/') || route.startsWith('/revealed-attachment/') || route.startsWith('/attachment/')) {
      const [,kind,turn,index]=route.split('/');
      const questionAttachment=kind==='question-attachment';
      check(current && current.turn===turn && /^\d+$/.test(index) && (questionAttachment || phase==='review') && (kind!=='attachment' || host),403,'Вложение недоступно.');
      const item=(questionAttachment ? (current.card.questionMedia || []) : current.card.media)[Number(index)];
      check(item,404,'Вложение не найдено.');
      const mime=types[path.extname(item.src).toLowerCase()];
      check(/^(audio|video|image)\//.test(mime || ''),404,'Недоступный медиафайл.');
      if (imported) {
        const data=uploadedFiles.get(item.src); check(data,404,'Вложение не найдено.');
        res.setHeader('Content-Type',mime); res.setHeader('Content-Length',data.length); res.end(data); return;
      }
      filename=await realpath(path.join(packDir,item.src));
      check(filename.startsWith(packDir+path.sep),404,'Недоступный медиафайл.');
    } else
    if (host && imported && demoMediaFiles.has(route)) {
      filename=path.join(root,route.slice(1));
    } else {
      check(files.has(route),404,'Страница не найдена.'); filename=path.join(root,files.get(route));
    }
    const size=(await stat(filename)).size;
    if (/\.(?:js|css|html)$/.test(filename)) res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type',types[path.extname(filename).toLowerCase()]);
    res.setHeader('Content-Length',size);
    await pipeline(createReadStream(filename),res);
  } catch(error) {
    if(res.headersSent || res.destroyed) return;
    res.writeHead(error.status || 404,{'Content-Type':'text/plain; charset=utf-8'});
    res.end(error.status ? error.message : 'Файл не найден.');
  }
});
server.listen(port,'0.0.0.0',()=>{
 if (hostKey) {
   console.log('Квиз запущен за HTTPS-прокси. Ведущий /host, участники /play.');
   return;
 }
 console.log('Ведущий: http://127.0.0.1:'+port+'/host');
 console.log('Гости:',invites.join(' · '));
});
