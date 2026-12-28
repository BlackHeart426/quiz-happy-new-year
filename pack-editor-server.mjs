import http from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync, renameSync } from 'node:fs';
import { link, mkdir, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import './quiz-pack.js';
import { projectPacks } from './pack-library.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const library = await projectPacks(root);
async function packChoices() {
  return Promise.all(library.map(async ({id,file}) => {
    try {
      const json = await readFile(await insidePack(path.join(root,file)),'utf8');
      return {id, title: globalThis.parseQuizPack(json).title};
    } catch {
      // Ошибка в одном паке не должна мешать редактировать остальные.
      return {id, title: id};
    }
  }));
}
const port = Number(process.env.QUIZ_EDITOR_PORT || 4180);
const host = '127.0.0.1:' + port;
const pages = new Map([['/','pack-editor.html'],['/pack-editor.html','pack-editor.html'],
  ['/pack-editor.js','pack-editor.js'],['/pack-editor.css','pack-editor.css'],['/quiz-pack.js','quiz-pack.js']]);
const types = {html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',
  png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',wav:'audio/wav',mp3:'audio/mpeg',
  ogg:'audio/ogg',webm:'video/webm',mp4:'video/mp4'};

function check(ok,status,message='Доступ запрещён.') {
  if (!ok) throw Object.assign(new Error(message),{status});
}

async function insidePack(file) {
  check(await realpath(file) === file,403);
  return file;
}

async function saveQuestions(req, pack) {
  const quiz = path.join(pack,'quiz.json');
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const {expected,json} = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  check(typeof json==='string' && typeof expected==='string',400,'Неверный формат пака.');
  globalThis.parseQuizPack(json);
  const tmp = path.join(pack,'.quiz-'+randomUUID()+'.tmp');
  await writeFile(tmp,json,{flag:'wx',mode:0o600});
  try {
    await insidePack(quiz);
    // Между проверкой и заменой файла не обрабатываем другие запросы записи.
    check(readFileSync(quiz,'utf8')===expected,409,'Пак изменился. Нажмите «Сохранить пак» ещё раз.');
    renameSync(tmp,quiz);
  } finally { await unlink(tmp).catch(()=>{}); }
}

async function saveMedia(req, pack, name) {
  const match = /^media\/(images|audio|video)\/q-[a-z0-9-]+\.(png|jpe?g|webp|wav|mp3|ogg|mp4|webm)$/.exec(name);
  check(match,403);
  let folder = pack;
  for (const part of ['media',match[1]]) {
    folder = path.join(folder,part);
    await mkdir(folder).catch(error=>{if(error.code!=='EEXIST') throw error;});
    await insidePack(folder);
  }
  const tmp = path.join(folder,'.upload-'+randomUUID());
  try {
    await pipeline(req, createWriteStream(tmp,{flags:'wx',mode:0o600}));
    // Публикуем только целое вложение, никогда не заменяем существующий файл.
    await link(tmp,path.join(pack,name));
  } finally { await unlink(tmp).catch(()=>{}); }
}

const server = http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' blob:; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  try {
    check(req.headers.host===host,403);
    const url = new URL(req.url,'http://'+host);
    const id = url.searchParams.get('id') ?? library[0]?.id;
    check(library.some(entry => entry.id === id),404,'Пак не найден.');
    const pack = path.join(root,id);
    const page = pages.get(url.pathname);
    if (page && req.method==='GET') {
      let source = await readFile(path.join(root,page),'utf8');
      if (page==='pack-editor.html') {
        const data = encodeURIComponent(JSON.stringify({id,choices:await packChoices()}));
        source = source.replace('<html lang="ru">', '<html lang="ru" data-local-pack="'+data+'">');
      }
      res.setHeader('Content-Type',types[path.extname(page).slice(1)]);
      return res.end(source);
    }
    check(url.pathname==='/pack' && req.headers['x-quiz-editor']==='1',403);
    const name = url.searchParams.get('file') || '';
    const ext = path.extname(name).slice(1).toLowerCase();
    const isQuiz = name==='quiz.json';
    check(isQuiz || (name.startsWith('media/') && !name.includes('\\') &&
      !name.split('/').some(part=>!part || part.startsWith('.')) && /^(png|jpe?g|webp|wav|mp3|ogg|mp4|webm)$/.test(ext)),403);
    await insidePack(pack);
    if (req.method==='GET') {
      const file = await insidePack(path.join(pack,name));
      check((await stat(file)).isFile(),404,'Файл не найден.');
      res.setHeader('Content-Type',isQuiz?'application/json':types[ext]);
      await pipeline(createReadStream(file),res);
      return;
    }
    check(req.method==='PUT' && req.headers.origin==='http://'+host,403);
    const size = Number(req.headers['content-length']);
    check(size>0 && size<=(isQuiz?16:512)*1024*1024,413,'Пустой или слишком большой файл.');
    if (isQuiz) await saveQuestions(req,pack);
    else await saveMedia(req,pack,name);
    res.writeHead(204).end();
  } catch (error) {
    if (res.headersSent) return res.destroy();
    const missing = error.code==='ENOENT';
    res.writeHead(error.status || (missing?404:400),{'Content-Type':'text/plain; charset=utf-8'});
    res.end(error.status ? error.message : missing?'Файл не найден.':'Не удалось прочитать или сохранить файл пака.');
  }
});
server.listen(port,'127.0.0.1',()=>console.log('Редактор на этом компьютере — http://'+host+'/'));
