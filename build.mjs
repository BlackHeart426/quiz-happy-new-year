import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './quiz-pack.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const [mode, input = 'novogodniy-kviz/quiz.json'] = process.argv.slice(2);
if (!['local', 'online'].includes(mode)) throw new Error('Укажите тип сборки local или online.');

const packFile = path.resolve(input);
const packDir = await realpath(path.dirname(packFile));
const source = await readFile(packFile, 'utf8');
const pack = globalThis.parseQuizPack(source);
const dist = path.resolve('dist');
const output = path.join(dist, mode);
const common = [
  'index.html', 'quiz.css', 'quiz.js', 'quiz-pack.js', 'quiz-game.js', 'quiz-results.js', 'quiz-sound.js', 'sparkler.js',
  'pack-editor.html', 'pack-editor.css', 'pack-editor.js', 'quiz-example.json', 'media', 'attachments', 'demo-media'
];
const online = ['v2/server.mjs', 'v2/static.mjs', 'v2/rooms.html', 'v2/rooms.js', 'v2/host.js', 'v2/host.css', 'v2/game.html', 'v2/game.js', 'v2/game.css', 'quiz-demo.js'];
const files = common.concat(mode === 'local' ? ['quiz-local.js'] : online);

// Ресурсы пака храним отдельно от оформления, даже если пути внутри двух папок media совпадают.
const assets = new Set();
function asset(name) {
  assets.add(name);
  return 'pack/' + name;
}
for (const round of pack.rounds) {
  if (round.background) round.background = asset(round.background);
  for (const topic of round.topics) {
    for (const card of topic.cards) {
      for (const item of [...card.questionMedia, ...card.media]) item.src = asset(item.src);
    }
  }
}

await mkdir(dist, { recursive: true });
const temp = await mkdtemp(path.join(dist, '.' + mode + '-'));
const stage = path.join(temp, mode);
try {
  await mkdir(path.join(stage, 'pack'), { recursive: true });
  for (const name of assets) {
    const from = await realpath(path.join(packDir, name));
    if (!from.startsWith(packDir + path.sep)) throw new Error('Вложение за пределами пака — ' + name);
    const to = path.join(stage, 'pack', name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  for (const file of files) {
    await cp(path.join(root, file), path.join(stage, file), {
      recursive: true, filter: src => !path.basename(src).startsWith('.')
    });
  }
  if (mode === 'local') {
    // file:// не требует fetch. Новая редакция вопросов не подхватит старую партию из вкладки.
    const version = createHash('sha256').update(source).digest('hex').slice(0, 16);
    await writeFile(path.join(stage, 'quiz-demo.js'),
      `globalThis.quizPackVersion = "${version}";\nglobalThis.demoPack = ${JSON.stringify(pack)};\n`);
  } else {
    await writeFile(path.join(stage, 'pack', 'quiz.json'), source);
  }

  // Удаляем только предыдущую сборку выбранного режима, когда все файлы уже готовы.
  await rm(output, { recursive: true, force: true });
  await rename(stage, output);
} finally {
  await rm(temp, { recursive: true, force: true });
}

console.log(`«${pack.title}» · раундов ${pack.rounds.length} · вложений ${assets.size}`);
console.log(mode === 'local' ? 'Сборка dist/local готова. Запуск через npm run serve:local' : 'Сборка dist/online готова. Запуск через npm start');
