import { createHash } from 'node:crypto';
import path from 'node:path';

// Одинаковые фотографии в разных паках используют одну копию. При замене фото меняется и ключ.
export function previewPath(root, bytes) {
  return path.join(root, 'previews', createHash('sha256').update(bytes).digest('hex') + '.webp');
}

let codec;
export async function createPreview(bytes, size = 880, quality = 72, minBytes = 16 * 1024) {
  if (bytes.length < minBytes) return;
  // Локальный запуск без npm install по-прежнему работает с оригиналами.
  codec ??= import('sharp').then(module => module.default).catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.warn('Для сжатия фотографий выполните npm install.');
    return null;
  });
  const sharp = await codec;
  if (!sharp) return;
  try {
    const image = sharp(bytes, { limitInputPixels: 50_000_000 });
    const { format, pages } = await image.metadata();
    if (pages > 1 || !['jpeg', 'png', 'webp'].includes(format)) return;
    const preview = await image.rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality }).toBuffer();
    if (preview.length < bytes.length * 0.9) return preview;
  } catch (error) {
    console.warn('Оставлен оригинал изображения.', error.message);
  }
}

// Первую копию отправляем вместе с текстом, пока браузер запрашивает чёткое фото.
export async function createThumbnail(preview) {
  const thumbnail = await createPreview(preview, 192, 40, 0);
  return thumbnail?.length <= 8 * 1024 ? thumbnail : undefined;
}
