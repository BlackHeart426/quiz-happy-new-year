import { readdir, lstat } from 'node:fs/promises';
import path from 'node:path';

// Только папки первого уровня. Имя папки остаётся ID при переименовании квиза.
export async function projectPacks(root) {
  const packs = [];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const id = entry.name;
    if (!entry.isDirectory() || id.startsWith('.') || ['dist', 'node_modules'].includes(id)) continue;
    const file = id + '/quiz.json';
    const info = await lstat(path.join(root, file)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (info?.isFile()) packs.push({ id, file });
  }
  return packs.sort((a,b) => Number(b.id === 'novogodniy-kviz') - Number(a.id === 'novogodniy-kviz') || a.id.localeCompare(b.id, 'ru'));
}
