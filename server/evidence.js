import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { check, maxPhotoBytes } from './rules.js';

const supported = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export async function validatePhoto(file) {
  check(file?.buffer?.length, 400, 'Capture a photo before submitting.');
  check(file.size <= maxPhotoBytes, 413, 'The photo must be 8 MB or smaller.');
  let metadata;
  try {
    const image = sharp(file.buffer, { limitInputPixels: 24_000_000 });
    metadata = await image.metadata();
    if (supported[metadata.format] && (metadata.pages ?? 1) === 1) {
      await image.resize({ width: 32, height: 32, fit: 'inside' }).toBuffer();
    }
  } catch {
    check(false, 415, 'The photo could not be decoded. Capture it again.');
  }
  const mime = supported[metadata.format];
  check(mime && mime === file.mimetype && (metadata.pages ?? 1) === 1, 415, 'Use a single JPEG, PNG, or WebP photo.');
  return { bytes: file.buffer, mime };
}

export async function previewPhoto(bytes) {
  return sharp(bytes, { limitInputPixels: 24_000_000 })
    .rotate().resize({ width: 1024, height: 768, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 }).toBuffer();
}

export function evidenceStore(config, supabase) {
  if (!config.demo) {
    const bucket = supabase.storage.from(config.bucket);
    return {
      async put(key, { bytes, mime }) {
        const { error } = await bucket.upload(key, bytes, { contentType: mime, upsert: false });
        if (error) throw new Error('Evidence storage upload failed', { cause: error });
      },
      async get(key) {
        const { data, error } = await bucket.download(key);
        if (error) throw new Error('Evidence storage download failed', { cause: error });
        return Buffer.from(await data.arrayBuffer());
      },
      async remove(key) {
        const { error } = await bucket.remove([key]);
        if (error) throw new Error('Evidence storage cleanup failed', { cause: error });
      },
    };
  }
  const base = join(config.dataDir, 'evidence');
  return {
    async put(key, photo) {
      await mkdir(base, { recursive: true });
      await writeFile(join(base, key), photo.bytes, { flag: 'wx' });
    },
    get: key => readFile(join(base, key)),
    remove: key => unlink(join(base, key)),
  };
}
