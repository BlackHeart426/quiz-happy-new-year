import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './quiz-pack.js';
import { projectPacks } from './pack-library.mjs';
import { createPreview, createThumbnail, previewPath } from './v2/image-preview.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const [mode, input] = process.argv.slice(2);
if (!['local', 'online'].includes(mode)) throw new Error('Укажите тип сборки local или online.');

const library = input ? [{ id: 'custom', file: input }] : await projectPacks(process.cwd());
if (!library.length) throw new Error('В папках проекта не найден quiz.json.');
const dist = path.resolve('dist');
const output = path.join(dist, mode);
const common = [
  'index.html', 'quiz.css', 'quiz.js', 'quiz-pack.js', 'quiz-game.js', 'quiz-results.js', 'quiz-sound.js', 'sparkler.js',
  'pack-editor.html', 'pack-editor.css', 'pack-editor.js', 'quiz-example.json', 'media', 'attachments', 'demo-media'
];
const online = ['pack-library.mjs', 'v2/server.mjs', 'v2/static.mjs', 'v2/image-preview.mjs', 'v2/rooms.html', 'v2/rooms.js', 'v2/host.js', 'v2/host.css', 'v2/vendor/uqr.js', 'v2/game.html', 'v2/game.js', 'v2/game.css', 'quiz-demo.js'];
const files = common.concat(mode === 'local' ? ['quiz-local.js'] : online);

const processed = new Set();
async function optimizeImage(stage, file, artworkSize) {
  if (mode !== 'online' || !/\.(jpe?g|png|webp)$/i.test(file)) return;
  const bytes = await readFile(file);
  const target = artworkSize ? file + '.webp' : previewPath(stage, bytes);
  if (processed.has(target)) return;
  processed.add(target);
  const preview = await createPreview(bytes, artworkSize);
  if (!preview) return;
  await writeFile(target, preview);
  if (!artworkSize) {
    const thumbnail = await createThumbnail(preview);
    if (thumbnail) await writeFile(target + '.thumb.webp', thumbnail);
  }
}

async function buildPack(stage, { id, file }, folder) {
  const packFile = path.resolve(file);
  const packDir = await realpath(path.dirname(packFile));
  const source = await readFile(packFile, 'utf8');
  const pack = globalThis.parseQuizPack(source);
  // Ресурсы пака храним отдельно от оформления, даже если пути внутри двух папок media совпадают.
  const assets = new Set();
  function asset(name) {
    assets.add(name);
    return folder + '/' + name;
  }
  for (const round of pack.rounds) {
    if (round.background) round.background = asset(round.background);
    for (const topic of round.topics) {
      for (const card of topic.cards) {
        for (const item of [...card.questionMedia, ...card.media]) item.src = asset(item.src);
      }
    }
  }

  await mkdir(path.join(stage, folder), { recursive: true });
  for (const name of assets) {
    const from = await realpath(path.join(packDir, name));
    if (!from.startsWith(packDir + path.sep)) throw new Error('Вложение за пределами пака — ' + name);
    const to = path.join(stage, folder, name);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    await optimizeImage(stage, to);
  }
  if (mode === 'online') await writeFile(path.join(stage, folder, 'quiz.json'), source);
  console.log(`«${pack.title}» · раундов ${pack.rounds.length} · вложений ${assets.size}`);
  return { id, pack, version: createHash('sha256').update(source).digest('hex').slice(0, 16) };
}

await mkdir(dist, { recursive: true });
const temp = await mkdtemp(path.join(dist, '.' + mode + '-'));
const stage = path.join(temp, mode);
try {
  const packs = [];
  const manifest = [];
  if (mode === 'online') await mkdir(path.join(stage, 'previews'), { recursive: true });
  for (const entry of library) {
    const folder = packs.length ? 'packs/' + entry.id : 'pack';
    packs.push(await buildPack(stage, entry, folder));
    manifest.push({ id: entry.id, file: folder + '/quiz.json' });
  }
  for (const file of files) {
    await cp(path.join(root, file), path.join(stage, file), {
      recursive: true, filter: src => !path.basename(src).startsWith('.')
    });
  }
  if (mode === 'local') {
    // При запуске с диска fetch недоступен. Сохраняем вопросы всех паков в одном скрипте.
    await writeFile(path.join(stage, 'quiz-demo.js'),
      `globalThis.quizPacks = ${JSON.stringify(packs)};\nglobalThis.quizPackVersion = globalThis.quizPacks[0].version;\nglobalThis.demoPack = globalThis.quizPacks[0].pack;\n`);
  } else {
    // В каждой строке спрайта три портрета. По 140 пикселей достаточно и для Retina.
    const artwork = {
      'festive-frame-lush.png': 1440, 'winter-players.jpg': 420, 'winter-players-extra.png': 420,
      'family-art.jpg': 768, 'headphones-art.jpg': 720
    };
    for (const [name, size] of Object.entries(artwork)) {
      await optimizeImage(stage, path.join(stage, 'media', name), size);
    }
    await writeFile(path.join(stage, 'pack-list.json'), JSON.stringify(manifest));
  }

  // Удаляем только предыдущую сборку выбранного режима, когда все файлы уже готовы.
  await rm(output, { recursive: true, force: true });
  await rename(stage, output);
} finally {
  await rm(temp, { recursive: true, force: true });
}

console.log(mode === 'local' ? 'Сборка dist/local готова. Запуск через npm run serve:local' : 'Сборка dist/online готова. Запуск через npm start');
