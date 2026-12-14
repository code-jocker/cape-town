import path from 'node:path';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { config } from '../config/env.js';
import { asyncWrap } from '../utils/asyncWrap.js';
import { invalidateMenuCache } from '../middleware/cache.js';
import { AppError } from '../utils/AppError.js';
import fs from 'node:fs';

/** POST /api/upload/image — multipart 'image', re-encoded to WebP via sharp. */
export const uploadImage = asyncWrap(async (req, res) => {
  if (!req.file) {
    return res.status(422).json({ ok: false, error: { code: 'NO_FILE', message: 'Attach an image field named "image"' } });
  }

  const dir = path.resolve(process.cwd(), config.uploadDir);
  fs.mkdirSync(dir, { recursive: true });

  const base = nanoid(12);
  const full = `${base}.webp`;
  const thumb = `${base}.thumb.webp`;

  const pipeline = sharp(req.file.buffer, { failOn: 'error' }).rotate();
  await pipeline.clone().resize(800, 800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(path.join(dir, full));
  await pipeline.clone().resize(400, 400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toFile(path.join(dir, thumb));

  invalidateMenuCache();
  res.status(201).json({
    ok: true,
    data: {
      url: `/uploads/${full}`,
      thumbUrl: `/uploads/${thumb}`
    }
  });
});


/** Download a selected Pixabay image and normalize it to local WebP assets. */
export const downloadImage = asyncWrap(async (req, res) => {
  const rawUrl = req.body?.url;
  let parsed;
  try { parsed = new URL(rawUrl); } catch {
    throw new AppError('INVALID_IMAGE_URL', 'A valid image URL is required', 422);
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'cdn.pixabay.com' || parsed.username || parsed.password) {
    throw new AppError('IMAGE_HOST_NOT_ALLOWED', 'Only HTTPS Pixabay CDN image URLs are accepted', 422);
  }

  let response;
  try {
    response = await fetch(parsed, {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(8000),
      headers: { 'User-Agent': 'CapeTownMenu/1.0' }
    });
  } catch {
    throw new AppError('IMAGE_DOWNLOAD_FAILED', 'Could not download the selected image', 422);
  }
  const contentType = response.headers.get('content-type') || '';
  const length = Number(response.headers.get('content-length') || 0);
  if (!response.ok || !/^image\/(jpeg|png|webp)$/i.test(contentType) || (length && length > 8 * 1024 * 1024) || !response.body) {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The selected URL is not a supported image or exceeds 8 MB', 422);
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > 8 * 1024 * 1024) {
      throw new AppError('IMAGE_TOO_LARGE', 'Images must be 8 MB or smaller', 413);
    }
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  const metadata = await sharp(buffer, { failOn: 'error' }).metadata();
  if (!['jpeg', 'png', 'webp'].includes(metadata.format)) {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The downloaded file is not a supported image', 422);
  }

  const dir = path.resolve(process.cwd(), config.uploadDir);
  fs.mkdirSync(dir, { recursive: true });
  const base = nanoid(12);
  const full = `${base}.webp`;
  const thumb = `${base}.thumb.webp`;
  const pipeline = sharp(buffer, { failOn: 'error' }).rotate();
  await pipeline.clone().resize(800, 800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(path.join(dir, full));
  await pipeline.clone().resize(400, 400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toFile(path.join(dir, thumb));

  invalidateMenuCache();
  res.status(201).json({ ok: true, data: { url: `/uploads/${full}`, thumbUrl: `/uploads/${thumb}` } });
});
