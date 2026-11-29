// Private storage for enrollment documents (masked Aadhaar, college ID, photo).
// Production: Netlify Blobs (site-wide store, never public; only the admin API reads it).
// Local development and tests: files under .data/docs with the same three methods.
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';

export const DOC_STORE_NAME = 'enroll-docs';
export const MAX_DOC_BYTES = 2 * 1024 * 1024;

// Only real images get stored: checked by their first bytes, not by what the browser claims.
export function sniffImage(bytes) {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

// "data:image/jpeg;base64,...." -> { bytes, type } or null when it is not an acceptable image.
export function decodeDataUrl(value) {
  const m = /^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(value || ''));
  if (!m || m[1].length > Math.ceil(MAX_DOC_BYTES / 3) * 4 + 4) return null;
  const bytes = new Uint8Array(Buffer.from(m[1], 'base64'));
  const type = sniffImage(bytes);
  return type && bytes.length <= MAX_DOC_BYTES ? { bytes, type } : null;
}

export function createFileDocStore(dir) {
  const file = key => path.join(dir, key.replace(/[^a-z0-9_/-]/gi, '_'));
  return {
    kind: 'file',
    async put(key, bytes, type) {
      await mkdir(path.dirname(file(key)), { recursive: true });
      await writeFile(file(key), bytes);
      await writeFile(file(key) + '.type', type);
    },
    async get(key) {
      try { return { bytes: await readFile(file(key)), type: await readFile(file(key) + '.type', 'utf8') }; } catch { return null; }
    },
    async del(key) { await rm(file(key), { force: true }); await rm(file(key) + '.type', { force: true }); }
  };
}

export async function createBlobDocStore() {
  const { getStore } = await import('@netlify/blobs');
  const blobs = getStore({ name: DOC_STORE_NAME, consistency: 'strong' });
  return {
    kind: 'blobs',
    put: (key, bytes, type) => blobs.set(key, bytes, { metadata: { type } }),
    async get(key) {
      const found = await blobs.getWithMetadata(key, { type: 'arrayBuffer' });
      return found ? { bytes: new Uint8Array(found.data), type: found.metadata?.type || 'image/jpeg' } : null;
    },
    del: key => blobs.delete(key)
  };
}

let docStore; // reused across warm invocations
export async function getDocStore(env = process.env) {
  if (docStore !== undefined) return docStore;
  if (env.LOCAL_STORE === '1') docStore = createFileDocStore(path.join(env.LOCAL_STORE_DIR || '.data', 'docs'));
  else {
    // Inside a Netlify function the Blobs context is provided by the runtime; anywhere else this throws.
    try { docStore = await createBlobDocStore(); } catch (error) { console.error('document storage unavailable:', error.message); docStore = null; }
  }
  return docStore;
}
