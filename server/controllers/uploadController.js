import path from 'node:path';
import { createHash } from 'node:crypto';
import { nanoid } from 'nanoid';
import sharp from 'sharp';
import { config } from '../config/env.js';
import { asyncWrap } from '../utils/asyncWrap.js';
import { invalidateMenuCache } from '../middleware/cache.js';
import { AppError } from '../utils/AppError.js';
import fs from 'node:fs';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const cloudinaryConfigured = () =>
  Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);

function cloudinarySignature(timestamp, publicId) {
  const payload = `public_id=${publicId}&timestamp=${timestamp}${process.env.CLOUDINARY_API_SECRET}`;
  return createHash('sha1').update(payload).digest('hex');
}

async function storeImage(buffer) {
  const id = nanoid(16);
  const [full, thumb] = await Promise.all([
    sharp(buffer, { failOn: 'error' }).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
    sharp(buffer, { failOn: 'error' }).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer()
  ]);

  if (config.isProd && !cloudinaryConfigured()) {
    throw new AppError(
      'IMAGE_STORAGE_NOT_CONFIGURED',
      'Permanent image storage is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in the server environment.',
      503
    );
  }

  if (cloudinaryConfigured()) {
    const timestamp = Math.floor(Date.now() / 1000);
    const upload = async (bytes, suffix) => {
      const form = new FormData();
      form.append('file', `data:image/webp;base64,${bytes.toString('base64')}`);
      form.append('api_key', process.env.CLOUDINARY_API_KEY);
      form.append('timestamp', String(timestamp));
      const publicId = `cape-town/menu/${id}${suffix}`;
      form.append('public_id', publicId);
      form.append('signature', cloudinarySignature(timestamp, publicId));
      const response = await fetch(`https://api.cloudinary.com/v1_1/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload`, {
        method: 'POST',
        body: form,
        signal: globalThis.AbortSignal.timeout(15000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.secure_url) {
        throw new AppError('IMAGE_STORAGE_FAILED', 'Permanent image storage failed. Check Cloudinary configuration and retry.', 502);
      }
      return data.secure_url;
    };
    const [url, thumbUrl] = await Promise.all([upload(full, ''), upload(thumb, '_thumb')]);
    return { url, thumbUrl, storage: 'cloudinary' };
  }

  // Local storage is a development fallback only; Render's filesystem is ephemeral.
  const dir = path.resolve(process.cwd(), config.uploadDir);
  fs.mkdirSync(dir, { recursive: true });
  const fullName = `${id}.webp`;
  const thumbName = `${id}.thumb.webp`;
  await Promise.all([
    fs.promises.writeFile(path.join(dir, fullName), full),
    fs.promises.writeFile(path.join(dir, thumbName), thumb)
  ]);
  return { url: `/uploads/${fullName}`, thumbUrl: `/uploads/${thumbName}`, storage: 'local' };
}

async function persistImage(req, res) {
  if (!req.file?.buffer) {
    throw new AppError('NO_FILE', 'Attach an image field named "image"', 422);
  }
  if (req.file.size > MAX_IMAGE_BYTES) {
    throw new AppError('IMAGE_TOO_LARGE', 'Images must be 8 MB or smaller', 413);
  }
  let metadata;
  try {
    metadata = await sharp(req.file.buffer, { failOn: 'error' }).metadata();
  } catch {
    throw new AppError('INVALID_IMAGE', 'The uploaded file is not a valid image', 422);
  }
  if (!['jpeg', 'png', 'webp'].includes(metadata.format)) {
    throw new AppError('INVALID_IMAGE_FORMAT', 'Only JPEG, PNG, and WebP images are supported', 422);
  }
  const image = await storeImage(req.file.buffer);
  invalidateMenuCache();
  res.status(201).json({ ok: true, data: { url: image.url, thumbUrl: image.thumbUrl } });
}

/** POST /api/upload/image — multipart 'image', validated and converted to WebP. */
export const uploadImage = asyncWrap(persistImage);

/** Download a selected approved CDN image and persist an optimized copy. */
export const downloadImage = asyncWrap(async (req, res) => {
  let parsed;
  try { parsed = new URL(req.body?.url); } catch {
    throw new AppError('INVALID_IMAGE_URL', 'A valid image URL is required', 422);
  }
  const allowedImageHost = parsed.hostname === 'cdn.pixabay.com' || parsed.hostname === 'res.cloudinary.com';
  const cloudinaryImagePath = parsed.hostname !== 'res.cloudinary.com' || /\/image\/upload\//.test(parsed.pathname);
  if (parsed.protocol !== 'https:' || !allowedImageHost || !cloudinaryImagePath || parsed.username || parsed.password) {
    throw new AppError('IMAGE_HOST_NOT_ALLOWED', 'Only HTTPS Pixabay CDN or public Cloudinary image URLs are accepted', 422);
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
  if (!response.ok || !/^image\/(jpeg|png|webp)$/i.test(contentType) || (length && length > MAX_IMAGE_BYTES) || !response.body) {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The selected URL is not a supported image or exceeds 8 MB', 422);
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_IMAGE_BYTES) {
      throw new AppError('IMAGE_TOO_LARGE', 'Images must be 8 MB or smaller', 413);
    }
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  let metadata;
  try { metadata = await sharp(buffer, { failOn: 'error' }).metadata(); } catch {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The downloaded file is not a valid image', 422);
  }
  if (!['jpeg', 'png', 'webp'].includes(metadata.format)) {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The downloaded file is not a supported image', 422);
  }

  req.file = { buffer, size: buffer.length };
  await persistImage(req, res);
});
