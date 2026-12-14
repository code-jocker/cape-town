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
const cloudinaryConfigured = () => config.cloudinary.isConfigured;

function cloudinarySignature(timestamp, publicId) {
  const payload = `public_id=${publicId}&timestamp=${timestamp}${config.cloudinary.apiSecret}`;
  return createHash('sha1').update(payload).digest('hex');
}

async function storeImage(buffer) {
  const id = nanoid(16);
  const [full, thumb] = await Promise.all([
    sharp(buffer, { failOn: 'error' }).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
    sharp(buffer, { failOn: 'error' }).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 76 }).toBuffer()
  ]);
  if (config.isProd && !cloudinaryConfigured()) {
    throw new AppError('IMAGE_STORAGE_NOT_CONFIGURED', 'Permanent image storage is not configured. Set CLOUDINARY_URL in the server environment (or the three CLOUDINARY_* values).', 503);
  }
  if (cloudinaryConfigured()) {
    const timestamp = Math.floor(Date.now() / 1000);
    const upload = async (bytes, suffix) => {
      const form = new FormData();
      form.append('file', `data:image/webp;base64,${bytes.toString('base64')}`);
      form.append('api_key', config.cloudinary.apiKey);
      form.append('timestamp', String(timestamp));
      const publicId = `cape-town/menu/${id}${suffix}`;
      form.append('public_id', publicId);
      form.append('signature', cloudinarySignature(timestamp, publicId));
      const response = await fetch(`https://api.cloudinary.com/v1_1/${config.cloudinary.cloudName}/image/upload`, {
        method: 'POST', body: form, signal: globalThis.AbortSignal.timeout(15000)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.secure_url) throw new AppError('IMAGE_STORAGE_FAILED', 'Permanent image storage failed. Check Cloudinary configuration and retry.', 502);
      return data.secure_url;
    };
    const [url, thumbUrl] = await Promise.all([upload(full, ''), upload(thumb, '_thumb')]);
    return { url, thumbUrl, storage: 'cloudinary' };
  }
  const dir = path.resolve(process.cwd(), config.uploadDir);
  fs.mkdirSync(dir, { recursive: true });
  const fullName = `${id}.webp`;
  const thumbName = `${id}.thumb.webp`;
  await Promise.all([fs.promises.writeFile(path.join(dir, fullName), full), fs.promises.writeFile(path.join(dir, thumbName), thumb)]);
  return { url: `/uploads/${fullName}`, thumbUrl: `/uploads/${thumbName}`, storage: 'local' };
}

async function persistImage(req, res) {
  if (!req.file?.buffer) throw new AppError('NO_FILE', 'Attach an image field named "image"', 422);
  if (req.file.size > MAX_IMAGE_BYTES) throw new AppError('IMAGE_TOO_LARGE', 'Images must be 8 MB or smaller', 413);
  let metadata;
  try { metadata = await sharp(req.file.buffer, { failOn: 'error' }).metadata(); }
  catch { throw new AppError('INVALID_IMAGE', 'The uploaded file is not a valid image', 422); }
  if (!['jpeg', 'png', 'webp'].includes(metadata.format)) throw new AppError('INVALID_IMAGE_FORMAT', 'Only JPEG, PNG, and WebP images are supported', 422);
  const image = await storeImage(req.file.buffer);
  invalidateMenuCache();
  res.status(201).json({ ok: true, data: { url: image.url, thumbUrl: image.thumbUrl } });
}

const WIKIMEDIA_API = 'https://commons.wikimedia.org/w/api.php';

function plainMetadata(value = '') {
  return String(value).replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#039;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** GET /api/upload/wikimedia/search?q=... — authenticated manager image search. */
export const searchWikimediaImages = asyncWrap(async (req, res) => {
  const query = String(req.query.q || '').trim().replace(/\s+/g, ' ');
  if (query.length < 2 || query.length > 100) {
    throw new AppError('INVALID_IMAGE_SEARCH', 'Enter a search term between 2 and 100 characters', 422);
  }
  const url = new URL(WIKIMEDIA_API);
  url.search = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: '12',
    prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1200', format: 'json', formatversion: '2'
  }).toString();
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'CapeTownRestaurantMenu/1.0 (Wikimedia Commons image search; contact: support@capetown.example)', Accept: 'application/json' },
      signal: globalThis.AbortSignal.timeout(10000)
    });
  } catch {
    throw new AppError('IMAGE_SEARCH_UNAVAILABLE', 'Wikimedia Commons could not be reached. Try again shortly.', 502);
  }
  if (!response.ok) throw new AppError('IMAGE_SEARCH_UNAVAILABLE', 'Wikimedia Commons image search failed. Try again shortly.', 502);
  const payload = await response.json().catch(() => null);
  if (!payload || payload.error) throw new AppError('IMAGE_SEARCH_UNAVAILABLE', 'Wikimedia Commons returned an invalid response.', 502);
  const pages = Array.isArray(payload.query?.pages) ? payload.query.pages : Object.values(payload.query?.pages || {});
  const results = pages.map((page) => {
    const info = page.imageinfo?.[0];
    if (!info || !/^image\//i.test(info.mime || '')) return null;
    const meta = info.extmetadata || {};
    const artist = plainMetadata(meta.Artist?.value || meta.Credit?.value || '');
    const license = plainMetadata(meta.LicenseShortName?.value || meta.UsageTerms?.value || 'Licence not specified');
    const licenseUrl = plainMetadata(meta.LicenseUrl?.value || '');
    const sourcePageUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(page.title || '').replace(/ /g, '_'))}`;
    const attributionRequired = !/^public domain|^cc0\b/i.test(license);
    return {
      title: String(page.title || '').replace(/^File:/, ''), thumbUrl: info.thumburl || info.url || '',
      imageUrl: info.url || '', sourcePageUrl, author: artist, license, licenseUrl,
      attribution: [String(page.title || '').replace(/^File:/, ''), artist, license].filter(Boolean).join(' — '), attributionRequired
    };
  }).filter((item) => item && item.thumbUrl && item.imageUrl);
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ ok: true, data: { results } });
});

export const uploadImage = asyncWrap(persistImage);

export const downloadImage = asyncWrap(async (req, res) => {
  let parsed;
  try { parsed = new URL(req.body?.url); } catch { throw new AppError('INVALID_IMAGE_URL', 'A valid image URL is required', 422); }
  const allowedHosts = new Set(['cdn.pixabay.com', 'res.cloudinary.com', 'upload.wikimedia.org', 'commons.wikimedia.org']);
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname) || parsed.username || parsed.password || parsed.port) {
    throw new AppError('IMAGE_HOST_NOT_ALLOWED', 'Only HTTPS Pixabay, Cloudinary, or Wikimedia Commons image URLs are accepted', 422);
  }
  let response;
  try {
    response = await fetch(parsed, { redirect: 'error', signal: globalThis.AbortSignal.timeout(8000), headers: { 'User-Agent': 'CapeTownMenu/1.0' } });
  } catch { throw new AppError('IMAGE_DOWNLOAD_FAILED', 'Could not download the selected image', 422); }
  const contentType = response.headers.get('content-type') || '';
  const length = Number(response.headers.get('content-length') || 0);
  if (!response.ok || !/^image\/(jpeg|png|webp)$/i.test(contentType) || (length && length > MAX_IMAGE_BYTES) || !response.body) {
    throw new AppError('INVALID_REMOTE_IMAGE', 'The selected URL is not a supported image or exceeds 8 MB', 422);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_IMAGE_BYTES) throw new AppError('IMAGE_TOO_LARGE', 'Images must be 8 MB or smaller', 413);
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  try { await sharp(buffer, { failOn: 'error' }).metadata(); }
  catch { throw new AppError('INVALID_REMOTE_IMAGE', 'The downloaded file is not a valid image', 422); }
  req.file = { buffer, size: buffer.length };
  await persistImage(req, res);
});
