import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

export const types = {'.html':'text/html; charset=utf-8','.json':'application/json','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.wav':'audio/wav','.mp3':'audio/mpeg','.mp4':'video/mp4','.webm':'video/webm','.ogg':'audio/ogg'};

// Для перемотки браузеру нужен ответ 206 даже при запросе с нулевого байта.
export function mediaRange(req, res, size) {
  if (!/^(audio|video)\//.test(res.getHeader('Content-Type'))) return;
  res.setHeader('Accept-Ranges', 'bytes');
  const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (!match) return;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end) {
    res.setHeader('Content-Range', 'bytes */' + size);
    throw Object.assign(new Error('Диапазон вне медиафайла.'), { status: 416 });
  }
  res.statusCode = 206;
  res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  return {start, end};
}

export async function serveFile(req, res, filename) {
  const info = await stat(filename);
  if (!info.isFile()) throw Object.assign(new Error('Файл не найден.'), { status: 404 });
  res.setHeader('Content-Type', types[path.extname(filename).toLowerCase()] || 'application/octet-stream');
  if (/\.(css|js)$/.test(filename)) {
    res.setHeader('Vary', 'Accept-Encoding');
    const encodings = req.headers['accept-encoding']?.split(',').map(value => value.trim());
    if (encodings?.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      if (req.method === 'HEAD') return res.end();
      return pipeline(createReadStream(filename), createGzip(), res);
    }
  }
  const range = mediaRange(req, res, info.size);
  res.setHeader('Content-Length', range ? range.end - range.start + 1 : info.size);
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(filename, range), res);
}
